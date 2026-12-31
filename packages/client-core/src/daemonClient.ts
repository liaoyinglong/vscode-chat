import type {
  BotCommand,
  BotCommandResult,
  DaemonRpcMethod,
  DaemonRpcRequestMap,
  DaemonRpcResponseMap,
  PersonalAgentStatePayload,
  PersonalMemoryCategory,
} from '@vscode-chat/shared/daemonProtocol';
import type { AgentId } from '@vscode-chat/shared/protocol';
import type { DaemonSocket, DaemonSocketFactory } from './socket.js';
import type {
  DaemonHealth,
  DaemonWsEventEnvelope,
  DashboardPayload,
  UsageRange,
} from './types.js';

interface PendingRequest {
  resolve: (data: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export interface DaemonRpcClientOptions {
  baseUrl: string;
  bearerToken?: string;
  socketFactory: DaemonSocketFactory;
  fetchImpl?: typeof fetch;
  reconnectDelaysMs?: readonly number[];
  autoReconnect?: boolean;
}

const DEFAULT_RECONNECT_DELAYS_MS = [500, 1000, 2000, 4000, 5000] as const;

export function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '');
}

export function toDaemonWsUrl(baseUrl: string): string {
  const normalized = normalizeBaseUrl(baseUrl);
  if (normalized.startsWith('https://')) {
    return `wss://${normalized.slice('https://'.length)}/ws`;
  }
  if (normalized.startsWith('http://')) {
    return `ws://${normalized.slice('http://'.length)}/ws`;
  }
  return `${normalized}/ws`;
}

export async function checkDaemonHealth(
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
  bearerToken?: string
): Promise<DaemonHealth> {
  const url = `${normalizeBaseUrl(baseUrl)}/health`;
  const headers: Record<string, string> = {};
  if (bearerToken) {
    headers['Authorization'] = `Bearer ${bearerToken}`;
  }
  const response = await fetchImpl(url, { headers });
  if (!response.ok) {
    throw new Error(`Health check failed: HTTP ${response.status}`);
  }
  return (await response.json()) as DaemonHealth;
}

export class DaemonRpcClient {
  private baseUrl: string;
  private bearerToken?: string;
  private readonly socketFactory: DaemonSocketFactory;
  private readonly fetchImpl: typeof fetch;
  private readonly reconnectDelaysMs: readonly number[];
  private readonly autoReconnect: boolean;

  private socket: DaemonSocket | null = null;
  private connecting: Promise<void> | null = null;
  private reqCounter = 0;
  private pending = new Map<string, PendingRequest>();
  private eventListeners = new Set<(event: DaemonWsEventEnvelope) => void>();
  private statusListeners = new Set<(connected: boolean, error?: string) => void>();
  private reconnectListeners = new Set<() => void>();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;
  private hasOpenedOnce = false;
  private connected = false;
  private closedManually = false;
  private readonly panelId = `nsh-${Math.random().toString(36).slice(2, 10)}`;
  private lastSubscription: {
    clientPanelId: string;
    cwd: string;
    agentId: AgentId;
    sessionId: string | null;
  } | null = null;

  public constructor(options: DaemonRpcClientOptions) {
    this.baseUrl = normalizeBaseUrl(options.baseUrl);
    this.bearerToken = options.bearerToken;
    this.socketFactory = options.socketFactory;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.reconnectDelaysMs = options.reconnectDelaysMs ?? DEFAULT_RECONNECT_DELAYS_MS;
    this.autoReconnect = options.autoReconnect ?? true;
  }

  public getBaseUrl(): string {
    return this.baseUrl;
  }

  public setConnection(baseUrl: string, bearerToken?: string): void {
    this.baseUrl = normalizeBaseUrl(baseUrl);
    this.bearerToken = bearerToken;
  }

  public isConnected(): boolean {
    return this.connected;
  }

