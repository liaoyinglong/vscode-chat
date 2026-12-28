import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import type { ContentBlock } from '@agentclientprotocol/sdk';
import {
  detectCacheDrop,
  type AcpConnectionState,
  type AcpToolCallPayload,
  type AgentId,
  type ContextUsageState,
  type ModelOptionItem,
  type PersistedTurn,
  type SessionConfigState,
  type SlashCommandItem,
} from '@vscode-chat/shared/protocol';
import {
  TypedEventBus,
  type AgentBackend,
  type AgentEvent,
  type AgentSessionSummary,
} from './agentBackend.js';
import { TurnSpeedTracker } from './tokenSpeed.js';

interface PendingRpc {
  resolve: (data: Record<string, unknown>) => void;
  reject: (err: Error) => void;
}

interface RpcModelInfo {
  id: string;
  name?: string;
  provider: string;
  contextWindow?: number;
  reasoning?: boolean;
  thinkingLevelMap?: Record<string, string | null>;
}

const DEFAULT_EFFORT_OPTIONS: ModelOptionItem[] = [
  { value: 'low', name: 'Low' },
  { value: 'medium', name: 'Medium' },
  { value: 'high', name: 'High' },
  { value: 'xhigh', name: 'Extra' },
];

export interface RpcBackendOptions {
  /** Agent identity: 'pi' or 'omp' (both speak the same `--mode rpc` JSONL protocol). */
  agentId: Extract<AgentId, 'pi' | 'omp'>;
  command?: string;
  cwd?: string;
  onLog?: (line: string) => void;
}

const RPC_AGENT_PROFILES: Record<
  Extract<AgentId, 'pi' | 'omp'>,
  {
    defaultCommand: string;
    displayName: string;
    /** Home-relative session store root, e.g. `.pi/agent/sessions`. */
    sessionRoot: string[];
    encodeSessionDirName: (cwd: string) => string;
  }
> = {
  pi: {
    defaultCommand: 'pi',
    displayName: 'Pi',
    sessionRoot: ['.pi', 'agent', 'sessions'],
    encodeSessionDirName: (cwd) => `--${path.resolve(cwd).replace(/^[/\\]/, '').replace(/[/\\:]/g, '-') }--`,
  },
  omp: {
    defaultCommand: 'omp',
    displayName: 'OMP',
    sessionRoot: ['.omp', 'agent', 'sessions'],
    // omp keys sessions by cwd relative to the home directory when possible:
    // C:\Users\u\Documents\work\x -> -Documents-work-x
    // outside home: C:\Windows\System32 -> --C--Windows-System32--
    encodeSessionDirName: (cwd) => {
      const resolved = path.resolve(cwd);
      const home = path.resolve(os.homedir());
      const rel = path.relative(home, resolved);
      if (rel && !rel.startsWith(`..${path.sep}`) && rel !== '..' && !path.isAbsolute(rel)) {
        return `-${rel.replace(/[/\\]/g, '-')}`;
      }
      return `--${resolved.replace(/^[/\\]/, '').replace(/[/\\:]/g, '-') }--`;
    },
  },
};

export function encodeRpcSessionDirName(agentId: 'pi' | 'omp', cwd: string): string {
  return RPC_AGENT_PROFILES[agentId].encodeSessionDirName(cwd);
}

export function getRpcSessionRoot(agentId: 'pi' | 'omp', homeDir?: string): string {
  return path.join(homeDir ?? os.homedir(), ...RPC_AGENT_PROFILES[agentId].sessionRoot);
}

function modelCompositeKey(provider: string, id: string): string {
  return `${provider}::${id}`;
}

function parseCompositeKey(value: string): { provider?: string; modelId: string } {
  const idx = value.indexOf('::');
  if (idx > 0) {
    return { provider: value.slice(0, idx), modelId: value.slice(idx + 2) };
  }
  return { modelId: value };
}

/**
 * Direct native backend for pi/omp `--mode rpc` (JSONL over stdio) with zero external adapters.
 * omp is a pi fork sharing the RPC wire protocol; session storage layout differs per agent.
 */
