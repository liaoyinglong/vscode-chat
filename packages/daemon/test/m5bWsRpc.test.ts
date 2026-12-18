import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from '@effect/platform-node/NodeWS';
import { DaemonServer } from '../src/server.js';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'duneagent-wsrpc-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

async function sendRpc(
  ws: WebSocket,
  id: string,
  method: string,
  params: unknown
): Promise<{ ok: boolean; data?: unknown; error?: string }> {
  return new Promise((resolve, reject) => {
    const onMessage = (raw: WebSocket.RawData) => {
      const msg = JSON.parse(String(raw)) as {
        type: string;
        id?: string;
        ok?: boolean;
        data?: unknown;
        error?: string;
      };
      if (msg.type === 'res' && msg.id === id) {
        ws.off('message', onMessage);
        resolve({ ok: Boolean(msg.ok), data: msg.data, error: msg.error });
      }
    };
    ws.on('message', onMessage);
    ws.once('error', reject);
    ws.send(JSON.stringify({ type: 'req', id, method, params }));
  });
}

describe('M5b WS RPC convergence', () => {
  it('serves dashboard, workspaces, keepalive, and pairing RPC over WebSocket for loopback clients', async () => {
    const dir = createTempDir();
    const server = new DaemonServer({
      host: '127.0.0.1',
      port: 0,
      homeDir: dir,
      token: 'tok-m5b',
    });
    const info = await server.start();
    const ws = new WebSocket(`ws://${info.host}:${info.port}/ws`);
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });

    try {
      const dash = await sendRpc(ws, 'r1', 'dashboard/get', { range: 'day' });
      expect(dash.ok).toBe(true);

      const listWs = await sendRpc(ws, 'r2', 'workspaces/list', {});
      expect(listWs.ok).toBe(true);
      expect((listWs.data as { workspaces: unknown[] }).workspaces).toEqual([]);

      const pairing = await sendRpc(ws, 'r3', 'pairing/get', {});
      expect(pairing.ok).toBe(true);
      expect((pairing.data as { lan: { lanEnabled: boolean } }).lan.lanEnabled).toBe(false);

      const bulk = await sendRpc(ws, 'r4', 'keepalive/bulk', { enabled: false });
      expect(bulk.ok).toBe(true);
      expect((bulk.data as { enabled: boolean }).enabled).toBe(false);

      // Full pairing lifecycle for loopback client
      const setLan = await sendRpc(ws, 'r5', 'pairing/setLan', { enabled: true });
      expect(setLan.ok).toBe(true);
      expect((setLan.data as { lan: { lanEnabled: boolean } }).lan.lanEnabled).toBe(true);

      const created = await sendRpc(ws, 'r6', 'pairing/createToken', { label: 'phone' });
      expect(created.ok).toBe(true);
      const tokenId = (created.data as { summary: { id: string } }).summary.id;
      expect(typeof tokenId).toBe('string');

      const revoked = await sendRpc(ws, 'r7', 'pairing/revokeToken', { id: tokenId });
      expect(revoked.ok).toBe(true);

      // Revoking unknown token returns structured error
      const missingRevoke = await sendRpc(ws, 'r8', 'pairing/revokeToken', { id: 'does-not-exist' });
      expect(missingRevoke.ok).toBe(false);
      expect(missingRevoke.error).toContain('Token not found');
    } finally {
      ws.close();
      await server.close();
    }
  });

  it('rejects pairing/* RPCs for non-loopback clients and handles malformed/unknown messages safely', async () => {
    const dir = createTempDir();
    const server = new DaemonServer({
      host: '127.0.0.1',
      port: 0,
      homeDir: dir,
      token: 'tok-m5b-lan',
    });
    const info = await server.start();

    try {
      const dispatch = (
        server as unknown as {
          dispatchRpc: (
            method: string,
            params: unknown,
            auth: { isLoopback: boolean; token: string | null }
          ) => Promise<unknown>;
        }
      ).dispatchRpc.bind(server);

      const nonLoopback = { isLoopback: false, token: 'tok-m5b-lan' };
      await expect(dispatch('pairing/get', {}, nonLoopback)).rejects.toThrow(
        'Pairing administration is only accessible from localhost'
      );
      await expect(dispatch('pairing/setLan', { enabled: true }, nonLoopback)).rejects.toThrow(
        'Pairing administration is only accessible from localhost'
      );
      await expect(
        dispatch('pairing/createToken', { label: 'evil' }, nonLoopback)
      ).rejects.toThrow('Pairing administration is only accessible from localhost');
      await expect(
        dispatch('pairing/revokeToken', { id: 'any' }, nonLoopback)
      ).rejects.toThrow('Pairing administration is only accessible from localhost');

      // Malformed JSON and unknown RPC method over a real WebSocket should not drop the socket
      const ws = new WebSocket(`ws://${info.host}:${info.port}/ws`);
      await new Promise<void>((resolve, reject) => {
        ws.once('open', () => resolve());
        ws.once('error', reject);
      });

      ws.send('{invalid-json');
      const unknown = await sendRpc(ws, 'u1', 'nonexistent/method', {});
      expect(unknown.ok).toBe(false);
      expect(unknown.error).toContain('Unknown RPC method');

      const dash = await sendRpc(ws, 'u2', 'dashboard/get', { range: 'day' });
      expect(dash.ok).toBe(true);

      ws.close();
    } finally {
      await server.close();
    }
  });

  it('cleans up panel subscriptions when a WebSocket client disconnects', async () => {
    const dir = createTempDir();
    const server = new DaemonServer({
      host: '127.0.0.1',
      port: 0,
      homeDir: dir,
      token: 'tok-m5b-sub',
    });
    const info = await server.start();
    const clientSubs = (server as unknown as { clientSubs: Map<WebSocket, Map<string, unknown>> })
      .clientSubs;

    const ws = new WebSocket(`ws://${info.host}:${info.port}/ws`);
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });

    try {
      ws.send(
        JSON.stringify({
          type: 'subscribe',
          clientPanelId: 'panel-1',
          cwd: dir,
          agentId: 'agy',
          sessionId: null,
          unreadCount: 0,
        })
      );
      await new Promise((resolve) => setTimeout(resolve, 40));
      expect(clientSubs.size).toBe(1);

      const closed = new Promise<void>((resolve) => ws.once('close', () => resolve()));
      ws.close();
      await closed;
      await new Promise((resolve) => setTimeout(resolve, 40));
      expect(clientSubs.size).toBe(0);
    } finally {
      await server.close();
    }
  });
});
