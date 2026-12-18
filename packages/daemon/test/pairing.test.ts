import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type * as http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_DAEMON_CONFIG,
  generatePairingTokenRecord,
  loadDaemonConfig,
  saveDaemonConfig,
} from '../src/config.js';
import { createDaemonHttpApp } from '../src/httpApp.js';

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

function createTestApp(opts: { remoteAddress: string; homeDir: string }) {
  let config = loadDaemonConfig(opts.homeDir);

  const app = createDaemonHttpApp({
    isLoopbackAddress: (addr) => addr === '127.0.0.1' || addr === '::1',
    isLanEnabled: () => config.lanEnabled,
    isValidToken: (candidate) => {
      if (!candidate || !config.lanEnabled) return false;
      return config.pairingTokens.some((t) => t.token === candidate);
    },
    getHealth: () => ({
      ok: true,
      pid: 1,
      version: '0.1.0',
      uptimeMs: 100,
      workspaces: [],
      activeClients: 0,
      activeSubscriptions: 0,
    }),
    readSession: async () => null,
    sendSession: async () => {
      throw new Error('not implemented');
    },
    requestShutdown: () => {},
  });

  const env = (remoteAddress = opts.remoteAddress) => ({
    incoming: { socket: { remoteAddress } } as unknown as http.IncomingMessage,
  });

  const reloadConfig = () => {
    config = loadDaemonConfig(opts.homeDir);
  };

  return { app, env, reloadConfig };
}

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

  it('enforces LAN access and token cookie exchange on minimal HTTP auth routes', async () => {
    const homeDir = makeTempDir();
    const { app, env, reloadConfig } = createTestApp({ remoteAddress: '192.168.1.50', homeDir });

    // Disabled by default -> 403
    const blockedPage = await app.request('/dashboard', undefined, env('192.168.1.50'));
    expect(blockedPage.status).toBe(403);

    // Enable LAN and create token in config
    const rec = generatePairingTokenRecord('Phone');
    saveDaemonConfig({ lanEnabled: true, pairingTokens: [rec] }, homeDir);
    reloadConfig();

    // Non-loopback without token -> /api/auth/me reports unauthorized
    const unauthMe = (await (
      await app.request('/api/auth/me', undefined, env('192.168.1.50'))
    ).json()) as { authorized: boolean; isLoopback: boolean; lanEnabled: boolean };
    expect(unauthMe).toEqual({ authorized: false, isLoopback: false, lanEnabled: true });

    // Query token exchange redirects and sets HttpOnly cookie
    const exchangeRes = await app.request(
      `/dashboard?token=${encodeURIComponent(rec.token)}`,
      undefined,
      env('192.168.1.50')
    );
    expect(exchangeRes.status).toBe(302);
    expect(exchangeRes.headers.get('location')).toBe('/dashboard');
    const setCookie = exchangeRes.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('dune_token=');

    // Cookie authorizes /api/auth/me
    const cookieMe = (await (
      await app.request(
        '/api/auth/me',
        { headers: { Cookie: `dune_token=${encodeURIComponent(rec.token)}` } },
        env('192.168.1.50')
      )
    ).json()) as { authorized: boolean; isLoopback: boolean };
    expect(cookieMe.authorized).toBe(true);
    expect(cookieMe.isLoopback).toBe(false);

    // POST /api/auth/pair validates token and sets cookie
    const badPair = await app.request(
      '/api/auth/pair',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: 'wrong-token' }),
      },
      env('192.168.1.50')
    );
    expect(badPair.status).toBe(401);

    const okPair = await app.request(
      '/api/auth/pair',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: rec.token }),
      },
      env('192.168.1.50')
    );
    expect(okPair.status).toBe(200);
    expect(okPair.headers.get('set-cookie') ?? '').toContain('dune_token=');

    // Revoke token -> /api/auth/me reports unauthorized
    saveDaemonConfig({ lanEnabled: true, pairingTokens: [] }, homeDir);
    reloadConfig();
    const revokedMe = (await (
      await app.request(
        '/api/auth/me',
        { headers: { Authorization: `Bearer ${rec.token}` } },
        env('192.168.1.50')
      )
    ).json()) as { authorized: boolean };
    expect(revokedMe.authorized).toBe(false);

    // Removed legacy business HTTP routes return 404
    for (const removed of ['/api/pairing', '/api/dashboard', '/api/workspaces', '/api/config']) {
      const res = await app.request(removed, undefined, env('127.0.0.1'));
      expect(res.status).toBe(404);
    }
  });

  it('serves dashboard SPA fallback routes for localhost', async () => {
    const homeDir = makeTempDir();
    const { app, env } = createTestApp({ remoteAddress: '127.0.0.1', homeDir });

    for (const spaPath of ['/dashboard', '/dashboard/chats', '/dashboard/pairing']) {
      const res = await app.request(spaPath, undefined, env('127.0.0.1'));
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('text/html');
    }
  });
});