const SESSION_SCAN_CHUNK_BYTES = 64 * 1024;
const SESSION_SCAN_MAX_BYTES = 1024 * 1024;

async function readFileHead(filePath: string, maxBytes = SESSION_SCAN_MAX_BYTES): Promise<string> {
  const handle = await fs.open(filePath, 'r');
  try {
    const buffer = Buffer.allocUnsafe(Math.min(maxBytes, SESSION_SCAN_CHUNK_BYTES));
    let totalRead = 0;
    const chunks: string[] = [];
    while (totalRead < maxBytes) {
      const toRead = Math.min(buffer.length, maxBytes - totalRead);
      const { bytesRead } = await handle.read(buffer, 0, toRead, totalRead);
      if (bytesRead <= 0) {
        break;
      }
      totalRead += bytesRead;
      const chunk = buffer.subarray(0, bytesRead).toString('utf8');
      chunks.push(chunk);
      const joined = chunks.join('');
      const userIdx = joined.indexOf('"role":"user"');
      if (userIdx !== -1 && joined.indexOf('\n', userIdx) !== -1) {
        return joined;
      }
    }
    return chunks.join('');
  } finally {
    await handle.close();
  }
}

export class RpcBackend implements AgentBackend {
  public readonly agentId: Extract<AgentId, 'pi' | 'omp'>;
  private command: string;
  private readonly defaultCwd: string;
  private readonly onLog?: (line: string) => void;

  private child: ChildProcessWithoutNullStreams | null = null;
  private connectPromise: Promise<void> | null = null;
  private stdoutBuffer = '';
  private reqCounter = 0;
  private readonly pending = new Map<string, PendingRpc>();

  private activeSessionId: string | null = null;
  private readonly sessionFiles = new Map<string, string>();
  private readonly sessionSummaryCache = new Map<
    string,
    { mtimeMs: number; size: number; summary: AgentSessionSummary }
  >();
  private availableModels: RpcModelInfo[] = [];
  private availableCommands: SlashCommandItem[] = [];
  private currentModel: RpcModelInfo | null = null;
  private currentThinkingLevel = 'medium';
  private lastSessionConfig: SessionConfigState | null = null;
  private lastConnectionError?: string;

  private readonly sessionUsage = new Map<string, ContextUsageState>();
  private readonly sessionMetrics = new Map<
    string,
    {
      turnStartedAt: number | null;
      totalIn: number;
      totalOut: number;
      totalCacheRead: number;
      speed: TurnSpeedTracker;
    }
  >();
  private configuredDefaults: { defaultModel?: string; defaultEffort?: string } = {};

  private state: AcpConnectionState = 'disconnected';
  private readonly eventBus = new TypedEventBus<AgentEvent>();

  constructor(options: RpcBackendOptions) {
    this.agentId = options.agentId;
    this.command = options.command?.trim() || RPC_AGENT_PROFILES[this.agentId].defaultCommand;
    this.defaultCwd = options.cwd ?? process.cwd();
    this.onLog = options.onLog;
  }

  public get connectionState(): AcpConnectionState {
    return this.state;
  }

  public onEvent(listener: (event: AgentEvent) => void): () => void {
    return this.eventBus.subscribe(listener);
  }

  public get connectionError(): string | undefined {
    return this.lastConnectionError;
  }

  public get sessionConfig(): SessionConfigState | null {
    return this.lastSessionConfig;
  }

  public updateCommand(command: string): void {
    const next = command.trim() || RPC_AGENT_PROFILES[this.agentId].defaultCommand;
    if (next === this.command) {
      return;
    }
    this.command = next;
    this.cleanupProcess();
    this.setState('disconnected');
  }

  public getSessionConfig(_sessionId: string | null): SessionConfigState | null {
    return this.lastSessionConfig;
  }

  public getSessionUsage(sessionId: string | null): ContextUsageState | null {
    return sessionId ? (this.sessionUsage.get(sessionId) ?? null) : null;
  }

  public getAvailableCommands(): SlashCommandItem[] {
    return this.availableCommands;
  }

  public hasLiveSession(sessionId: string): boolean {
    return Boolean(this.child && this.activeSessionId === sessionId);
  }

