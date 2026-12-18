import type { ContentBlock } from '@agentclientprotocol/sdk';
import type {
  AcpConnectionState,
  AgentId,
  ContextUsageState,
  ExtensionToWebviewMessage,
  PersistedTurn,
  SessionConfigState,
  SlashCommandItem,
} from '@vscode-chat/shared/protocol';

export type AgentEvent = Extract<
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

export interface AgentSessionSummary {
  sessionId: string;
  title: string;
  cwd?: string;
  updatedAt: number;
}

/**
 * Minimal typed pub/sub bus for backend events without external reactive dependencies.
 */
export class TypedEventBus<T> {
  private readonly listeners = new Set<(event: T) => void>();

  public subscribe(listener: (event: T) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public emit(event: T): void {
    for (const listener of [...this.listeners]) {
      listener(event);
    }
  }

  public clear(): void {
    this.listeners.clear();
  }
}

/**
 * Unified backend contract for native CLI agents (agy ACP, pi RPC, future codex/claude).
 */
export interface AgentBackend {
  readonly agentId: AgentId;
  readonly connectionState: AcpConnectionState;
  readonly connectionError: string | undefined;
  readonly sessionConfig: SessionConfigState | null;

  onEvent(listener: (event: AgentEvent) => void): () => void;

  getSessionConfig(sessionId: string | null): SessionConfigState | null;
  getSessionUsage(sessionId: string | null): ContextUsageState | null;
  getAvailableCommands(): SlashCommandItem[];
  hasLiveSession(sessionId: string): boolean;
  updateCommand?(command: string, args?: string[]): void;
  setDefaultConfig(defaults: { defaultModel?: string; defaultEffort?: string }): void;
  listSessions(cwd?: string): Promise<AgentSessionSummary[]>;
  loadSession(sessionId: string, cwd?: string): Promise<PersistedTurn[]>;
  createSession(cwd?: string): Promise<string>;
  setConfigOption(sessionId: string, configId: string, value: string): Promise<void>;
  sendPrompt(sessionId: string, prompt: string | ContentBlock[]): Promise<void>;
  cancelTurn(sessionId: string): Promise<void>;
  deleteSession?(sessionId: string): Promise<void>;
  dispose(): void;
}

import {
  Context as _BackendCtx,
  Effect as _BackendEffect,
  Layer as _BackendLayer,
  PubSub as _BackendPubSub,
  type Scope as _BackendScope,
  Stream as _BackendStream,
} from 'effect';

export interface ScopedAgentBackend {
  readonly backend: AgentBackend;
  readonly events: _BackendStream.Stream<AgentEvent>;
}

/**
 * Wraps an `AgentBackend` in an Effect `Scope` and bridges its listener
 * callback to a `PubSub` / `Stream`, guaranteeing deterministic disposal.
 */
export function acquireScopedAgentBackend(
  create: () => AgentBackend
): _BackendEffect.Effect<ScopedAgentBackend, never, _BackendScope.Scope> {
  return _BackendEffect.gen(function* () {
    const pubsub = yield* _BackendPubSub.unbounded<AgentEvent>();
    const backend = yield* _BackendEffect.acquireRelease(
      _BackendEffect.sync(create),
      (b) => _BackendEffect.sync(() => b.dispose())
    );
    const unsubscribe = backend.onEvent((event) => {
      _BackendPubSub.publishUnsafe(pubsub, event);
    });
    yield* _BackendEffect.addFinalizer(() =>
      _BackendEffect.sync(() => {
        unsubscribe();
      })
    );
    return {
      backend,
      events: _BackendStream.fromPubSub(pubsub),
    };
  });
}

export interface AgentBackendFactoryApi {
  readonly create: (
    agentId: AgentId,
    options: {
      readonly cwd: string;
      readonly command: string;
      readonly args?: string[];
    }
  ) => _BackendEffect.Effect<ScopedAgentBackend, never, _BackendScope.Scope>;
}

export class AgentBackendFactoryService extends _BackendCtx.Service<
  AgentBackendFactoryService,
  AgentBackendFactoryApi
>()('duneagent/AgentBackendFactoryService') {}

export function makeAgentBackendFactoryLayer(
  factory: AgentBackendFactoryApi['create']
): _BackendLayer.Layer<AgentBackendFactoryService> {
  return _BackendLayer.succeed(AgentBackendFactoryService, { create: factory });
}