  public onStatus(listener: (connected: boolean, error?: string) => void): () => void {
    this.statusListeners.add(listener);
    listener(this.connected);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  public onEvent(listener: (event: DaemonWsEventEnvelope) => void): () => void {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  public onReconnect(listener: () => void): () => void {
    this.reconnectListeners.add(listener);
    return () => {
      this.reconnectListeners.delete(listener);
    };
  }

  public checkHealth(): Promise<DaemonHealth> {
    return checkDaemonHealth(this.baseUrl, this.fetchImpl, this.bearerToken);
  }

  private emitStatus(connected: boolean, error?: string): void {
    this.connected = connected;
    for (const listener of this.statusListeners) {
      listener(connected, error);
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private rejectAllPending(reason: string): void {
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
      this.pending.delete(id);
    }
  }

  private scheduleReconnect(): void {
    if (!this.autoReconnect || this.closedManually || this.reconnectTimer !== null) {
      return;
    }
    const delay =
      this.reconnectDelaysMs[
        Math.min(this.reconnectAttempt, this.reconnectDelaysMs.length - 1)
      ] ?? 2000;
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.closedManually) {
        void this.connect().catch(() => {
          this.scheduleReconnect();
        });
      }
    }, delay);
  }

  public async connect(): Promise<void> {
    if (this.socket && this.connected) {
      return;
    }
    if (this.connecting) {
      return this.connecting;
    }

    this.closedManually = false;
    this.clearReconnectTimer();

    const wsUrl = toDaemonWsUrl(this.baseUrl);
    const headers = this.bearerToken
      ? { Authorization: `Bearer ${this.bearerToken}` }
      : undefined;

    this.connecting = (async () => {
      try {
        const sock = await this.socketFactory(wsUrl, headers ? { headers } : undefined);
        this.socket = sock;
        const isReconnect = this.hasOpenedOnce;
        this.hasOpenedOnce = true;
        this.reconnectAttempt = 0;

        sock.onMessage((raw) => {
          if (this.socket !== sock) {
            return;
          }
          this.handleMessage(raw);
        });

        sock.onError((err) => {
          if (this.socket !== sock) {
            return;
          }
          this.emitStatus(false, err.message);
        });

        sock.onClose(() => {
          if (this.socket !== sock) {
            return;
          }
          this.socket = null;
          this.emitStatus(false);
          this.rejectAllPending('WebSocket disconnected');
          if (!this.closedManually) {
            this.scheduleReconnect();
          }
        });

        this.emitStatus(true);
        if (this.lastSubscription) {
          void Promise.resolve(
            sock.send(
              JSON.stringify({
                type: 'subscribe',
                ...this.lastSubscription,
                unreadCount: 0,
              })
            )
          ).catch(() => {});
        }
        if (isReconnect) {
          for (const listener of this.reconnectListeners) {
            listener();
          }
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.emitStatus(false, message);
        throw err;
      } finally {
        this.connecting = null;
      }
    })();

    return this.connecting;
  }

  public async forceReconnect(): Promise<void> {
    this.clearReconnectTimer();
    const prev = this.socket;
    this.socket = null;
    this.emitStatus(false);
    this.rejectAllPending('WebSocket reconnecting');
    if (prev) {
      try {
        await prev.close(1000, 'reconnect');
      } catch {
        // ignore close errors on stale sockets
      }
    }
    this.reconnectAttempt = 0;
    await this.connect();
  }

  public async disconnect(): Promise<void> {
    this.closedManually = true;
    this.clearReconnectTimer();
    const prev = this.socket;
    this.socket = null;
    this.emitStatus(false);
    this.rejectAllPending('WebSocket disconnected');
    if (prev) {
      try {
        await prev.close(1000, 'client close');
      } catch {
        // ignore close errors
      }
    }
  }

  private handleMessage(raw: string): void {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }

    if (msg.type === 'res' && typeof msg.id === 'string') {
      const entry = this.pending.get(msg.id);
      if (!entry) {
        return;
      }
      this.pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.ok) {
        entry.resolve(msg.data);
      } else {
        entry.reject(new Error(typeof msg.error === 'string' ? msg.error : 'RPC failed'));
      }
      return;
    }

