import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { Readable, Writable } from 'node:stream';
import {
  ClientApp,
  PROTOCOL_VERSION,
  ndJsonStream,
  type ActiveSession,
  type ClientConnection,
  type ContentBlock,
  type RequestPermissionResponse,
  type SessionUpdate,
} from '@agentclientprotocol/sdk';
import { BehaviorSubject, Subject } from 'rxjs';
import type {
  AcpConnectionState,
  AcpToolCallPayload,
  ContextUsageState,
  ExtensionToWebviewMessage,
  ModelOptionItem,
  SessionConfigState,
} from '../shared/protocol.js';

export type AcpEvent = Extract<
  ExtensionToWebviewMessage,
  | { type: 'acp/connectionState' }
  | { type: 'acp/sessionCreated' }
  | { type: 'acp/sessionConfig' }
  | { type: 'acp/usageUpdate' }
  | { type: 'acp/agentMessageChunk' }
  | { type: 'acp/agentThoughtChunk' }
  | { type: 'acp/toolCall' }
  | { type: 'acp/turnFinished' }
  | { type: 'acp/error' }
>;

export interface AgyAcpClientOptions {
  command?: string;
  args?: string[];
  cwd?: string;
  onLog?: (line: string) => void;
}

export class AgyAcpClient {
  private readonly command: string;
  private readonly args: string[];
  private readonly defaultCwd: string;
  private readonly onLog?: (line: string) => void;

  private child: ChildProcessWithoutNullStreams | null = null;
  private connection: ClientConnection | null = null;
  private connectPromise: Promise<ClientConnection> | null = null;
  private readonly sessions = new Map<string, ActiveSession>();

  public readonly connectionState$ = new BehaviorSubject<AcpConnectionState>('disconnected');
  public readonly events$ = new Subject<AcpEvent>();
  private lastSessionConfig: SessionConfigState | null = null;
  private readonly sessionUsage = new Map<string, ContextUsageState>();

  constructor(options: AgyAcpClientOptions = {}) {
    this.command = options.command ?? 'agy';
    this.args = options.args ?? ['acp', '--stdio'];
    this.defaultCwd = options.cwd ?? process.cwd();
    this.onLog = options.onLog;
  }

  public get connectionState(): AcpConnectionState {
    return this.connectionState$.getValue();
  }

  public get sessionConfig(): SessionConfigState | null {
    return this.lastSessionConfig;
  }

  public getSessionUsage(sessionId: string | null): ContextUsageState | null {
    return sessionId ? (this.sessionUsage.get(sessionId) ?? null) : null;
  }

  public hasLiveSession(sessionId: string): boolean {
    return this.sessions.has(sessionId);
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

  public async createSession(cwd?: string): Promise<string> {
    const conn = await this.ensureConnected();
    const session = await conn.agent.buildSession(cwd ?? this.defaultCwd).start();
    this.sessions.set(session.sessionId, session);
    this.events$.next({
      type: 'acp/sessionCreated',
      payload: { sessionId: session.sessionId },
    });
    const config = this.extractConfigFromOptions(session.newSessionResponse?.configOptions);
    if (config) {
      this.lastSessionConfig = config;
      this.events$.next({
        type: 'acp/sessionConfig',
        payload: { sessionId: session.sessionId, config },
      });
    }
    void this.pumpSessionUpdates(session);
    return session.sessionId;
  }

  public async setConfigOption(sessionId: string, configId: string, value: string): Promise<void> {
    const conn = await this.ensureConnected();
    const res = await conn.agent.request('session/set_config_option', {
      sessionId,
      configId,
      value,
    });
    const config = this.extractConfigFromOptions(res?.configOptions);
    if (config) {
      this.lastSessionConfig = config;
      this.events$.next({
        type: 'acp/sessionConfig',
        payload: { sessionId, config },
      });
    }
  }

  public async sendPrompt(
    sessionId: string,
    prompt: string | ContentBlock[]
  ): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session) {
      throw new Error(`Unknown ACP session: ${sessionId}`);
    }
    try {
      await session.prompt(prompt);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.events$.next({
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
    this.connectionState$.complete();
    this.events$.complete();
  }

  private async pumpSessionUpdates(session: ActiveSession): Promise<void> {
    try {
      while (this.sessions.has(session.sessionId)) {
        const msg = await session.nextUpdate();
        if (msg.kind === 'stop') {
          this.events$.next({
            type: 'acp/turnFinished',
            payload: {
              sessionId: session.sessionId,
              stopReason: msg.stopReason,
            },
          });
          continue;
        }
        this.emitSessionUpdate(session.sessionId, msg.update);
      }
    } catch (err) {
      if (this.sessions.has(session.sessionId)) {
        const message = err instanceof Error ? err.message : String(err);
        this.onLog?.(`[pumpSessionUpdates] ${message}`);
      }
    }
  }

  private emitSessionUpdate(sessionId: string, update: SessionUpdate): void {
    switch (update.sessionUpdate) {
      case 'agent_message_chunk': {
        if (update.content.type === 'text') {
          this.events$.next({
            type: 'acp/agentMessageChunk',
            payload: { sessionId, text: update.content.text },
          });
        }
        break;
      }
      case 'agent_thought_chunk': {
        if (update.content.type === 'text') {
          this.events$.next({
            type: 'acp/agentThoughtChunk',
            payload: { sessionId, text: update.content.text },
          });
        }
        break;
      }
      case 'tool_call':
      case 'tool_call_update': {
        const payload = this.mapToolCall(sessionId, update);
        this.events$.next({
          type: 'acp/toolCall',
          payload,
        });
        break;
      }
      case 'config_option_update': {
        const config = this.extractConfigFromOptions(update.configOptions);
        if (config) {
          this.lastSessionConfig = config;
          this.events$.next({
            type: 'acp/sessionConfig',
            payload: { sessionId, config },
          });
        }
        break;
      }
      case 'usage_update': {
        const prev = this.sessionUsage.get(sessionId);
        const meta = (update._meta ?? {}) as Record<string, unknown>;
        const inputTokens =
          typeof meta.input_tokens === 'number'
            ? meta.input_tokens
            : (prev?.inputTokens ?? 0);
        const outputTokens =
          typeof meta.output_tokens === 'number'
            ? meta.output_tokens
            : (prev?.outputTokens ?? 0);
        const cacheReadTokens =
          typeof meta.cache_read_input_tokens === 'number'
            ? meta.cache_read_input_tokens
            : (prev?.cacheReadTokens ?? null);
        const usage: ContextUsageState = {
          usedTokens: update.used,
          contextWindow: update.size,
          inputTokens,
          outputTokens,
          cacheReadTokens,
          costUsd: update.cost?.amount,
        };
        this.sessionUsage.set(sessionId, usage);
        this.events$.next({
          type: 'acp/usageUpdate',
          payload: { sessionId, usage },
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

  private setState(state: AcpConnectionState, error?: string): void {
    if (this.connectionState$.getValue() === state && !error) {
      return;
    }
    this.connectionState$.next(state);
    this.events$.next({
      type: 'acp/connectionState',
      payload: { state, error },
    });
  }

  private cleanupProcess(): void {
    for (const session of this.sessions.values()) {
      session.dispose();
    }
    this.sessions.clear();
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
