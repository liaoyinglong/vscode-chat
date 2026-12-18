import type { AgentId } from './types';

export interface WsEventEnvelope {
  type: 'event';
  workspaceKey: string;
  agentId: AgentId;
  event: {
    type: string;
    payload?: Record<string, unknown>;
  };
}

type EventListener = (msg: WsEventEnvelope) => void;
type StatusListener = (connected: boolean) => void;
type ReconnectListener = () => void;

interface PendingRequest {
  resolve: (data: unknown) => void;
  reject: (err: Error) => void;
  timer: number;
}

const DEFAULT_STALE_AFTER_MS = 15_000;
const BACKGROUND_FORCE_RECONNECT_MS = 10_000;
const RECONNECT_DELAYS_MS = [500, 1000, 2000, 4000, 5000] as const;

export class DashboardWsClient {
  private ws: WebSocket | null = null;
  private reqCounter = 0;
  private pending = new Map<string, PendingRequest>();
  private eventListeners = new Set<EventListener>();
  private statusListeners = new Set<StatusListener>();
  private reconnectListeners = new Set<ReconnectListener>();
  private reconnectTimer: number | null = null;
  private reconnectAttempt = 0;
  private hasOpenedOnce = false;
  private closedManually = false;
  private connected = false;
  private lastMessageAt = 0;
  private lastHiddenAt: number | null = null;
  private lifecycleBound = false;
  private lastSubscription: {
    clientPanelId: string;
    cwd: string;
    agentId: AgentId;
    sessionId: string | null;
  } | null = null;
  private readonly panelId = `spa-${Math.random().toString(36).slice(2, 10)}`;

  public get clientPanelId(): string {
    return this.panelId;
  }

  public isConnected(): boolean {
    return this.connected;
  }

  public onEvent(listener: EventListener): () => void {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  public onStatus(listener: StatusListener): () => void {
    this.statusListeners.add(listener);
    listener(this.connected);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  public onReconnect(listener: ReconnectListener): () => void {
    this.reconnectListeners.add(listener);
    return () => {
      this.reconnectListeners.delete(listener);
    };
  }

  private setConnected(next: boolean): void {
    if (this.connected === next) {
      return;
    }
    this.connected = next;
    for (const listener of this.statusListeners) {
      listener(next);
    }
  }

  private readonly handleVisibilityChange = (): void => {
    if (typeof document === 'undefined') {
      return;
    }
    if (document.visibilityState === 'hidden') {
      this.lastHiddenAt = Date.now();
      return;
    }
    if (this.closedManually) {
      return;
    }
    const hiddenMs = this.lastHiddenAt === null ? 0 : Date.now() - this.lastHiddenAt;
    this.lastHiddenAt = null;
    if (hiddenMs >= BACKGROUND_FORCE_RECONNECT_MS) {
      this.forceReconnect();
    } else {
      this.ensureConnected();
    }
  };

  private readonly handlePageShow = (event: PageTransitionEvent): void => {
    if (this.closedManually) {
      return;
    }
    if (event.persisted) {
      this.forceReconnect();
    } else {
      this.ensureConnected();
    }
  };

  private readonly handleOnline = (): void => {
    if (this.closedManually) {
      return;
    }
    this.forceReconnect();
  };

  private bindLifecycleListeners(): void {
    if (this.lifecycleBound) {
      return;
    }
    this.lifecycleBound = true;
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
    }
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('pageshow', this.handlePageShow);
      window.addEventListener('online', this.handleOnline);
    }
  }

  private unbindLifecycleListeners(): void {
    if (!this.lifecycleBound) {
      return;
    }
    this.lifecycleBound = false;
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    }
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('pageshow', this.handlePageShow);
      window.removeEventListener('online', this.handleOnline);
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private rejectAllPending(reason: string): void {
    for (const [id, entry] of this.pending.entries()) {
      window.clearTimeout(entry.timer);
      entry.reject(new Error(reason));
      this.pending.delete(id);
    }
  }

  public connect(): void {
    this.closedManually = false;
    this.bindLifecycleListeners();
    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }
    this.clearReconnectTimer();
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${protocol}//${window.location.host}/ws`;
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.addEventListener('open', () => {
      if (this.ws !== ws) {
        return;
      }
      const isReconnect = this.hasOpenedOnce;
      this.hasOpenedOnce = true;
      this.reconnectAttempt = 0;
      this.lastMessageAt = Date.now();
      this.setConnected(true);
      if (this.lastSubscription) {
        this.sendRaw({
          type: 'subscribe',
          ...this.lastSubscription,
          unreadCount: 0,
        });
      }
      if (isReconnect) {
        for (const listener of this.reconnectListeners) {
          listener();
        }
      }
    });

