import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { WebSocket } from '@effect/platform-node/NodeWS';
import { afterEach, describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';
import {
  DEFAULT_DAEMON_CONFIG,
  generatePairingTokenRecord,
  loadDaemonConfig,
  saveDaemonConfig,
} from '../src/config.js';
import { DaemonServer } from '../src/server.js';
import { makeHttpTestClient } from './helpers/httpApp.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dune-pairing-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('LAN pairing and minimal HTTP auth shell', () => {
  it('persists lanEnabled, pairingTokens, and knownWorkspaces in daemon config', () => {
    const homeDir = makeTempDir();
    const wsDir = makeTempDir();
    const rec = generatePairingTokenRecord('iPhone');

    const saved = saveDaemonConfig(
      {
        ...DEFAULT_DAEMON_CONFIG,
        lanEnabled: true,
        pairingTokens: [rec],
        knownWorkspaces: [wsDir],
      },
      homeDir
    );

    expect(saved.lanEnabled).toBe(true);
    expect(saved.pairingTokens).toHaveLength(1);
    expect(saved.pairingTokens[0].label).toBe('iPhone');
    expect(saved.knownWorkspaces).toEqual([path.resolve(wsDir)]);

    const reloaded = loadDaemonConfig(homeDir);
    expect(reloaded.lanEnabled).toBe(true);
    expect(reloaded.pairingTokens[0].token).toBe(rec.token);
    expect(reloaded.knownWorkspaces).toEqual([path.resolve(wsDir)]);
  });

  it.effect('enforces LAN access and token cookie exchange on minimal HTTP auth routes', () =>
    Effect.scoped(
      Effect.gen(function* () {
        const homeDir = makeTempDir();
        let config = loadDaemonConfig(homeDir);
        const reloadConfig = () => {
          config = loadDaemonConfig(homeDir);
        };

        const client = yield* makeHttpTestClient({
          isLanEnabled: () => config.lanEnabled,
          isValidToken: (candidate) => {
            if (!candidate || !config.lanEnabled) return false;
            return config.pairingTokens.some((t) => t.token === candidate);
          },
        });

        // Disabled by default -> 403
        const blockedPage = yield* client.request('/dashboard', undefined, '192.168.1.50');
        expect(blockedPage.status).toBe(403);

        // Enable LAN and create token in config
        const rec = generatePairingTokenRecord('Phone');
        saveDaemonConfig({ lanEnabled: true, pairingTokens: [rec] }, homeDir);
        reloadConfig();

        // Non-loopback without token -> /api/auth/me reports unauthorized
        const unauthMeRes = yield* client.request('/api/auth/me', undefined, '192.168.1.50');
        expect(yield* client.readJson(unauthMeRes)).toEqual({
          authorized: false,
          isLoopback: false,
          lanEnabled: true,
        });

        // Query token exchange redirects and sets HttpOnly cookie
        const exchangeRes = yield* client.request(
          `/dashboard?token=${encodeURIComponent(rec.token)}`,
          undefined,
          '192.168.1.50'
        );
        expect(exchangeRes.status).toBe(302);
        expect(exchangeRes.headers.get('location')).toBe('/dashboard');
        expect(exchangeRes.headers.get('set-cookie') ?? '').toContain('dune_token=');

        // Cookie authorizes /api/auth/me
        const cookieMeRes = yield* client.request(
          '/api/auth/me',
          { headers: { Cookie: `dune_token=${encodeURIComponent(rec.token)}` } },
          '192.168.1.50'
        );
        expect(
          yield* client.readJson<{ authorized: boolean; isLoopback: boolean }>(cookieMeRes)
        ).toMatchObject({ authorized: true, isLoopback: false });

        // POST /api/auth/pair validates token and sets cookie
        const badPair = yield* client.postJson(
          '/api/auth/pair',
          { token: 'wrong-token' },
          '192.168.1.50'
        );
        expect(badPair.status).toBe(401);

        const okPair = yield* client.postJson(
          '/api/auth/pair',
          { token: rec.token },
          '192.168.1.50'
        );
        expect(okPair.status).toBe(200);
        expect(okPair.headers.get('set-cookie') ?? '').toContain('dune_token=');

        // Revoke token -> /api/auth/me reports unauthorized
        saveDaemonConfig({ lanEnabled: true, pairingTokens: [] }, homeDir);
        reloadConfig();
        const revokedMeRes = yield* client.request(
          '/api/auth/me',
          { headers: { Authorization: `Bearer ${rec.token}` } },
          '192.168.1.50'
        );
        expect((yield* client.readJson<{ authorized: boolean }>(revokedMeRes)).authorized).toBe(
          false
        );

        // Removed legacy business HTTP routes return 404
        for (const removed of ['/api/pairing', '/api/dashboard', '/api/workspaces', '/api/config']) {
          const res = yield* client.request(removed, undefined, '127.0.0.1');
          expect(res.status).toBe(404);
        }
      })
    )
  );

  it.effect('serves dashboard SPA fallback routes for localhost', () =>
    Effect.scoped(
      Effect.gen(function* () {
        const client = yield* makeHttpTestClient();
        for (const spaPath of ['/dashboard', '/dashboard/chats', '/dashboard/pairing']) {
          const res = yield* client.request(spaPath, undefined, '127.0.0.1');
          expect(res.status).toBe(200);
          expect(res.headers.get('content-type')).toContain('text/html');
        }
      })
    )
  );

  it('serves pairing/* WS RPC lifecycle for loopback and rejects non-loopback callers', async () => {
    const homeDir = makeTempDir();
    const server = new DaemonServer({
      host: '127.0.0.1',
      port: 0,
      homeDir,
      token: 'tok-pairing-ws',
    });
    const info = await server.start();
    const ws = new WebSocket(`ws://${info.host}:${info.port}/ws`);
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });

    const sendRpc = (id: string, method: string, params: unknown) =>
      new Promise<{ ok: boolean; data?: unknown; error?: string }>((resolve, reject) => {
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

    try {
      const initial = await sendRpc('r1', 'pairing/get', {});
      expect(initial.ok).toBe(true);
      expect((initial.data as { lan: { lanEnabled: boolean } }).lan.lanEnabled).toBe(false);

      const setLan = await sendRpc('r2', 'pairing/setLan', { enabled: true });
      expect(setLan.ok).toBe(true);
      expect((setLan.data as { lan: { lanEnabled: boolean } }).lan.lanEnabled).toBe(true);

      const created = await sendRpc('r3', 'pairing/createToken', { label: 'phone' });
      expect(created.ok).toBe(true);
      const tokenId = (created.data as { summary: { id: string } }).summary.id;
      expect(typeof tokenId).toBe('string');

      const revoked = await sendRpc('r4', 'pairing/revokeToken', { id: tokenId });
      expect(revoked.ok).toBe(true);

      const missingRevoke = await sendRpc('r5', 'pairing/revokeToken', { id: 'does-not-exist' });
      expect(missingRevoke.ok).toBe(false);
      expect(missingRevoke.error).toContain('Token not found');

      // Non-loopback callers must be rejected on all pairing/* methods
      const dispatch = (
        server as unknown as {
          dispatchRpc: (
            method: string,
            params: unknown,
            auth: { isLoopback: boolean; token: string | null }
          ) => Promise<unknown>;
        }
      ).dispatchRpc.bind(server);
      const nonLoopback = { isLoopback: false, token: 'tok-pairing-ws' };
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

      // Malformed JSON and unknown RPC method should not drop the socket
      ws.send('{invalid-json');
      const unknown = await sendRpc('u1', 'nonexistent/method', {});
      expect(unknown.ok).toBe(false);
      expect(unknown.error).toContain('Unknown RPC method');
    } finally {
      ws.close();
      await server.close();
    }
  });
});
