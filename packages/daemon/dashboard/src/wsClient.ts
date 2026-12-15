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

interface PendingRequest {
  resolve: (data: unknown) => void;
  reject: (err: Error) => void;
  timer: number;
}

export class DashboardWsClient {
  private ws: WebSocket | null = null;
  private reqCounter = 0;
  private pending = new Map<string, PendingRequest>();
  private eventListeners = new Set<EventListener>();
  private statusListeners = new Set<StatusListener>();
  private reconnectTimer: number | null = null;
  private closedManually = false;
  private connected = false;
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

  private setConnected(next: boolean): void {
    if (this.connected === next) {
      return;
    }
    this.connected = next;
    for (const listener of this.statusListeners) {
      listener(next);
    }
  }

  public connect(): void {
    this.closedManually = false;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${protocol}//${window.location.host}/ws`;
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.addEventListener('open', () => {
      this.setConnected(true);
      if (this.lastSubscription) {
        this.sendRaw({
          type: 'subscribe',
          ...this.lastSubscription,
          unreadCount: 0,
        });
      }
    });

    ws.addEventListener('message', (event) => {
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
      this.ws = null;
      this.setConnected(false);
      for (const [id, entry] of this.pending.entries()) {
        window.clearTimeout(entry.timer);
        entry.reject(new Error('WebSocket disconnected'));
        this.pending.delete(id);
      }
      if (!this.closedManually) {
        this.scheduleReconnect();
      }
    });

    ws.addEventListener('error', () => {
      // handled by close event
    });
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null) {
      return;
    }
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.closedManually) {
        this.connect();
      }
    }, 2000);
  }

  public disconnect(): void {
    this.closedManually = true;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.setConnected(false);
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