  public setDefaultConfig(defaults: { defaultModel?: string; defaultEffort?: string }): void {
    this.configuredDefaults = {
      defaultModel: defaults.defaultModel?.trim() || undefined,
      defaultEffort: defaults.defaultEffort?.trim() || undefined,
    };
  }

  private async ensureConnected(): Promise<void> {
    if (this.child && !this.child.killed) {
      return;
    }
    if (this.connectPromise) {
      return this.connectPromise;
    }
    this.connectPromise = this.startProcess().finally(() => {
      this.connectPromise = null;
    });
    return this.connectPromise;
  }

  private async startProcess(): Promise<void> {
    this.setState('connecting');
    const child = spawn(this.command, ['--mode', 'rpc'], {
      cwd: this.defaultCwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: process.env,
    });
    this.child = child;
    this.stdoutBuffer = '';

    child.stdout.on('data', (chunk: Buffer) => {
      this.stdoutBuffer += chunk.toString('utf8');
      const lines = this.stdoutBuffer.split('\n');
      this.stdoutBuffer = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        this.handleStdoutLine(trimmed);
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8').trim();
      if (text) {
        this.onLog?.(`[${this.agentId} stderr] ${text}`);
      }
    });

    child.on('error', (err) => {
      this.setState('error', err.message);
      this.rejectAllPending(err);
      this.cleanupProcess();
    });

    child.on('exit', (code, signal) => {
      this.onLog?.(`[${this.agentId} exit] code=${String(code)} signal=${String(signal)}`);
      this.rejectAllPending(new Error(`${this.agentId} exited (${String(code ?? signal)})`));
      if (this.connectionState !== 'disconnected') {
        this.setState('disconnected');
      }
      this.cleanupProcess();
    });

    await this.refreshConfig();
    this.setState('ready');
  }

