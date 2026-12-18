import * as crypto from 'node:crypto';
import type {
  DaemonBroadcastEvent,
  DaemonClientMessage,
  DaemonRpcMethod,
  DaemonRpcRequestMap,
  DaemonRpcResponseMap,
  DaemonServerMessage,
  DaemonStateFile,
} from '@vscode-chat/shared/daemonProtocol';
import type { AgentId } from '@vscode-chat/shared/protocol';
import {
  ensureDaemonRunning,
  getRunningDaemon,
  requestDaemonShutdown,
} from '@vscode-chat/daemon/client';
import { WebSocket } from 'ws';

export interface DaemonEventPayload {
  workspaceKey: string;
  agentId: AgentId;
  event: DaemonBroadcastEvent;
}

export interface PanelSubscriptionState {
  clientPanelId: string;
  cwd: string;
  agentId: AgentId;
  sessionId: string | null;
  unreadCount?: number;
}

interface PendingRpc {
  resolve: (data: unknown) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

export interface DaemonClientOptions {
  cliEntryPath?: string;
  homeDir?: string;
  log?: (msg: string) => void;
  onEvent: (evt: DaemonEventPayload) => void;
  onConnectionChange?: (connected: boolean, error?: string) => void;
}

export class DaemonClient {
  private readonly cliEntryPath?: string;
  private readonly homeDir?: string;
  private readonly log: (msg: string) => void;
  private readonly onEvent: (evt: DaemonEventPayload) => void;
  private readonly onConnectionChange?: (connected: boolean, error?: string) => void;

  private ws: WebSocket | null = null;
  private state: DaemonStateFile | null = null;
  private connectPromise: Promise<void> | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private reconnectAttempt = 0;
  private disposed = false;

  private readonly pending = new Map<string, PendingRpc>();
  private readonly subscriptions = new Map<string, PanelSubscriptionState>();

  constructor(options: DaemonClientOptions) {
    this.cliEntryPath = options.cliEntryPath;
    this.homeDir = options.homeDir;
    this.log = options.log ?? (() => {});
    this.onEvent = options.onEvent;
    this.onConnectionChange = options.onConnectionChange;
  }

  public get isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  public get daemonState(): DaemonStateFile | null {
    return this.state;
  }

  public async connect(): Promise<void> {
    if (this.disposed) {
      throw new Error('DaemonClient is disposed');
    }
    if (this.isConnected) {
      return;
    }
    if (this.connectPromise) {
      return this.connectPromise;
    }

    this.connectPromise = this.doConnect().finally(() => {
      this.connectPromise = null;
    });
    return this.connectPromise;
  }

  private async doConnect(): Promise<void> {
    const state = await ensureDaemonRunning({
      cliEntryPath: this.cliEntryPath,
      homeDir: this.homeDir,
    });
    this.state = state;

    const clientHost = state.host === '0.0.0.0' ? '127.0.0.1' : state.host === '::' ? '::1' : state.host;
    const url = `ws://${clientHost}:${state.port}/ws?token=${encodeURIComponent(state.token)}`;
    const ws = new WebSocket(url);

    await new Promise<void>((resolve, reject) => {
      const onOpen = () => {
        ws.off('error', onError);
        resolve();
      };
      const onError = (err: Error) => {
        ws.off('open', onOpen);
        reject(err);
      };
      ws.once('open', onOpen);
      ws.once('error', onError);
    });

    if (this.disposed) {
      ws.close();
      return;
    }

    this.ws = ws;
    this.reconnectAttempt = 0;
    this.log(`Connected to daemon at ws://${state.host}:${state.port}/ws (pid=${state.pid})`);
    this.onConnectionChange?.(true);

    // Re-register all active panel subscriptions after (re)connect
    for (const sub of this.subscriptions.values()) {
      this.sendRaw({
        type: 'subscribe',
        clientPanelId: sub.clientPanelId,
        cwd: sub.cwd,
        agentId: sub.agentId,
        sessionId: sub.sessionId,
        unreadCount: sub.unreadCount ?? 0,
      });
    }

    ws.on('message', (raw) => {
      let msg: DaemonServerMessage;
      try {
        msg = JSON.parse(String(raw)) as DaemonServerMessage;
      } catch {
        return;
      }
      if (msg.type === 'res') {
        const entry = this.pending.get(msg.id);
        if (!entry) {
          return;
        }
        this.pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.ok) {
          entry.resolve(msg.data);
        } else {
          entry.reject(new Error(msg.error));
        }
        return;
      }
      if (msg.type === 'event') {
        this.onEvent({
          workspaceKey: msg.workspaceKey,
          agentId: msg.agentId,
          event: msg.event,
        });
      }
    });

