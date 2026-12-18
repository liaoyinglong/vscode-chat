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

function createTestApp(opts: { remoteAddress: string; homeDir: string; workspaceDir: string }) {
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
    getDashboardPayload: () => ({ ok: true }),
    focusSession: () => 0,
    setSessionKeepaliveEnabled: () => {},
    setGlobalKeepalivePaused: () => {},
    setAllSessionsKeepaliveEnabled: () => 0,
    getConfig: () => config,
    updateConfig: (patch) => {
      config = saveDaemonConfig(patch, opts.homeDir);
      return config;
    },
    getLanInfo: () => ({
      lanEnabled: config.lanEnabled,
      bindHost: '0.0.0.0',
      port: 53827,
      addresses: ['192.168.1.10'],
      urls: ['http://192.168.1.10:53827/dashboard'],
    }),
    listPairingTokens: () =>
      config.pairingTokens.map((t) => ({
        id: t.id,
        label: t.label,
        createdAt: t.createdAt,
        lastUsedAt: t.lastUsedAt,
        tokenPrefix: t.token.slice(0, 6),
      })),
    createPairingToken: (label) => {
      const rec = generatePairingTokenRecord(label);
      config = saveDaemonConfig({ pairingTokens: [rec, ...config.pairingTokens] }, opts.homeDir);
      return rec;
    },
    revokePairingToken: (id) => {
      const next = config.pairingTokens.filter((t) => t.id !== id);
      if (next.length === config.pairingTokens.length) return false;
      config = saveDaemonConfig({ pairingTokens: next }, opts.homeDir);
      return true;
    },
    listKnownWorkspaces: () =>
      config.knownWorkspaces.map((cwd) => ({
        cwd,
        workspaceKey: cwd,
        name: path.basename(cwd),
        isActive: false,
        sessionCount: 0,
      })),
    addKnownWorkspace: (cwd) => {
      const resolved = path.resolve(cwd);
      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
        throw new Error(`Directory does not exist: ${resolved}`);
      }
      if (!config.knownWorkspaces.includes(resolved)) {
        config = saveDaemonConfig(
          { knownWorkspaces: [...config.knownWorkspaces, resolved] },
          opts.homeDir
        );
      }
      return { cwd: resolved, workspaceKey: resolved, name: path.basename(resolved) };
    },
    removeKnownWorkspace: (cwd) => {
      const resolved = path.resolve(cwd);
      const next = config.knownWorkspaces.filter((item) => item !== resolved);
      if (next.length === config.knownWorkspaces.length) return false;
      config = saveDaemonConfig({ knownWorkspaces: next }, opts.homeDir);
      return true;
    },
    refreshQuotas: async () => ({}),
    readSession: async () => null,
    sendSession: async () => {
      throw new Error('not implemented');
    },
    requestShutdown: () => {},
  });

  const env = (remoteAddress = opts.remoteAddress) => ({
    incoming: { socket: { remoteAddress } } as unknown as http.IncomingMessage,
  });

  return { app, env };
}

describe('LAN pairing and workspace management', () => {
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

  it('blocks non-loopback access until LAN is enabled and token is valid, and rejects after revoke', async () => {
    const homeDir = makeTempDir();
    const wsDir = makeTempDir();
    const { app, env } = createTestApp({ remoteAddress: '192.168.1.50', homeDir, workspaceDir: wsDir });

    // Disabled by default -> 403
    const blockedPage = await app.request('/dashboard', undefined, env('192.168.1.50'));
    expect(blockedPage.status).toBe(403);

    // Pairing admin endpoints are localhost-only
    const remoteAdmin = await app.request('/api/pairing', undefined, env('192.168.1.50'));
    expect(remoteAdmin.status).toBe(403);

    // Enable LAN from localhost
    const enableRes = await app.request(
      '/api/pairing/lan',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: true }),
      },
      env('127.0.0.1')
    );
    expect(enableRes.status).toBe(200);

    // Create pairing token from localhost
    const createRes = await app.request(
      '/api/pairing/tokens',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: 'Phone' }),
      },
      env('127.0.0.1')
    );
    expect(createRes.status).toBe(200);
    const created = (await createRes.json()) as {
      token: { id: string; token: string };
      pairingUrls: string[];
    };
    expect(created.pairingUrls[0]).toContain(`token=${encodeURIComponent(created.token.token)}`);

    // Non-loopback without token -> 401
    const unauthApi = await app.request('/api/dashboard', undefined, env('192.168.1.50'));
    expect(unauthApi.status).toBe(401);

    // Query token exchange redirects and sets cookie
    const exchangeRes = await app.request(
      `/dashboard?token=${encodeURIComponent(created.token.token)}`,
      undefined,
      env('192.168.1.50')
    );
    expect(exchangeRes.status).toBe(302);
    expect(exchangeRes.headers.get('location')).toBe('/dashboard');
    const setCookie = exchangeRes.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('dune_token=');

    // Non-loopback with Bearer token -> 200
    const bearerRes = await app.request(
      '/api/dashboard',
      { headers: { Authorization: `Bearer ${created.token.token}` } },
      env('192.168.1.50')
    );
    expect(bearerRes.status).toBe(200);

    // Non-loopback with Cookie -> 200
    const cookieRes = await app.request(
      '/api/workspaces',
      { headers: { Cookie: `dune_token=${encodeURIComponent(created.token.token)}` } },
      env('192.168.1.50')
    );
    expect(cookieRes.status).toBe(200);

    // Revoke token -> subsequent requests fail with 401
    const revokeRes = await app.request(
      `/api/pairing/tokens/${created.token.id}`,
      { method: 'DELETE' },
      env('127.0.0.1')
    );
    expect(revokeRes.status).toBe(200);

    const revokedRes = await app.request(
      '/api/dashboard',
      { headers: { Authorization: `Bearer ${created.token.token}` } },
      env('192.168.1.50')
    );
    expect(revokedRes.status).toBe(401);
  });

  it('adds, validates, lists, and removes manual workspace paths and serves SPA fallback routes', async () => {
    const homeDir = makeTempDir();
    const wsDir = makeTempDir();
    const { app, env } = createTestApp({ remoteAddress: '127.0.0.1', homeDir, workspaceDir: wsDir });

    // Non-existent path -> 400
    const badRes = await app.request(
      '/api/workspaces',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cwd: path.join(wsDir, 'missing-dir') }),
      },
      env('127.0.0.1')
    );
    expect(badRes.status).toBe(400);

    // Valid directory -> 200
    const addRes = await app.request(
      '/api/workspaces',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cwd: wsDir }),
      },
      env('127.0.0.1')
    );
    expect(addRes.status).toBe(200);

    const listRes = await app.request('/api/workspaces', undefined, env('127.0.0.1'));
    const listBody = (await listRes.json()) as { workspaces: Array<{ cwd: string }> };
    expect(listBody.workspaces.map((w) => w.cwd)).toContain(path.resolve(wsDir));

    // SPA routes serve index.html
    for (const spaPath of ['/dashboard', '/dashboard/chats', '/dashboard/pairing']) {
      const res = await app.request(spaPath, undefined, env('127.0.0.1'));
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('text/html');
    }

    // Remove workspace
    const delRes = await app.request(
      '/api/workspaces',
      {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cwd: wsDir }),
      },
      env('127.0.0.1')
    );
    expect(delRes.status).toBe(200);
    const listAfter = (await (await app.request('/api/workspaces', undefined, env('127.0.0.1'))).json()) as {
      workspaces: Array<{ cwd: string }>;
    };
    expect(listAfter.workspaces).toHaveLength(0);
  });
});
