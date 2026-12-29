import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { Readable, Writable } from 'node:stream';
import {
  ClientApp,
  PROTOCOL_VERSION,
  ndJsonStream,
  type ClientConnection,
  type ContentBlock,
  type RequestPermissionResponse,
  type SessionUpdate,
} from '@agentclientprotocol/sdk';
import { TypedEventBus } from './agentBackend.js';
import {
  detectCacheDrop,
  type AcpConnectionState,
  type AcpToolCallPayload,
  type AgentId,
  type ContextUsageState,
  type ExtensionToWebviewMessage,
  type ModelOptionItem,
  type PersistedTurn,
  type SessionConfigState,
  type SlashCommandItem,
} from '@vscode-chat/shared/protocol';
import { TurnSpeedTracker } from './tokenSpeed.js';

export type AcpEvent = Extract<
  ExtensionToWebviewMessage,
  | { type: 'acp/connectionState' }
  | { type: 'acp/availableCommands' }
  | { type: 'acp/sessionCreated' }
  | { type: 'acp/sessionConfig' }
  | { type: 'acp/usageUpdate' }
  | { type: 'acp/agentMessageChunk' }
  | { type: 'acp/agentThoughtChunk' }
  | { type: 'acp/toolCall' }
  | { type: 'acp/turnFinished' }
  | { type: 'acp/error' }
>;

function normalizeCwdForCompare(raw: string): string {
  // ACP on Windows may return URL-style paths like `/c:/Users/...` or `/C:/Users/...`,
  // while VSCode workspace fsPath uses `c:\Users\...`.
  let normalized = raw.trim().replace(/\\/g, '/');
  if (/^\/[a-zA-Z]:\//.test(normalized)) {
    normalized = normalized.slice(1);
  }
  if (normalized.length > 1 && !/^[a-zA-Z]:\/$/.test(normalized)) {
    normalized = normalized.replace(/\/+$/, '');
  }
  if (process.platform === 'win32' || /^[a-zA-Z]:\//.test(normalized)) {
    normalized = normalized.toLowerCase();
  }
  return normalized;
}

export interface AcpSessionSummary {
  sessionId: string;
  title: string;
  cwd?: string;
  updatedAt: number;
}

export interface AgyAcpClientOptions {
  agentId?: AgentId;
  command?: string;
  args?: string[];
  cwd?: string;
  onLog?: (line: string) => void;
}

export class AgyAcpClient {
  public readonly agentId: AgentId;
  private command: string;
  private args: string[];
  private readonly defaultCwd: string;
  private readonly onLog?: (line: string) => void;

  private child: ChildProcessWithoutNullStreams | null = null;
  private connection: ClientConnection | null = null;
  private connectPromise: Promise<ClientConnection> | null = null;
  private readonly liveSessions = new Set<string>();
  private readonly replayBuffers = new Map<string, PersistedTurn[]>();
  private lastConnectionError?: string;

  private state: AcpConnectionState = 'disconnected';
  private readonly eventBus = new TypedEventBus<AcpEvent>();
  private lastSessionConfig: SessionConfigState | null = null;
  private readonly sessionConfigs = new Map<string, SessionConfigState>();
  private availableCommands: SlashCommandItem[] = [];
  private preferredConfig = new Map<string, string>();
  private configuredDefaults: { defaultModel?: string; defaultEffort?: string } = {};
  private readonly sessionUsage = new Map<string, ContextUsageState>();
  private readonly sessionMetrics = new Map<
    string,
    {
      turnStartedAt: number | null;
      contextUpdateReceived: boolean;
      totalIn: number;
      totalOut: number;
      totalCacheRead: number;
      speed: TurnSpeedTracker;
    }
  >();

  constructor(options: AgyAcpClientOptions = {}) {
    this.agentId = options.agentId ?? 'agy';
    this.command = options.command ?? 'agy';
    this.args = options.args ?? ['acp', '--stdio'];
    this.defaultCwd = options.cwd ?? process.cwd();
    this.onLog = options.onLog;
  }

  public get connectionState(): AcpConnectionState {
    return this.state;
  }

  public onEvent(listener: (event: AcpEvent) => void): () => void {
    return this.eventBus.subscribe(listener);
  }

  public get connectionError(): string | undefined {
    return this.lastConnectionError;
  }

