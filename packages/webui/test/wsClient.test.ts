import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DashboardWsClient, type WsEventEnvelope } from '../src/wsClient';

class FakeWebSocket {
  public static readonly CONNECTING = 0;
  public static readonly OPEN = 1;
  public static readonly CLOSING = 2;
  public static readonly CLOSED = 3;

  public static instances: FakeWebSocket[] = [];

  public readonly url: string;
  public readyState = FakeWebSocket.CONNECTING;
  public sent: string[] = [];
  private listeners = new Map<string, Set<(event?: unknown) => void>>();

  public constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  public addEventListener(type: string, listener: (event?: unknown) => void): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  public send(data: string): void {
    this.sent.push(data);
  }

  public close(): void {
    this.readyState = FakeWebSocket.CLOSED;
    this.emit('close');
  }

  public open(): void {
    this.readyState = FakeWebSocket.OPEN;
    this.emit('open');
  }

  public receive(data: string): void {
    this.emit('message', { data });
  }

  public emit(type: string, event?: unknown): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event);
    }
  }
}

describe('DashboardWsClient', () => {
  const originalWindow = globalThis.window;
  const originalWebSocket = globalThis.WebSocket;

  beforeEach(() => {
    vi.useFakeTimers();
    FakeWebSocket.instances = [];
    vi.stubGlobal('WebSocket', FakeWebSocket);
    vi.stubGlobal('window', {
      location: { protocol: 'http:', host: '127.0.0.1:4310' },
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    if (originalWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      vi.stubGlobal('window', originalWindow);
    }
    if (originalWebSocket === undefined) {
      delete (globalThis as Record<string, unknown>).WebSocket;
    } else {
      vi.stubGlobal('WebSocket', originalWebSocket);
    }
  });

  it('connects, sends RPC requests, resolves ok responses, and rejects error responses', async () => {
    const client = new DashboardWsClient();
    const statuses: boolean[] = [];
    client.onStatus((connected) => statuses.push(connected));

    client.connect();
    const ws = FakeWebSocket.instances[0]!;
    expect(ws.url).toBe('ws://127.0.0.1:4310/ws');
    ws.open();
    expect(client.isConnected()).toBe(true);
    expect(statuses).toEqual([false, true]);

    const okPromise = client.request<{ value: number }>('dashboard/get', { range: 'day' });
    const req1 = JSON.parse(ws.sent.at(-1)!) as { type: string; id: string; method: string };
    expect(req1.type).toBe('req');
    expect(req1.method).toBe('dashboard/get');
    ws.receive(JSON.stringify({ type: 'res', id: req1.id, ok: true, data: { value: 42 } }));
    await expect(okPromise).resolves.toEqual({ value: 42 });

    const errPromise = client.request('pairing/get', {});
    const req2 = JSON.parse(ws.sent.at(-1)!) as { id: string };
    ws.receive(
      JSON.stringify({ type: 'res', id: req2.id, ok: false, error: 'localhost only' })
    );
    await expect(errPromise).rejects.toThrow('localhost only');

    client.disconnect();
  });

  it('rejects pending requests on disconnect and re-subscribes on reconnect', async () => {
    const client = new DashboardWsClient();
    client.connect();
    const ws1 = FakeWebSocket.instances[0]!;
    ws1.open();

    client.subscribe('/repo', 'agy', 'sess-1');
    const pending = client.request('workspaces/list', {});

    ws1.close();
    await expect(pending).rejects.toThrow('WebSocket disconnected');
    expect(client.isConnected()).toBe(false);

    vi.advanceTimersByTime(500);
    expect(FakeWebSocket.instances).toHaveLength(2);
    const ws2 = FakeWebSocket.instances[1]!;
    ws2.open();

    const resub = JSON.parse(ws2.sent[0]!) as {
      type: string;
      cwd: string;
      agentId: string;
      sessionId: string | null;
    };
    expect(resub.type).toBe('subscribe');
    expect(resub.cwd).toBe('/repo');
    expect(resub.agentId).toBe('agy');
    expect(resub.sessionId).toBe('sess-1');

    client.disconnect();
  });

  it('forces reconnect after long background suspension, fires onReconnect, and detects stale sockets', async () => {
    const docListeners = new Map<string, Set<() => void>>();
    const winListeners = new Map<string, Set<(ev?: unknown) => void>>();
    let visibilityState: 'visible' | 'hidden' = 'visible';

    vi.stubGlobal('document', {
      get visibilityState() {
        return visibilityState;
      },
      addEventListener(type: string, fn: () => void) {
        const set = docListeners.get(type) ?? new Set();
        set.add(fn);
        docListeners.set(type, set);
      },
      removeEventListener(type: string, fn: () => void) {
        docListeners.get(type)?.delete(fn);
      },
    });
    vi.stubGlobal('window', {
      location: { protocol: 'http:', host: '127.0.0.1:4310' },
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      addEventListener(type: string, fn: (ev?: unknown) => void) {
        const set = winListeners.get(type) ?? new Set();
        set.add(fn);
        winListeners.set(type, set);
      },
      removeEventListener(type: string, fn: (ev?: unknown) => void) {
        winListeners.get(type)?.delete(fn);
      },
    });

    const client = new DashboardWsClient();
    const reconnects: number[] = [];
    client.onReconnect(() => reconnects.push(Date.now()));

    client.connect();
    const ws1 = FakeWebSocket.instances[0]!;
    ws1.open();
    expect(reconnects).toHaveLength(0);

    // Simulate a pending request hanging while phone goes to background for 15s (< 30s RPC timeout)
    const hanging = client.request('dashboard/get', { range: 'day' });
    visibilityState = 'hidden';
    docListeners.get('visibilitychange')?.forEach((fn) => fn());

    vi.advanceTimersByTime(15_000);
    visibilityState = 'visible';
    docListeners.get('visibilitychange')?.forEach((fn) => fn());

    await expect(hanging).rejects.toThrow('WebSocket reconnecting');
    expect(FakeWebSocket.instances).toHaveLength(2);
    const ws2 = FakeWebSocket.instances[1]!;
    ws2.open();
    expect(reconnects).toHaveLength(1);

    // Stale OPEN socket triggers forceReconnect via ensureConnected
    vi.advanceTimersByTime(20_000);
    client.ensureConnected({ staleAfterMs: 15_000 });
    expect(FakeWebSocket.instances).toHaveLength(3);
    const ws3 = FakeWebSocket.instances[2]!;
    ws3.open();
    expect(reconnects).toHaveLength(2);

    // bfcache pageshow forces reconnect
    winListeners.get('pageshow')?.forEach((fn) => fn({ persisted: true }));
    expect(FakeWebSocket.instances).toHaveLength(4);
    const ws4 = FakeWebSocket.instances[3]!;
    ws4.open();
    expect(reconnects).toHaveLength(3);

    // online event forces reconnect
    winListeners.get('online')?.forEach((fn) => fn());
    expect(FakeWebSocket.instances).toHaveLength(5);

    client.disconnect();
    vi.unstubAllGlobals();
  });

  it('rejects on RPC timeout, dispatches events, and ignores invalid JSON', async () => {
    const client = new DashboardWsClient();
    const events: WsEventEnvelope[] = [];
    client.onEvent((env) => events.push(env));

    client.connect();
    const ws = FakeWebSocket.instances[0]!;
    ws.open();

    ws.receive('{not-json');
    const envelope: WsEventEnvelope = {
      type: 'event',
      workspaceKey: '*',
      agentId: 'agy',
      event: { type: 'keepalive/status', payload: { enabled: true } },
    };
    ws.receive(JSON.stringify(envelope));
    expect(events).toEqual([envelope]);

    const timedOut = client.request('quotas/refresh', {}, 100);
    vi.advanceTimersByTime(100);
    await expect(timedOut).rejects.toThrow('RPC timeout: quotas/refresh');

    client.disconnect();
  });
});
