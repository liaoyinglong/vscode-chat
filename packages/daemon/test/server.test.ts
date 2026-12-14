import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import WebSocket from 'ws';
import { DaemonServer } from '../src/server.js';

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dune-server-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('DaemonServer HTTP & WS', () => {
  it('serves /health unauthenticated and enforces bearer token on /api/config', async () => {
    const homeDir = makeTempDir();
    const onShutdownRequested = vi.fn();
    const server = new DaemonServer({
      host: '127.0.0.1',
      port: 0,
      token: 'secret-test-token',
      homeDir,
      onShutdownRequested,
    });

    const info = await server.start();
    const baseUrl = `http://${info.host}:${info.port}`;

    try {
      const healthRes = await fetch(`${baseUrl}/health`);
      expect(healthRes.status).toBe(200);
      const health = (await healthRes.json()) as { ok: boolean; activeClients: number };
      expect(health.ok).toBe(true);
      expect(health.activeClients).toBe(0);

      const unauthRes = await fetch(`${baseUrl}/api/config`);
      expect(unauthRes.status).toBe(401);

      const authHeaders = {
        Authorization: `Bearer ${info.token}`,
        'Content-Type': 'application/json',
      };

      const patchRes = await fetch(`${baseUrl}/api/config`, {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({ defaultAgent: 'pi', defaultModel: 'model-x' }),
      });
      expect(patchRes.status).toBe(200);
      const patched = (await patchRes.json()) as { defaultAgent: string; defaultModel: string };
      expect(patched.defaultAgent).toBe('pi');
      expect(patched.defaultModel).toBe('model-x');

      const notFoundRes = await fetch(`${baseUrl}/api/unknown`, { headers: authHeaders });
      expect(notFoundRes.status).toBe(404);

      const shutdownRes = await fetch(`${baseUrl}/api/shutdown`, {
        method: 'POST',
        headers: authHeaders,
      });
      expect(shutdownRes.status).toBe(200);
      await new Promise((resolve) => setTimeout(resolve, 25));
      expect(onShutdownRequested).toHaveBeenCalledTimes(1);
    } finally {
      await server.close();
    }
  });

  it('rejects unauthorized WS connections and handles config/update RPC', async () => {
    const homeDir = makeTempDir();
    const server = new DaemonServer({
      host: '127.0.0.1',
      port: 0,
      token: 'ws-secret',
      homeDir,
    });
    const info = await server.start();

    try {
      const rejected = await new Promise<number | undefined>((resolve) => {
        const ws = new WebSocket(`ws://${info.host}:${info.port}/ws?token=wrong`);
        ws.on('unexpected-response', (_req, res) => {
          resolve(res.statusCode);
        });
        ws.on('error', () => {});
      });
      expect(rejected).toBe(401);

      const ws = new WebSocket(`ws://${info.host}:${info.port}/ws?token=${info.token}`);
      await new Promise<void>((resolve, reject) => {
        ws.once('open', () => resolve());
        ws.once('error', reject);
      });

      const rpcResponse = new Promise<{ ok: boolean; data?: { config: { defaultEffort: string } } }>(
        (resolve) => {
          ws.on('message', (raw) => {
            const msg = JSON.parse(raw.toString()) as {
              type: string;
              id?: string;
              ok: boolean;
              data?: { config: { defaultEffort: string } };
            };
            if (msg.type === 'res' && msg.id === 'req-1') {
              resolve(msg);
            }
          });
        }
      );

      ws.send(
        JSON.stringify({
          type: 'req',
          id: 'req-1',
          method: 'config/update',
          params: { patch: { defaultEffort: 'high' } },
        })
      );

      const res = await rpcResponse;
      expect(res.ok).toBe(true);
      expect(res.data?.config.defaultEffort).toBe('high');

      ws.close();
      await new Promise<void>((resolve) => ws.once('close', () => resolve()));
    } finally {
      await server.close();
    }
  });
});