  public updateCommand(command: string, args?: string[]): void {
    const nextArgs = args ?? this.args;
    if (this.command === command && this.args.join('\0') === nextArgs.join('\0')) {
      return;
    }
    this.command = command;
    this.args = nextArgs;
    this.cleanupProcess();
    this.setState('disconnected');
  }

  public get sessionConfig(): SessionConfigState | null {
    return this.lastSessionConfig;
  }

  public getSessionConfig(sessionId: string | null): SessionConfigState | null {
    if (sessionId && this.sessionConfigs.has(sessionId)) {
      return this.sessionConfigs.get(sessionId) ?? null;
    }
    return this.lastSessionConfig;
  }

  public getSessionUsage(sessionId: string | null): ContextUsageState | null {
    return sessionId ? (this.sessionUsage.get(sessionId) ?? null) : null;
  }

  public getAvailableCommands(): SlashCommandItem[] {
    return this.availableCommands;
  }

  public hasLiveSession(sessionId: string): boolean {
    return this.liveSessions.has(sessionId);
  }

  public setDefaultConfig(defaults: { defaultModel?: string; defaultEffort?: string }): void {
    this.configuredDefaults = {
      defaultModel: defaults.defaultModel?.trim() || undefined,
      defaultEffort: defaults.defaultEffort?.trim() || undefined,
    };
  }

  public async ensureConnected(): Promise<ClientConnection> {
    if (this.connection) {
      return this.connection;
    }
    if (this.connectPromise) {
      return this.connectPromise;
    }
    this.connectPromise = this.startConnection().finally(() => {
      this.connectPromise = null;
    });
    return this.connectPromise;
  }