  private sendRpc(type: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    if (!this.child || this.child.killed) {
      return Promise.reject(new Error(`${this.agentId} RPC process is not running`));
    }
    const id = `${this.agentId}-req-${++this.reqCounter}`;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      const payload = JSON.stringify({ id, type, ...params }) + '\n';
      this.child!.stdin.write(payload, (err) => {
        if (err) {
          this.pending.delete(id);
          reject(err);
        }
      });
    });
  }

  private async refreshConfig(): Promise<void> {
    const [stateData, modelsData, commandsData] = await Promise.all([
      this.sendRpc('get_state'),
      this.sendRpc('get_available_models'),
      this.sendRpc('get_commands').catch((): Record<string, unknown> => ({})),
    ]);

    if (typeof stateData.sessionId === 'string' && stateData.sessionId) {
      this.activeSessionId = stateData.sessionId;
      if (typeof stateData.sessionFile === 'string' && stateData.sessionFile) {
        this.sessionFiles.set(stateData.sessionId, stateData.sessionFile);
      }
    }
    if (stateData.model && typeof stateData.model === 'object') {
      this.currentModel = stateData.model as RpcModelInfo;
    }
    if (typeof stateData.thinkingLevel === 'string') {
      this.currentThinkingLevel = stateData.thinkingLevel;
    }
    if (Array.isArray(modelsData.models)) {
      this.availableModels = modelsData.models as RpcModelInfo[];
    }
    if (Array.isArray(commandsData.commands)) {
      const items: SlashCommandItem[] = [];
      for (const raw of commandsData.commands as Array<Record<string, unknown>>) {
        const rawName = typeof raw?.name === 'string' ? raw.name.trim().replace(/^\/+/, '') : '';
        if (!rawName) continue;
        const source = typeof raw.source === 'string' ? raw.source : this.agentId;
        const isSkill = source === 'skill' || rawName.toLowerCase().startsWith('skill:');
        const displayName = rawName.toLowerCase().startsWith('skill:')
          ? rawName.slice('skill:'.length)
          : rawName;
        items.push({
          name: displayName,
          description: typeof raw.description === 'string' ? raw.description.trim() : '',
          kind: isSkill ? 'skill' : 'command',
          insertText: isSkill
            ? rawName.toLowerCase().startsWith('skill:')
              ? `/${rawName}`
              : `/skill:${displayName}`
            : `/${rawName}`,
          source,
        });
      }
      this.availableCommands = items;
      this.eventBus.emit({
        type: 'acp/availableCommands',
        payload: { agentId: this.agentId, items },
      });
    }
    this.emitConfigUpdate();
  }

  private buildSessionConfig(): SessionConfigState {
    const models: ModelOptionItem[] = this.availableModels.map((m) => ({
      value: modelCompositeKey(m.provider, m.id),
      name: m.name?.trim() ? m.name.trim() : m.id,
    }));

    const currentKey = this.currentModel
      ? modelCompositeKey(this.currentModel.provider, this.currentModel.id)
      : undefined;
    const currentName = this.currentModel?.name?.trim() || this.currentModel?.id;

    let efforts = DEFAULT_EFFORT_OPTIONS;
    const levelMap = this.currentModel?.thinkingLevelMap;
    if (levelMap && typeof levelMap === 'object') {
      const supported = Object.entries(levelMap)
        .filter(([, mapped]) => mapped !== null && mapped !== undefined)
        .map(([key]) => ({
          value: key,
          name: key === 'xhigh' ? 'Extra' : key.charAt(0).toUpperCase() + key.slice(1),
        }));
      if (supported.length > 0) {
        efforts = supported;
      }
    }

    const effortLabel =
      efforts.find((e) => e.value === this.currentThinkingLevel)?.name ??
      this.currentThinkingLevel;

    return {
      modelId: currentKey,
      modelName: currentName,
      modelConfigId: 'model',
      availableModels: models,
      effortId: this.currentThinkingLevel,
      effortLabel,
      effortConfigId: 'thought_level',
      availableEfforts: efforts,
    };
  }

  private emitConfigUpdate(): void {
    const config = this.buildSessionConfig();
    this.lastSessionConfig = config;
    this.eventBus.emit({
      type: 'acp/sessionConfig',
      payload: {
        agentId: this.agentId,
        sessionId: this.activeSessionId ?? undefined,
        config,
      },
    });
  }

  public async listSessions(cwd?: string): Promise<AgentSessionSummary[]> {
    const targetCwd = cwd ?? this.defaultCwd;
    const dir = path.join(
      getRpcSessionRoot(this.agentId),
      encodeRpcSessionDirName(this.agentId, targetCwd)
    );
    let entries: string[];
    try {
      entries = await fs.readdir(dir);
    } catch {
      return [];
    }

    const summaries: AgentSessionSummary[] = [];
    const seenPaths = new Set<string>();
    for (const file of entries) {
      if (!file.endsWith('.jsonl')) continue;
      const fullPath = path.join(dir, file);
      seenPaths.add(fullPath);
      try {
        const stat = await fs.stat(fullPath);
        const cached = this.sessionSummaryCache.get(fullPath);
        if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
          this.sessionFiles.set(cached.summary.sessionId, fullPath);
          summaries.push(cached.summary);
          continue;
        }
        const content = await readFileHead(fullPath);
        const lines = content.split('\n');
        let sessionId = file.replace(/\.jsonl$/, '');
        let title = '';
        let explicitTitle = false;
        for (const raw of lines.slice(0, 60)) {
          if (!raw.trim()) continue;
          try {
            const entry = JSON.parse(raw) as Record<string, unknown>;
            if (entry.type === 'session' && typeof entry.id === 'string') {
              sessionId = entry.id;
            }
            if (entry.type === 'session_info' && typeof entry.name === 'string' && entry.name.trim()) {
              title = entry.name.trim().replace(/\s+/g, ' ').slice(0, 56);
              explicitTitle = true;
            }
            if (!explicitTitle && !title && entry.type === 'message') {
              const msg = entry.message as Record<string, unknown> | undefined;
              if (msg?.role === 'user') {
                const extracted = this.extractTextFromContent(msg.content).replace(/\s+/g, ' ').trim();
                if (extracted) {
                  title = extracted.slice(0, 56);
                }
              }
            }
          } catch {
            // Skip malformed or truncated JSONL line.
          }
        }
        const summary: AgentSessionSummary = {
          sessionId,
          title: title || `${RPC_AGENT_PROFILES[this.agentId].displayName} Thread`,
          cwd: targetCwd,
          updatedAt: stat.mtimeMs,
        };
        this.sessionSummaryCache.set(fullPath, {
          mtimeMs: stat.mtimeMs,
          size: stat.size,
          summary,
        });
        this.sessionFiles.set(sessionId, fullPath);
        summaries.push(summary);
      } catch {
        // Ignore unreadable file.
      }
    }

    const dirPrefix = dir + path.sep;
    for (const cachedPath of this.sessionSummaryCache.keys()) {
      if (cachedPath.startsWith(dirPrefix) && !seenPaths.has(cachedPath)) {
        this.sessionSummaryCache.delete(cachedPath);
      }
    }

    summaries.sort((a, b) => b.updatedAt - a.updatedAt);
    return summaries.slice(0, 50);
  }

  public async loadSession(sessionId: string, cwd?: string): Promise<PersistedTurn[]> {
    await this.ensureConnected();
    let sessionFile = this.sessionFiles.get(sessionId);
    if (!sessionFile) {
      await this.listSessions(cwd);
      sessionFile = this.sessionFiles.get(sessionId);
    }
    if (sessionFile) {
      await this.sendRpc('switch_session', { sessionPath: sessionFile });
    } else if (this.activeSessionId !== sessionId) {
      throw new Error(
        `Cannot restore ${this.agentId} session ${sessionId}: session file not found`
      );
    }
    await this.refreshConfig();
    await this.applyPreferredConfig();
    const res = await this.sendRpc('get_messages');
    const rawMessages = Array.isArray(res.messages) ? res.messages : [];
    return this.convertRpcMessagesToTurns(sessionId, rawMessages as Array<Record<string, unknown>>);
  }

  public async createSession(_cwd?: string): Promise<string> {
    await this.ensureConnected();
    await this.sendRpc('new_session');
    await this.refreshConfig();
    await this.applyPreferredConfig();
    const sid = this.activeSessionId ?? `${this.agentId}-${Date.now()}`;
    this.activeSessionId = sid;
    this.eventBus.emit({
      type: 'acp/sessionCreated',
      payload: { sessionId: sid },
    });
    return sid;
  }

  private async applyPreferredConfig(): Promise<void> {
    const currentModelKey = this.currentModel
      ? `${this.currentModel.provider}/${this.currentModel.id}`
      : undefined;
    if (
      this.configuredDefaults.defaultModel &&
      this.configuredDefaults.defaultModel !== currentModelKey &&
      this.configuredDefaults.defaultModel !== this.currentModel?.id
    ) {
      try {
        await this.setConfigOption(
          this.activeSessionId ?? '',
          'model',
          this.configuredDefaults.defaultModel
        );
      } catch {
        // Ignore unavailable model on current RPC backend.
      }
    }
    if (
      this.configuredDefaults.defaultEffort &&
      this.configuredDefaults.defaultEffort !== this.currentThinkingLevel
    ) {
      try {
        await this.setConfigOption(
          this.activeSessionId ?? '',
          'thought_level',
          this.configuredDefaults.defaultEffort
        );
      } catch {
        // Ignore unsupported level on current model.
      }
    }
  }

  public async setConfigOption(sessionId: string, configId: string, value: string): Promise<void> {
    await this.ensureConnected();
    if (configId === 'model') {
      const { provider, modelId } = parseCompositeKey(value);
      const found = this.availableModels.find(
        (m) => m.id === modelId && (!provider || m.provider === provider)
      );
      await this.sendRpc('set_model', {
        provider: found?.provider ?? provider ?? this.currentModel?.provider,
        modelId: found?.id ?? modelId,
      });
    } else if (configId === 'thought_level') {
      await this.sendRpc('set_thinking_level', { level: value });
    }
    await this.refreshConfig();
    void sessionId;
  }

  public async sendPrompt(sessionId: string, prompt: string | ContentBlock[]): Promise<void> {
    await this.ensureConnected();
    if (this.activeSessionId !== sessionId && this.sessionFiles.has(sessionId)) {
      await this.sendRpc('switch_session', { sessionPath: this.sessionFiles.get(sessionId) });
      this.activeSessionId = sessionId;
    }
    const metrics = this.getOrCreateMetrics(sessionId);
    metrics.turnStartedAt = Date.now();
    metrics.speed.start(metrics.turnStartedAt);

    let message = '';
    const images: Array<{ type: 'image'; data: string; mimeType: string }> = [];
    if (typeof prompt === 'string') {
      message = prompt;
    } else {
      const textParts: string[] = [];
      for (const block of prompt) {
        if (block.type === 'text') {
          textParts.push(block.text);
        } else if (block.type === 'image') {
          images.push({ type: 'image', data: block.data, mimeType: block.mimeType });
        }
      }
      message = textParts.join('\n');
    }

    try {
      await this.sendRpc('prompt', {
        message,
        ...(images.length > 0 ? { images } : {}),
      });
    } catch (err) {
      metrics.turnStartedAt = null;
      metrics.speed.reset();
      const errMsg = err instanceof Error ? err.message : String(err);
      this.eventBus.emit({
        type: 'acp/error',
        payload: { sessionId, message: errMsg },
      });
      throw err;
    }
  }

  public async cancelTurn(_sessionId: string): Promise<void> {
    if (!this.child || this.child.killed) {
      return;
    }
    await this.sendRpc('abort');
  }

  public async deleteSession(sessionId: string): Promise<void> {
    const sessionFile = this.sessionFiles.get(sessionId);
    this.sessionFiles.delete(sessionId);
    if (this.activeSessionId === sessionId) {
      this.activeSessionId = null;
    }
    if (!sessionFile) {
      return;
    }
    try {
      await fs.unlink(sessionFile);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | undefined)?.code;
      if (code !== 'ENOENT') {
        throw err;
      }
    }
  }

  public dispose(): void {
    this.setState('disconnected');
    this.cleanupProcess();
    this.eventBus.clear();
  }

  private handleStdoutLine(line: string): void {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return;
    }

    const type = msg.type;
    if (type === 'response' && typeof msg.id === 'string') {
      const pending = this.pending.get(msg.id);
      if (pending) {
        this.pending.delete(msg.id);
        if (msg.success === false) {
          pending.reject(new Error(typeof msg.error === 'string' ? msg.error : `${this.agentId} RPC error`));
        } else {
          pending.resolve((msg.data as Record<string, unknown>) ?? {});
        }
      }
      return;
    }

    if (type === 'extension_ui_request' && typeof msg.id === 'string') {
      const method = msg.method;
      if (method === 'confirm' || method === 'select' || method === 'input' || method === 'editor') {
        const reply =
          method === 'confirm'
            ? { type: 'extension_ui_response', id: msg.id, confirmed: true }
            : { type: 'extension_ui_response', id: msg.id, cancelled: true };
        this.child?.stdin.write(JSON.stringify(reply) + '\n');
      }
      return;
    }

    const sessionId = this.activeSessionId;
    if (!sessionId) {
      return;
    }

    if (type === 'message_update') {
      const evt = msg.assistantMessageEvent as Record<string, unknown> | undefined;
      if (!evt) return;
      if (evt.type === 'text_delta' && typeof evt.delta === 'string') {
        this.recordStreamChunkSpeed(sessionId, evt.delta);
        this.eventBus.emit({
          type: 'acp/agentMessageChunk',
          payload: { sessionId, text: evt.delta },
        });
      } else if (evt.type === 'thinking_delta' && typeof evt.delta === 'string') {
        this.recordStreamChunkSpeed(sessionId, evt.delta);
        this.eventBus.emit({
          type: 'acp/agentThoughtChunk',
          payload: { sessionId, text: evt.delta },
        });
      }
      return;
    }

    if (type === 'tool_execution_start') {
      const payload: AcpToolCallPayload = {
        sessionId,
        toolCallId: String(msg.toolCallId ?? `tool-${Date.now()}`),
        title: String(msg.toolName ?? 'tool'),
        status: 'in_progress',
        rawInput: msg.args,
      };
      this.getOrCreateMetrics(sessionId).speed.onToolStart(payload.toolCallId);
      this.eventBus.emit({ type: 'acp/toolCall', payload });
      return;
    }

    if (type === 'tool_execution_end') {
      const payload: AcpToolCallPayload = {
        sessionId,
        toolCallId: String(msg.toolCallId ?? `tool-${Date.now()}`),
        title: String(msg.toolName ?? 'tool'),
        status: msg.isError ? 'failed' : 'completed',
        rawOutput: msg.result,
      };
      this.getOrCreateMetrics(sessionId).speed.onToolEnd(payload.toolCallId);
      this.eventBus.emit({ type: 'acp/toolCall', payload });
      return;
    }

    if (type === 'message_end') {
      const message = msg.message as Record<string, unknown> | undefined;
      if (message?.role === 'assistant' && message.usage && typeof message.usage === 'object') {
        this.recordAssistantUsage(sessionId, message.usage as Record<string, unknown>);
      }
      return;
    }

    if (type === 'agent_end') {
      const metrics = this.sessionMetrics.get(sessionId);
      if (metrics) {
        metrics.turnStartedAt = null;
      metrics.speed.reset();
      }
      this.eventBus.emit({
        type: 'acp/turnFinished',
        payload: { sessionId, stopReason: 'end_turn' },
      });
    }
  }

  private recordAssistantUsage(sessionId: string, raw: Record<string, unknown>): void {
    const metrics = this.getOrCreateMetrics(sessionId);
    const turnIn = typeof raw.input === 'number' ? raw.input : 0;
    const turnOut = typeof raw.output === 'number' ? raw.output : 0;
    const turnCacheRead = typeof raw.cacheRead === 'number' ? raw.cacheRead : null;
    const totalTokens = typeof raw.totalTokens === 'number' ? raw.totalTokens : turnIn + turnOut;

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

    const usage: ContextUsageState = {
      usedTokens: totalTokens,
      contextWindow: this.currentModel?.contextWindow ?? prev?.contextWindow ?? 200_000,
      inputTokens: metrics.totalIn,
      outputTokens: metrics.totalOut,
      cacheReadTokens: hasCacheData ? metrics.totalCacheRead : null,
      lastCacheReadTokens: turnCacheRead ?? prev?.lastCacheReadTokens ?? null,
      lastCacheHitPercent,
      avgCacheHitPercent,
      lastCacheDrop,
      tokensPerSecond,
      lastTurnDurationMs: durationMs ?? prev?.lastTurnDurationMs ?? null,
    };
    this.sessionUsage.set(sessionId, usage);
    this.eventBus.emit({
      type: 'acp/usageUpdate',
      payload: { agentId: this.agentId, sessionId, usage },
    });
  }

  private convertRpcMessagesToTurns(
    sessionId: string,
    messages: Array<Record<string, unknown>>
  ): PersistedTurn[] {
    const turns: PersistedTurn[] = [];
    const toolCallById = new Map<
      string,
      { turnToolCalls: AcpToolCallPayload[]; payload: AcpToolCallPayload }
    >();

    for (let i = 0; i < messages.length; i += 1) {
      const m = messages[i];
      const role = m.role;
      const createdAt = typeof m.timestamp === 'number' ? m.timestamp : Date.now();
      if (role === 'user') {
        turns.push({
          id: `${this.agentId}-user-${i}`,
          role: 'user',
          text: this.extractTextFromContent(m.content),
          createdAt,
        });
      } else if (role === 'assistant') {
        const blocks = Array.isArray(m.content) ? (m.content as Array<Record<string, unknown>>) : [];
        const lastTurn = turns[turns.length - 1];
        const targetTurn: PersistedTurn =
          lastTurn && lastTurn.role === 'assistant'
            ? lastTurn
            : {
                id: `${this.agentId}-asst-${i}`,
                role: 'assistant',
                text: '',
                thought: '',
                toolCalls: [],
                isStreaming: false,
                createdAt,
              };
        if (targetTurn !== lastTurn) {
          turns.push(targetTurn);
        }
        targetTurn.toolCalls ??= [];
        for (const b of blocks) {
          if (b.type === 'text' && typeof b.text === 'string') {
            targetTurn.text += b.text;
          } else if (b.type === 'thinking' && typeof b.thinking === 'string') {
            targetTurn.thought = (targetTurn.thought ?? '') + b.thinking;
          } else if (b.type === 'toolCall') {
            const toolCallId = String(b.id ?? `tc-${i}-${targetTurn.toolCalls.length}`);
            const payload: AcpToolCallPayload = {
              sessionId,
              toolCallId,
              title: String(b.name ?? 'tool'),
              status: 'completed',
              rawInput: b.arguments,
            };
            targetTurn.toolCalls.push(payload);
            toolCallById.set(toolCallId, { turnToolCalls: targetTurn.toolCalls, payload });
          }
        }
      } else if (role === 'toolResult' && typeof m.toolCallId === 'string') {
        const entry = toolCallById.get(m.toolCallId);
        if (!entry) continue;
        entry.payload.status = m.isError ? 'failed' : 'completed';
        const rawOutput: Record<string, unknown> = {};
        if (m.content !== undefined) rawOutput.content = m.content;
        if (m.details !== undefined) rawOutput.details = m.details;
        if (Object.keys(rawOutput).length > 0) {
          entry.payload.rawOutput = rawOutput;
        }
        const nested = m.nestedCalls as Record<string, unknown> | undefined;
        const nestedCalls = Array.isArray(nested?.calls)
          ? (nested.calls as Array<Record<string, unknown>>)
          : [];
        if (entry.payload.title.toLowerCase() === 'codemode' && nestedCalls.length > 0) {
          const parentIdx = entry.turnToolCalls.indexOf(entry.payload);
          if (parentIdx !== -1) {
            const children: AcpToolCallPayload[] = nestedCalls.map((c, idx) => ({
              sessionId,
              toolCallId: String(c.id ?? `${m.toolCallId}/${idx + 1}`),
              title: String(c.name ?? 'tool'),
              status:
                c.status === 'error' || c.status === 'failed' ? 'failed' : 'completed',
              rawInput: c.arguments,
            }));
            entry.turnToolCalls.splice(parentIdx + 1, 0, ...children);
          }
        }
      }
    }
    return turns;
  }

  private extractTextFromContent(content: unknown): string {
    if (typeof content === 'string') {
      return content;
    }
    if (!Array.isArray(content)) {
      return '';
    }
    return content
      .map((part) => {
        if (part && typeof part === 'object' && (part as Record<string, unknown>).type === 'text') {
          return String((part as Record<string, unknown>).text ?? '');
        }
        return '';
      })
      .filter(Boolean)
      .join('\n');
  }

  private getOrCreateMetrics(sessionId: string) {
    let m = this.sessionMetrics.get(sessionId);
    if (!m) {
      m = {
        turnStartedAt: null,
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
    const usage: ContextUsageState = {
      usedTokens: prev?.usedTokens ?? 0,
      contextWindow: this.currentModel?.contextWindow ?? prev?.contextWindow ?? 200_000,
      inputTokens: prev?.inputTokens ?? metrics.totalIn,
      outputTokens: prev?.outputTokens ?? metrics.totalOut,
      cacheReadTokens: prev?.cacheReadTokens ?? null,
      lastCacheReadTokens: prev?.lastCacheReadTokens ?? null,
      lastCacheHitPercent: prev?.lastCacheHitPercent ?? null,
      avgCacheHitPercent: prev?.avgCacheHitPercent ?? null,
      lastCacheDrop: prev?.lastCacheDrop ?? null,
      tokensPerSecond: liveTps,
      lastTurnDurationMs: metrics.speed.getGenerationMs() ?? prev?.lastTurnDurationMs ?? null,
    };
    this.sessionUsage.set(sessionId, usage);
    this.eventBus.emit({
      type: 'acp/usageUpdate',
      payload: { agentId: this.agentId, sessionId, usage },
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

  private rejectAllPending(err: Error): void {
    for (const p of this.pending.values()) {
      p.reject(err);
    }
    this.pending.clear();
  }

  private cleanupProcess(): void {
    this.activeSessionId = null;
    this.sessionMetrics.clear();
    if (this.child && !this.child.killed) {
      this.child.kill();
    }
    this.child = null;
  }
}