    if (msg.type === 'event') {
      const envelope = msg as unknown as DaemonWsEventEnvelope;
      for (const listener of this.eventListeners) {
        listener(envelope);
      }
    }
  }

  public subscribe(cwd: string, agentId: AgentId, sessionId: string | null): void {
    this.lastSubscription = {
      clientPanelId: this.panelId,
      cwd,
      agentId,
      sessionId,
    };
    if (this.socket && this.connected) {
      void Promise.resolve(
        this.socket.send(
          JSON.stringify({
            type: 'subscribe',
            ...this.lastSubscription,
            unreadCount: 0,
          })
        )
      ).catch(() => {});
    }
  }

  public unsubscribe(): void {
    this.lastSubscription = null;
    if (this.socket && this.connected) {
      void Promise.resolve(
        this.socket.send(
          JSON.stringify({
            type: 'unsubscribe',
            clientPanelId: this.panelId,
          })
        )
      ).catch(() => {});
    }
  }

  public async rpc<M extends DaemonRpcMethod>(
    method: M,
    params: DaemonRpcRequestMap[M],
    timeoutMs = 30_000
  ): Promise<DaemonRpcResponseMap[M]> {
    await this.connect();
    const sock = this.socket;
    if (!sock) {
      throw new Error('WebSocket not connected');
    }

    const id = `cc-${++this.reqCounter}-${Date.now()}`;
    return new Promise<DaemonRpcResponseMap[M]>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`RPC timeout: ${method}`));
      }, timeoutMs);

      this.pending.set(id, {
        resolve: (data) => resolve(data as DaemonRpcResponseMap[M]),
        reject,
        timer,
      });

      Promise.resolve(sock.send(JSON.stringify({ type: 'req', id, method, params }))).catch(
        (err) => {
          this.pending.delete(id);
          clearTimeout(timer);
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      );
    });
  }

  public async getDashboard(range: UsageRange = 'day'): Promise<DashboardPayload> {
    return (await this.rpc('dashboard/get', { range })) as DashboardPayload;
  }

  public refreshQuotas(): Promise<DaemonRpcResponseMap['quotas/refresh']> {
    return this.rpc('quotas/refresh', {} as never);
  }

  public focusSession(
    workspaceKey: string,
    agentId: AgentId,
    sessionId: string
  ): Promise<DaemonRpcResponseMap['dashboard/focus']> {
    return this.rpc('dashboard/focus', { workspaceKey, agentId, sessionId });
  }

  public toggleKeepalivePause(
    paused?: boolean
  ): Promise<DaemonRpcResponseMap['keepalive/togglePause']> {
    return this.rpc('keepalive/togglePause', paused === undefined ? {} : { paused });
  }

  public personalManage<M extends DaemonRpcMethod>(
    method: M,
    params: DaemonRpcRequestMap[M]
  ): Promise<DaemonRpcResponseMap[M]> {
    if (!method.startsWith('personalAgent/')) throw new Error('Not a personal agent method');
    return this.rpc(method, params);
  }
  public personalBot(command: BotCommand): Promise<BotCommandResult> {
    return this.rpc('personalAgent/bot', command);
  }

  public getPersonalAgent(personalAgentId?: string): Promise<PersonalAgentStatePayload> {
    return this.rpc('personalAgent/get', personalAgentId ? { personalAgentId } : {});
  }

  public sendPersonalMessage(
    prompt: string | unknown[],
    personalAgentId?: string,
    displayPrompt?: string
  ): Promise<DaemonRpcResponseMap['personalAgent/send']> {
    return this.rpc('personalAgent/send', {
      prompt,
      displayPrompt: displayPrompt ?? (typeof prompt === 'string' ? prompt : ''),
      ...(personalAgentId ? { personalAgentId } : {}),
    }, 30 * 60_000); // ACP prompt resolves after the streamed turn, not when accepted.
  }

  public setPersonalConfigOption(configId: string, value: string, personalAgentId?: string) {
    return this.rpc('personalAgent/configSetOption', {
      configId, value, ...(personalAgentId ? { personalAgentId } : {}),
    });
  }

  public cancelPersonalAgent(
    personalAgentId?: string
  ): Promise<DaemonRpcResponseMap['personalAgent/cancel']> {
    return this.rpc('personalAgent/cancel', personalAgentId ? { personalAgentId } : {});
  }

  public newPersonalChat(
    personalAgentId?: string
  ): Promise<DaemonRpcResponseMap['personalAgent/newChat']> {
    return this.rpc('personalAgent/newChat', personalAgentId ? { personalAgentId } : {});
  }

  public switchPersonalChat(
    sessionId: string,
    personalAgentId?: string
  ): Promise<DaemonRpcResponseMap['personalAgent/switchChat']> {
    return this.rpc('personalAgent/switchChat', {
      sessionId,
      ...(personalAgentId ? { personalAgentId } : {}),
    });
  }

  public updatePersonalProfile(
    patch: DaemonRpcRequestMap['personalAgent/updateProfile']
  ): Promise<DaemonRpcResponseMap['personalAgent/updateProfile']> {
    return this.rpc('personalAgent/updateProfile', patch);
  }

  public decideApproval(
    params: DaemonRpcRequestMap['personalAgent/approvals/decide']
  ): Promise<DaemonRpcResponseMap['personalAgent/approvals/decide']> {
    return this.rpc('personalAgent/approvals/decide', params);
  }

  public createMemory(
    content: string,
    category?: PersonalMemoryCategory,
    pinned?: boolean
  ): Promise<DaemonRpcResponseMap['personalAgent/memories/create']> {
    return this.rpc('personalAgent/memories/create', { content, category, pinned });
  }

  public deleteMemory(id: string): Promise<DaemonRpcResponseMap['personalAgent/memories/delete']> {
    return this.rpc('personalAgent/memories/delete', { id });
  }

  public listWorkspaces(): Promise<DaemonRpcResponseMap['workspaces/list']> {
    return this.rpc('workspaces/list', {});
  }

  public addWorkspace(cwd: string): Promise<DaemonRpcResponseMap['workspaces/add']> {
    return this.rpc('workspaces/add', { cwd });
  }

  public initWorkspace(
    cwd: string,
    agentId?: AgentId
  ): Promise<DaemonRpcResponseMap['workspace/init']> {
    return this.rpc('workspace/init', { cwd, ...(agentId ? { agentId } : {}) });
  }

  public createSession(
    cwd: string,
    agentId: AgentId
  ): Promise<DaemonRpcResponseMap['sessions/create']> {
    return this.rpc('sessions/create', { cwd, agentId });
  }

  public loadSession(
    cwd: string,
    agentId: AgentId,
    sessionId: string
  ): Promise<DaemonRpcResponseMap['sessions/load']> {
    return this.rpc('sessions/load', { cwd, agentId, sessionId });
  }

  public getSlashCommands(
    cwd: string,
    agentId: AgentId
  ): Promise<DaemonRpcResponseMap['slashCommands/get']> {
    return this.rpc('slashCommands/get', { cwd, agentId });
  }

  public sendWorkspacePrompt(
    cwd: string,
    agentId: AgentId,
    sessionId: string,
    prompt: string | unknown[],
    displayPrompt?: string,
    skillRefs?: DaemonRpcRequestMap['prompt/send']['skillRefs']
  ): Promise<DaemonRpcResponseMap['prompt/send']> {
    return this.rpc(
      'prompt/send',
      {
        cwd,
        agentId,
        sessionId,
        prompt,
        displayPrompt: displayPrompt ?? (typeof prompt === 'string' ? prompt : ''),
        ...(skillRefs && skillRefs.length > 0 ? { skillRefs } : {}),
      },
      30 * 60_000
    );
  }

  public cancelWorkspacePrompt(
    cwd: string,
    agentId: AgentId,
    sessionId: string
  ): Promise<DaemonRpcResponseMap['prompt/cancel']> {
    return this.rpc('prompt/cancel', { cwd, agentId, sessionId });
  }

  public setWorkspaceConfigOption(
    cwd: string,
    agentId: AgentId,
    configId: string,
    value: string,
    sessionId: string
  ): Promise<DaemonRpcResponseMap['config/setOption']> {
    return this.rpc('config/setOption', {
      cwd,
      agentId,
      sessionId,
      configId,
      value,
    });
  }

  public setSessionKeepalive(
    workspaceKey: string,
    agentId: AgentId,
    sessionId: string,
    enabled: boolean
  ): Promise<DaemonRpcResponseMap['keepalive/session']> {
    return this.rpc('keepalive/session', {
      workspaceKey,
      agentId,
      sessionId,
      enabled,
    });
  }
}