    ws.on('close', () => {
      if (this.ws === ws) {
        this.ws = null;
      }
      this.rejectAllPending(new Error('Daemon connection closed'));
      this.onConnectionChange?.(false);
      if (!this.disposed) {
        this.scheduleReconnect();
      }
    });

    ws.on('error', (err) => {
      this.log(`Daemon WebSocket error: ${err.message}`);
    });
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer || this.disposed) {
      return;
    }
    const delayMs = Math.min(10_000, 500 * Math.pow(2, Math.min(this.reconnectAttempt, 4)));
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect().catch((err) => {
        const message = err instanceof Error ? err.message : String(err);
        this.log(`Reconnect failed: ${message}`);
        this.onConnectionChange?.(false, message);
        if (!this.disposed) {
          this.scheduleReconnect();
        }
      });
    }, delayMs);
  }

  private sendRaw(msg: DaemonClientMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  public subscribePanel(sub: PanelSubscriptionState): void {
    this.subscriptions.set(sub.clientPanelId, sub);
    if (this.isConnected) {
      this.sendRaw({
        type: 'subscribe',
        clientPanelId: sub.clientPanelId,
        cwd: sub.cwd,
        agentId: sub.agentId,
        sessionId: sub.sessionId,
        unreadCount: sub.unreadCount ?? 0,
      });
    } else if (!this.disposed) {
      void this.connect().catch(() => {});
    }
  }

  public unsubscribePanel(clientPanelId: string): void {
    this.subscriptions.delete(clientPanelId);
    if (this.isConnected) {
      this.sendRaw({
        type: 'unsubscribe',
        clientPanelId,
      });
    }
  }

  public async request<M extends DaemonRpcMethod>(
    method: M,
    params: DaemonRpcRequestMap[M],
    timeoutMs = 120_000
  ): Promise<DaemonRpcResponseMap[M]> {
    await this.connect();
    const id = crypto.randomUUID();
    return await new Promise<DaemonRpcResponseMap[M]>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Daemon RPC timeout: ${method}`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: resolve as (data: unknown) => void,
        reject,
        timer,
      });
      this.sendRaw({ type: 'req', id, method, params });
    });
  }

  private rejectAllPending(err: Error): void {
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(err);
      this.pending.delete(id);
    }
  }

  public async restart(): Promise<DaemonStateFile> {
    if (this.disposed) {
      throw new Error('DaemonClient is disposed');
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.reconnectAttempt = 0;
    const oldWs = this.ws;
    this.ws = null;
    if (oldWs) {
      try {
        oldWs.close();
      } catch {
        // ignore
      }
    }
    const running = await getRunningDaemon(this.homeDir);
    if (running) {
      const stopped = await requestDaemonShutdown(running.state, this.homeDir);
      if (!stopped) {
        throw new Error(`Failed to stop daemon (pid=${running.state.pid})`);
      }
    }
    await this.connect();
    if (!this.state) {
      throw new Error('Daemon restarted but state is unavailable');
    }
    return this.state;
  }

  public dispose(): void {
    this.disposed = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.rejectAllPending(new Error('DaemonClient disposed'));
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.subscriptions.clear();
  }
}
