import { describe, expect, it, vi } from 'vitest';
import {
  createNshSocketFactory,
  DaemonRpcClient,
  toDaemonWsUrl,
  type DaemonSocket,
  type NshWebSocketLike,
} from '../src/index.js';

function createFakeSocketPair() {
  let onMessage: ((data: string) => void) | null = null;
  let onClose: ((reason?: string) => void) | null = null;
  let onError: ((err: Error) => void) | null = null;
  const sent: string[] = [];

  const socket: DaemonSocket = {
    send(data) {
      sent.push(data);
    },
    close(reason) {
      onClose?.(typeof reason === 'string' ? reason : undefined);
    },
    onMessage(listener) {
      onMessage = listener;
    },
    onClose(listener) {
      onClose = listener;
    },
    onError(listener) {
      onError = listener;
    },
  };

  return {
    socket,
    sent,
    emitMessage: (payload: unknown) => onMessage?.(JSON.stringify(payload)),
    emitClose: (reason?: string) => onClose?.(reason),
    emitError: (err: Error) => onError?.(err),
  };
}

describe('DaemonRpcClient', () => {
  it('converts http/https base URLs into ws/wss URLs', () => {
    expect(toDaemonWsUrl('http://127.0.0.1:53827/')).toBe('ws://127.0.0.1:53827/ws');
    expect(toDaemonWsUrl('https://daemon.example.com')).toBe('wss://daemon.example.com/ws');
  });

  it('sends RPC requests, resolves matching responses, and forwards broadcast events', async () => {
    const pair = createFakeSocketPair();
    const events: string[] = [];
    const client = new DaemonRpcClient({
      baseUrl: 'http://127.0.0.1:53827',
      autoReconnect: false,
      socketFactory: async () => pair.socket,
    });

    client.onEvent((env) => {
      events.push(env.event.type);
    });

    await client.connect();
    const pending = client.rpc('dashboard/get', { range: 'day' });
    await Promise.resolve();

    expect(pair.sent).toHaveLength(1);
    const req = JSON.parse(pair.sent[0]!) as { id: string; method: string };
    expect(req.method).toBe('dashboard/get');

    pair.emitMessage({
      type: 'event',
      workspaceKey: 'personal',
      agentId: 'agy',
      event: { type: 'personalAgent/stateChanged' },
    });
    pair.emitMessage({ type: 'res', id: req.id, ok: true, data: { range: 'day' } });

    await expect(pending).resolves.toEqual({ range: 'day' });
    expect(events).toEqual(['personalAgent/stateChanged']);
  });

  it('sends personal image blocks and a separate display prompt', async () => {
    const pair = createFakeSocketPair();
    const client = new DaemonRpcClient({
      baseUrl: 'http://127.0.0.1:53827',
      autoReconnect: false,
      socketFactory: async () => pair.socket,
    });
    await client.connect();
    const prompt = [
      { type: 'text', text: 'check' },
      { type: 'image', mimeType: 'image/png', data: 'aGVsbG8=' },
    ];
    const result = client.sendPersonalMessage(prompt, undefined, 'check [#image1]');
    await Promise.resolve();
    const req = JSON.parse(pair.sent[0]!);
    expect(req).toMatchObject({
      method: 'personalAgent/send',
      params: { prompt, displayPrompt: 'check [#image1]' },
    });
    pair.emitMessage({ type: 'res', id: req.id, ok: true, data: { ok: true, sessionId: 's' } });
    await expect(result).resolves.toEqual({ ok: true, sessionId: 's' });
  });

  it('rejects in-flight RPC requests when the socket closes unexpectedly', async () => {
    const pair = createFakeSocketPair();
    const client = new DaemonRpcClient({
      baseUrl: 'http://127.0.0.1:53827',
      autoReconnect: false,
      socketFactory: async () => pair.socket,
    });

    await client.connect();
    const pending = client.rpc('dashboard/get', { range: 'week' });
    await Promise.resolve();
    pair.emitClose('network drop');

    await expect(pending).rejects.toThrow('WebSocket disconnected');
    expect(client.isConnected()).toBe(false);
  });

  it('adapts pull-based NSH WebSocket connections with auth headers', async () => {
    const receivedHeaders: Array<Record<string, string> | undefined> = [];
    const frames: Array<string | null> = [
      '{"type":"event","workspaceKey":"w","agentId":"agy","event":{"type":"ping"}}',
      null,
    ];
    const written: string[] = [];

    const fakeNshConn: NshWebSocketLike = {
      async write(data) {
        written.push(typeof data === 'string' ? data : '');
      },
      async read() {
        return frames.shift() ?? null;
      },
      async close() {},
    };

    const factory = createNshSocketFactory(async (_url, options) => {
      receivedHeaders.push(options?.headers);
      return fakeNshConn;
    });

    const sock = await factory('ws://127.0.0.1:53827/ws', {
      headers: { Authorization: 'Bearer tok-123' },
    });
    const seen: string[] = [];
    let closed = false;
    sock.onMessage((data) => seen.push(data));
    sock.onClose(() => {
      closed = true;
    });

    await sock.send('{"type":"req"}');
    await vi.waitFor(() => {
      expect(closed).toBe(true);
    });

    expect(receivedHeaders[0]).toEqual({ Authorization: 'Bearer tok-123' });
    expect(written).toEqual(['{"type":"req"}']);
    expect(seen).toHaveLength(1);
    expect(closed).toBe(true);
  });
});