    ws.addEventListener('message', (event) => {
      if (this.ws !== ws) {
        return;
      }
      this.lastMessageAt = Date.now();
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(event.data)) as Record<string, unknown>;
      } catch {
        return;
      }
      if (msg.type === 'res' && typeof msg.id === 'string') {
        const entry = this.pending.get(msg.id);
        if (!entry) {
          return;
        }
        this.pending.delete(msg.id);
        window.clearTimeout(entry.timer);
        if (msg.ok) {
          entry.resolve(msg.data);
        } else {
          entry.reject(new Error(typeof msg.error === 'string' ? msg.error : 'RPC failed'));
        }
        return;
      }
      if (msg.type === 'event') {
        const envelope = msg as unknown as WsEventEnvelope;
        for (const listener of this.eventListeners) {
          listener(envelope);
        }
      }
    });

    ws.addEventListener('close', () => {
      if (this.ws !== ws) {
        return;
      }
      this.ws = null;
      this.setConnected(false);
      this.rejectAllPending('WebSocket disconnected');
      if (!this.closedManually) {
        this.scheduleReconnect();
      }
    });

    ws.addEventListener('error', () => {
      // handled by close event
    });
  }

  /**
   * Immediately closes any existing/zombie WebSocket, rejects hanging RPCs so
   * callers can retry right away, and opens a fresh connection.
   */
  public forceReconnect(): void {
    this.closedManually = false;
    this.clearReconnectTimer();
    const prev = this.ws;
    this.ws = null;
    this.setConnected(false);
    this.rejectAllPending('WebSocket reconnecting');
    if (prev) {
      try {
        prev.close();
      } catch {
        // ignore close errors on zombie sockets
      }
    }
    this.reconnectAttempt = 0;
    this.connect();
  }

  /**
   * Ensures there is a live WebSocket connection. If the socket is still marked
   * OPEN but has not received any frame for `staleAfterMs` (common after mobile
   * OS suspension), forces a fresh reconnect.
   */
  public ensureConnected(options?: { staleAfterMs?: number }): void {
    if (this.closedManually) {
      return;
    }
    const staleAfterMs = options?.staleAfterMs ?? DEFAULT_STALE_AFTER_MS;
    if (!this.ws || (this.ws.readyState !== WebSocket.OPEN && this.ws.readyState !== WebSocket.CONNECTING)) {
      this.clearReconnectTimer();
      this.connect();
      return;
    }
    if (
      this.ws.readyState === WebSocket.OPEN &&
      this.lastMessageAt > 0 &&
      Date.now() - this.lastMessageAt >= staleAfterMs
    ) {
      this.forceReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null) {
      return;
    }
    const delay =
      RECONNECT_DELAYS_MS[Math.min(this.reconnectAttempt, RECONNECT_DELAYS_MS.length - 1)]!;
    this.reconnectAttempt += 1;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.closedManually) {
        this.connect();
      }
    }, delay);
  }

  public disconnect(): void {
    this.closedManually = true;
    this.unbindLifecycleListeners();
    this.clearReconnectTimer();
    const prev = this.ws;
    this.ws = null;
    if (prev) {
      prev.close();
    }
    this.setConnected(false);
    this.rejectAllPending('WebSocket disconnected');
  }

  private sendRaw(payload: Record<string, unknown>): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  public subscribe(cwd: string, agentId: AgentId, sessionId: string | null): void {
    this.lastSubscription = {
      clientPanelId: this.panelId,
      cwd,
      agentId,
      sessionId,
    };
    this.sendRaw({
      type: 'subscribe',
      ...this.lastSubscription,
      unreadCount: 0,
    });
  }

  public unsubscribe(): void {
    this.lastSubscription = null;
    this.sendRaw({
      type: 'unsubscribe',
      clientPanelId: this.panelId,
    });
  }

  public async request<T = unknown>(
    method: string,
    params: Record<string, unknown>,
    timeoutMs = 30_000
  ): Promise<T> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.connect();
      await new Promise<void>((resolve, reject) => {
        const start = Date.now();
        const check = () => {
          if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            resolve();
            return;
          }
          if (Date.now() - start > 5000) {
            reject(new Error('WebSocket connection timed out'));
            return;
          }
          window.setTimeout(check, 50);
        };
        check();
      });
    }
    const id = `req-${++this.reqCounter}-${Date.now()}`;
    return new Promise<T>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`RPC timeout: ${method}`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (data) => resolve(data as T),
        reject,
        timer,
      });
      this.sendRaw({
        type: 'req',
        id,
        method,
        params,
      });
    });
  }
}

export const wsClient = new DashboardWsClient();