  private async startConnection(): Promise<ClientConnection> {
    this.setState('connecting');

    const child = spawn(this.command, this.args, {
      cwd: this.defaultCwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: process.env,
    });
    this.child = child;

    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8').trim();
      if (text) {
        this.onLog?.(`[agy stderr] ${text}`);
      }
    });

    child.on('error', (err) => {
      this.setState('error', err.message);
      this.cleanupProcess();
    });

    child.on('exit', (code, signal) => {
      this.onLog?.(`[agy exit] code=${String(code)} signal=${String(signal)}`);
      if (this.connectionState !== 'disconnected') {
        this.setState('disconnected');
      }
      this.cleanupProcess();
    });

    const writable = Writable.toWeb(child.stdin) as WritableStream<Uint8Array>;
    const readable = Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>;
    const stream = ndJsonStream(writable, readable);

    const app = new ClientApp({ name: 'vscode-chat' });
    app.onRequest('session/request_permission', ({ params }): RequestPermissionResponse => {
      const preferred =
        params.options.find((opt) => opt.kind === 'allow_once') ??
        params.options.find((opt) => opt.kind === 'allow_always') ??
        params.options[0];
      if (!preferred) {
        return { outcome: { outcome: 'cancelled' } };
      }
      return {
        outcome: {
          outcome: 'selected',
          optionId: preferred.optionId,
        },
      };
    });

    app.onNotification('session/update', ({ params }) => {
      const replay = this.replayBuffers.get(params.sessionId);
      if (replay) {
        this.appendReplayUpdate(params.sessionId, replay, params.update);
        return;
      }
      this.emitSessionUpdate(params.sessionId, params.update);
    });

    const conn = app.connect(stream);
    this.connection = conn;

    await conn.agent.request('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      clientInfo: { name: 'vscode-chat', version: '0.1.0' },
      clientCapabilities: {},
    });

    this.setState('ready');
    return conn;
  }

  public async listSessions(cwd?: string): Promise<AcpSessionSummary[]> {
    const conn = await this.ensureConnected();
    const rawTargetCwd = (cwd ?? this.defaultCwd).replace(/[/\\]+$/, '');
    const targetCwdKey = normalizeCwdForCompare(rawTargetCwd);
    const res = await conn.agent.request('session/list', {
      cwd: rawTargetCwd,
    });
    const rawSessions = Array.isArray(res?.sessions) ? res.sessions : [];
    const results: AcpSessionSummary[] = [];
    for (const item of rawSessions) {
      if (!item || typeof item.sessionId !== 'string') {
        continue;
      }
      const itemCwd =
        typeof item.cwd === 'string' ? item.cwd.replace(/[/\\]+$/, '') : undefined;
      if (itemCwd && normalizeCwdForCompare(itemCwd) !== targetCwdKey) {
        continue;
      }
      const parsedTime = item.updatedAt ? Date.parse(item.updatedAt) : Number.NaN;
      results.push({
        sessionId: item.sessionId,
        title: typeof item.title === 'string' && item.title.trim() ? item.title.trim() : 'Untitled',
        cwd: itemCwd,
        updatedAt: Number.isFinite(parsedTime) ? parsedTime : Date.now(),
      });
    }
    return results;
  }

  public async loadSession(sessionId: string, cwd?: string): Promise<PersistedTurn[]> {
    const conn = await this.ensureConnected();
    const replayTurns: PersistedTurn[] = [];
    this.replayBuffers.set(sessionId, replayTurns);
    try {
      const res = (await conn.agent.request('session/load', {
        sessionId,
        cwd: cwd ?? this.defaultCwd,
        mcpServers: [],
      })) as Record<string, unknown> | undefined;
      this.liveSessions.add(sessionId);
      const configOptions = Array.isArray(res?.configOptions)
        ? (res.configOptions as ReadonlyArray<Record<string, unknown>>)
        : undefined;
      const config = this.extractConfigFromOptions(configOptions);
      if (config) {
        this.lastSessionConfig = config;
        this.sessionConfigs.set(sessionId, config);
        this.eventBus.emit({
          type: 'acp/sessionConfig',
          payload: { sessionId, config },
        });
      }
      // Don't block returning replayed turns on optional preferred config RPCs.
      void this.applyPreferredConfig(sessionId, config);
      return replayTurns;
    } finally {
      this.replayBuffers.delete(sessionId);
    }
  }

  public async createSession(cwd?: string): Promise<string> {
    const conn = await this.ensureConnected();
    const res = await conn.agent.request('session/new', {
      cwd: cwd ?? this.defaultCwd,
      mcpServers: [],
    });
    const sessionId = res.sessionId;
    this.liveSessions.add(sessionId);
    this.eventBus.emit({
      type: 'acp/sessionCreated',
      payload: { sessionId },
    });
    const config = this.extractConfigFromOptions(res.configOptions);
    if (config) {
      this.lastSessionConfig = config;
      this.sessionConfigs.set(sessionId, config);
      this.eventBus.emit({
        type: 'acp/sessionConfig',
        payload: { sessionId, config },
      });
    }
    await this.applyPreferredConfig(sessionId, config);
    return sessionId;
  }

  private async applyPreferredConfig(
    sessionId: string,
    initialConfig: SessionConfigState | null
  ): Promise<void> {
    let config = initialConfig;
    // Apply configured/persisted defaults first, then override with explicit in-session picks.
    const desired = new Map<string, string>();
    if (this.configuredDefaults.defaultModel) {
      desired.set(config?.modelConfigId ?? 'model', this.configuredDefaults.defaultModel);
    }
    if (this.configuredDefaults.defaultEffort) {
      desired.set(config?.effortConfigId ?? 'thought_level', this.configuredDefaults.defaultEffort);
    }
    for (const [configId, value] of this.preferredConfig.entries()) {
      desired.set(configId, value);
    }
    for (const [configId, value] of desired.entries()) {
      const currentVal =
        configId === (config?.modelConfigId ?? 'model')
          ? config?.modelId
          : configId === (config?.effortConfigId ?? 'thought_level')
            ? config?.effortId
            : undefined;
      if (currentVal !== value) {
        try {
          await this.setConfigOption(sessionId, configId, value);
          config = this.sessionConfigs.get(sessionId) ?? this.lastSessionConfig;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          this.onLog?.(`[preferredConfig] failed to apply ${configId}=${value}: ${msg}`);
        }
      }
    }
  }

  public async setConfigOption(sessionId: string, configId: string, value: string): Promise<void> {
    this.preferredConfig.set(configId, value);
    const conn = await this.ensureConnected();
    const res = await conn.agent.request('session/set_config_option', {
      sessionId,
      configId,
      value,
    });
    const config = this.extractConfigFromOptions(res?.configOptions);
    if (config) {
      this.lastSessionConfig = config;
      this.sessionConfigs.set(sessionId, config);
      this.eventBus.emit({
        type: 'acp/sessionConfig',
        payload: { sessionId, config },
      });
    }
  }

  public async sendPrompt(
    sessionId: string,
    prompt: string | ContentBlock[]
  ): Promise<void> {
    const conn = await this.ensureConnected();
    if (!this.liveSessions.has(sessionId)) {
      throw new Error(`Unknown ACP session: ${sessionId}`);
    }
    const blocks: ContentBlock[] =
      typeof prompt === 'string' ? [{ type: 'text', text: prompt }] : prompt;
    const metrics = this.getOrCreateMetrics(sessionId);
    metrics.turnStartedAt = Date.now();
    metrics.contextUpdateReceived = false;
    metrics.speed.start(metrics.turnStartedAt);
    try {
      const res = (await conn.agent.request('session/prompt', {
        sessionId,
        prompt: blocks,
      })) as {
        stopReason?: string;
        usage?: {
          inputTokens?: number;
          outputTokens?: number;
          cachedReadTokens?: number;
          cachedWriteTokens?: number;
          thoughtTokens?: number;
          totalTokens?: number;
        };
      } | undefined;
      this.applyPromptResponseUsage(sessionId, res?.usage);
      this.eventBus.emit({
        type: 'acp/turnFinished',
        payload: {
          sessionId,
          stopReason: res?.stopReason ?? 'end_turn',
        },
      });
    } catch (err) {
      metrics.turnStartedAt = null;
      metrics.speed.reset();
      const message = err instanceof Error ? err.message : String(err);
      this.eventBus.emit({
        type: 'acp/error',
        payload: { sessionId, message },
      });
      throw err;
    }
  }

  public async cancelTurn(sessionId: string): Promise<void> {
    const conn = await this.ensureConnected();
    await conn.agent.notify('session/cancel', { sessionId });
  }

  public dispose(): void {
    this.setState('disconnected');
    this.cleanupProcess();
    this.eventBus.clear();
  }

  private appendReplayUpdate(
    sessionId: string,
    turns: PersistedTurn[],
    update: SessionUpdate
  ): void {
    const ensureAssistantTurn = (): PersistedTurn => {
      const last = turns[turns.length - 1];
      if (last && last.role === 'assistant') {
        return last;
      }
      const next: PersistedTurn = {
        id: `asst-replay-${turns.length}`,
        role: 'assistant',
        text: '',
        thought: '',
        toolCalls: [],
        isStreaming: false,
        createdAt: Date.now(),
      };
      turns.push(next);
      return next;
    };

    switch (update.sessionUpdate) {
      case 'user_message_chunk': {
        if (update.content.type === 'text') {
          const last = turns[turns.length - 1];
          if (last && last.role === 'user') {
            last.text += update.content.text;
          } else {
            turns.push({
              id: `user-replay-${turns.length}`,
              role: 'user',
              text: update.content.text,
              createdAt: Date.now(),
            });
          }
        }
        break;
      }
      case 'agent_message_chunk': {
        if (update.content.type === 'text') {
          const turn = ensureAssistantTurn();
          turn.text += update.content.text;
        }
        break;
      }
      case 'agent_thought_chunk': {
        if (update.content.type === 'text') {
          const turn = ensureAssistantTurn();
          turn.thought = (turn.thought ?? '') + update.content.text;
        }
        break;
      }
      case 'tool_call':
      case 'tool_call_update': {
        const turn = ensureAssistantTurn();
        turn.toolCalls ??= [];
        const mapped = this.mapToolCall(sessionId, update);
        const existing = turn.toolCalls.find((t) => t.toolCallId === mapped.toolCallId);
        if (existing) {
          existing.title = mapped.title || existing.title;
          existing.kind = mapped.kind ?? existing.kind;
          existing.status = mapped.status ?? existing.status;
          existing.rawInput = mapped.rawInput ?? existing.rawInput;
          existing.rawOutput = mapped.rawOutput ?? existing.rawOutput;
          existing.locations = mapped.locations ?? existing.locations;
          existing.diff = mapped.diff ?? existing.diff;
        } else {
          turn.toolCalls.push(mapped);
        }
        break;
      }
      default:
        break;
    }
  }

  private emitSessionUpdate(sessionId: string, update: SessionUpdate): void {
    switch (update.sessionUpdate) {
      case 'agent_message_chunk': {
        if (update.content.type === 'text') {
          this.recordStreamChunkSpeed(sessionId, update.content.text);
          this.eventBus.emit({
            type: 'acp/agentMessageChunk',
            payload: { sessionId, text: update.content.text },
          });
        }
        break;
      }
      case 'agent_thought_chunk': {
        if (update.content.type === 'text') {
          this.recordStreamChunkSpeed(sessionId, update.content.text);
          this.eventBus.emit({
            type: 'acp/agentThoughtChunk',
            payload: { sessionId, text: update.content.text },
          });
        }
        break;
      }
      case 'tool_call':
      case 'tool_call_update': {
        const payload = this.mapToolCall(sessionId, update);
        const speed = this.getOrCreateMetrics(sessionId).speed;
        if (payload.status === 'pending' || payload.status === 'in_progress') {
          speed.onToolStart(payload.toolCallId);
        } else if (payload.status === 'completed' || payload.status === 'failed') {
          speed.onToolEnd(payload.toolCallId);
        }
        this.eventBus.emit({
          type: 'acp/toolCall',
          payload,
        });
        break;
      }
      case 'config_option_update': {
        const config = this.extractConfigFromOptions(update.configOptions);
        if (config) {
          this.lastSessionConfig = config;
          this.sessionConfigs.set(sessionId, config);
          this.eventBus.emit({
            type: 'acp/sessionConfig',
            payload: { sessionId, config },
          });
        }
        break;
      }
      case 'usage_update': {
        this.getOrCreateMetrics(sessionId).contextUpdateReceived = true;
        const prev = this.sessionUsage.get(sessionId);
        const usage: ContextUsageState = {
          usedTokens: update.used,
          contextTokensFresh: true,
          contextWindow: update.size,
          inputTokens: prev?.inputTokens ?? 0,
          outputTokens: prev?.outputTokens ?? 0,
          cacheReadTokens: prev?.cacheReadTokens ?? null,
          lastCacheReadTokens: prev?.lastCacheReadTokens ?? null,
          lastCacheHitPercent: prev?.lastCacheHitPercent ?? null,
          avgCacheHitPercent: prev?.avgCacheHitPercent ?? null,
          lastCacheDrop: prev?.lastCacheDrop ?? null,
          tokensPerSecond: prev?.tokensPerSecond ?? null,
          lastTurnDurationMs: prev?.lastTurnDurationMs ?? null,
          costUsd: update.cost?.amount ?? prev?.costUsd,
        };
        this.sessionUsage.set(sessionId, usage);
        this.eventBus.emit({
          type: 'acp/usageUpdate',
          payload: { sessionId, usage },
        });
        break;
      }
      case 'available_commands_update': {
        const rawCommands = Array.isArray(update.availableCommands)
          ? update.availableCommands
          : [];
        const items: SlashCommandItem[] = [];
        for (const cmd of rawCommands) {
          const rawName = typeof cmd?.name === 'string' ? cmd.name.trim().replace(/^\/+/, '') : '';
          if (!rawName) continue;
          const isSkill = rawName.toLowerCase().startsWith('skill:');
          const displayName = isSkill ? rawName.slice('skill:'.length) : rawName;
          items.push({
            name: displayName,
            description: typeof cmd.description === 'string' ? cmd.description.trim() : '',
            kind: isSkill ? 'skill' : 'command',
            insertText: `/${rawName}`,
            source: 'acp',
          });
        }
        this.availableCommands = items;
        this.eventBus.emit({
          type: 'acp/availableCommands',
          payload: { agentId: this.agentId, items },
        });
        break;
      }
      default:
        break;
    }
  }

  private extractConfigFromOptions(
    configOptions: ReadonlyArray<Record<string, unknown>> | null | undefined
  ): SessionConfigState | null {
    if (!configOptions || configOptions.length === 0) {
      return null;
    }
    const flattenOptions = (raw: unknown): ModelOptionItem[] => {
      if (!Array.isArray(raw)) {
        return [];
      }
      const items: ModelOptionItem[] = [];
      for (const entry of raw) {
        if (!entry || typeof entry !== 'object') {
          continue;
        }
        const rec = entry as Record<string, unknown>;
        if (typeof rec.value === 'string') {
          items.push({
            value: rec.value,
            name: typeof rec.name === 'string' && rec.name.trim() ? rec.name : rec.value,
          });
        } else if (Array.isArray(rec.options)) {
          items.push(...flattenOptions(rec.options));
        }
      }
      return items;
    };

    const modelOpt = configOptions.find(
      (opt) => opt.id === 'model' || opt.category === 'model'
    );
    const effortOpt = configOptions.find(
      (opt) =>
        opt.id === 'thought_level' ||
        opt.id === 'thinking' ||
        opt.id === 'reasoning_effort' ||
        opt.category === 'thought_level'
    );

    const availableModels = modelOpt ? flattenOptions(modelOpt.options) : undefined;
    const modelId = typeof modelOpt?.currentValue === 'string' ? modelOpt.currentValue : undefined;
    const modelName =
      availableModels?.find((m) => m.value === modelId)?.name ?? modelId;

    const availableEfforts = effortOpt ? flattenOptions(effortOpt.options) : undefined;
    const effortId = typeof effortOpt?.currentValue === 'string' ? effortOpt.currentValue : undefined;
    const effortLabel =
      availableEfforts?.find((e) => e.value === effortId)?.name ?? effortId;

    if (!modelId && !effortId && !availableModels?.length && !availableEfforts?.length) {
      return null;
    }
    return {
      modelId,
      modelName,
      modelConfigId: typeof modelOpt?.id === 'string' ? modelOpt.id : undefined,
      availableModels,
      effortId,
      effortLabel,
      effortConfigId: typeof effortOpt?.id === 'string' ? effortOpt.id : undefined,
      availableEfforts,
    };
  }

  private mapToolCall(
    sessionId: string,
    update: Extract<SessionUpdate, { sessionUpdate: 'tool_call' | 'tool_call_update' }>
  ): AcpToolCallPayload {
    const diffContent = update.content?.find((item) => item.type === 'diff');
    return {
      sessionId,
      toolCallId: update.toolCallId,
      title: update.title ?? update.toolCallId,
      kind: update.kind ?? undefined,
      status: update.status ?? undefined,
      rawInput: update.rawInput,
      rawOutput: update.rawOutput,
      locations: update.locations?.map((loc) => ({
        path: loc.path,
        line: loc.line,
      })),
      diff: diffContent
        ? {
            path: diffContent.path,
            oldText: diffContent.oldText,
            newText: diffContent.newText,
          }
        : undefined,
    };
  }

  private getOrCreateMetrics(sessionId: string) {
    let m = this.sessionMetrics.get(sessionId);
    if (!m) {
      m = {
        turnStartedAt: null,
        contextUpdateReceived: false,
        totalIn: 0,
        totalOut: 0,
        totalCacheRead: 0,
        speed: new TurnSpeedTracker(),
      };
      this.sessionMetrics.set(sessionId, m);
    }
    return m;
  }

  private recordStreamChunkSpeed(sessionId: string, text: string): void {
    const metrics = this.getOrCreateMetrics(sessionId);
    const liveTps = metrics.speed.onTextChunk(text);
    if (liveTps === null) {
      return;
    }
    const prev = this.sessionUsage.get(sessionId);
    const updated: ContextUsageState = {
      usedTokens: prev?.usedTokens ?? 0,
      contextTokensFresh: metrics.contextUpdateReceived,
      contextWindow: prev?.contextWindow ?? 1_048_576,
      inputTokens: prev?.inputTokens ?? metrics.totalIn,
      outputTokens: prev?.outputTokens ?? metrics.totalOut,
      cacheReadTokens: prev?.cacheReadTokens ?? null,
      lastCacheReadTokens: prev?.lastCacheReadTokens ?? null,
      lastCacheHitPercent: prev?.lastCacheHitPercent ?? null,
      avgCacheHitPercent: prev?.avgCacheHitPercent ?? null,
      lastCacheDrop: prev?.lastCacheDrop ?? null,
      tokensPerSecond: liveTps,
      lastTurnDurationMs: metrics.speed.getGenerationMs() ?? prev?.lastTurnDurationMs ?? null,
      costUsd: prev?.costUsd,
    };
    this.sessionUsage.set(sessionId, updated);
    this.eventBus.emit({
      type: 'acp/usageUpdate',
      payload: { sessionId, usage: updated },
    });
  }

  private applyPromptResponseUsage(
    sessionId: string,
    raw?: {
      inputTokens?: number;
      outputTokens?: number;
      cachedReadTokens?: number;
      thoughtTokens?: number;
      totalTokens?: number;
    }
  ): void {
    const metrics = this.getOrCreateMetrics(sessionId);
    metrics.turnStartedAt = null;
    const contextTokensFresh = metrics.contextUpdateReceived;
    metrics.contextUpdateReceived = false;
    if (!raw) {
      metrics.speed.reset();
      const previous = this.sessionUsage.get(sessionId);
      if (previous && previous.contextTokensFresh !== contextTokensFresh) {
        const usage = { ...previous, contextTokensFresh };
        this.sessionUsage.set(sessionId, usage);
        this.eventBus.emit({ type: 'acp/usageUpdate', payload: { sessionId, usage } });
      }
      return;
    }

    const turnIn = typeof raw.inputTokens === 'number' && raw.inputTokens >= 0 ? raw.inputTokens : 0;
    const turnOut =
      typeof raw.outputTokens === 'number' && raw.outputTokens >= 0 ? raw.outputTokens : 0;
    const turnCacheRead =
      typeof raw.cachedReadTokens === 'number' && raw.cachedReadTokens >= 0
        ? raw.cachedReadTokens
        : null;

    metrics.totalIn += turnIn;
    metrics.totalOut += turnOut;
    if (turnCacheRead !== null) {
      metrics.totalCacheRead += turnCacheRead;
    }

    const prev = this.sessionUsage.get(sessionId);
    const hasCacheData = turnCacheRead !== null || (prev?.cacheReadTokens ?? null) !== null;
    const turnPromptTokens = turnCacheRead !== null ? turnIn + turnCacheRead : 0;
    const lastCacheHitPercent =
      turnCacheRead !== null && turnPromptTokens > 0
        ? Math.min(100, Math.round((turnCacheRead / turnPromptTokens) * 100))
        : (prev?.lastCacheHitPercent ?? null);
    const lastCacheDrop = detectCacheDrop({
      prevHitPercent: prev?.lastCacheHitPercent,
      turnInputTokens: turnIn,
      turnCacheReadTokens: turnCacheRead,
    });

    const totalPromptTokens = metrics.totalIn + metrics.totalCacheRead;
    const avgCacheHitPercent =
      hasCacheData && totalPromptTokens > 0
        ? Math.min(100, Math.round((metrics.totalCacheRead / totalPromptTokens) * 100))
        : (prev?.avgCacheHitPercent ?? null);

    const finalized = metrics.speed.finish(turnOut);
    const tokensPerSecond = finalized.tokensPerSecond ?? prev?.tokensPerSecond ?? null;
    const durationMs = finalized.durationMs;

    const updated: ContextUsageState = {
      // Prompt response totals are billing/turn metrics, not an ACP usage_update.
      // Keep the display estimate, but do not mark it as a fresh context measurement.
      usedTokens: contextTokensFresh
        ? (prev?.usedTokens ?? 0)
        : (raw.totalTokens ?? (turnIn + turnOut || prev?.usedTokens || 0)),
      contextTokensFresh,
      contextWindow: prev?.contextWindow ?? 1_048_576,
      inputTokens: metrics.totalIn,
      outputTokens: metrics.totalOut,
      cacheReadTokens: hasCacheData ? metrics.totalCacheRead : null,
      lastCacheReadTokens: turnCacheRead ?? prev?.lastCacheReadTokens ?? null,
      lastCacheHitPercent,
      avgCacheHitPercent,
      lastCacheDrop,
      tokensPerSecond,
      lastTurnDurationMs: durationMs ?? prev?.lastTurnDurationMs ?? null,
      costUsd: prev?.costUsd,
    };
    this.sessionUsage.set(sessionId, updated);
    this.eventBus.emit({
      type: 'acp/usageUpdate',
      payload: { sessionId, usage: updated },
    });
  }

  private setState(state: AcpConnectionState, error?: string): void {
    this.lastConnectionError = error;
    if (this.state === state && !error) {
      return;
    }
    this.state = state;
    this.eventBus.emit({
      type: 'acp/connectionState',
      payload: { agentId: this.agentId, state, error },
    });
  }

  private cleanupProcess(): void {
    this.liveSessions.clear();
    this.replayBuffers.clear();
    this.sessionMetrics.clear();
    if (this.connection) {
      this.connection.close();
      this.connection = null;
    }
    if (this.child && !this.child.killed) {
      this.child.kill();
    }
    this.child = null;
  }
}
