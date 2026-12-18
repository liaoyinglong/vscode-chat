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
    } finally {
      ws.close();
      await server.close();
    }
  });
});
