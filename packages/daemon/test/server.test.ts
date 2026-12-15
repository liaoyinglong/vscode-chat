import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import WebSocket from 'ws';
import { DaemonServer } from '../src/server.js';
import { SessionStore } from '../src/sessionStore.js';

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

  it('falls back to an ephemeral port when the requested port is in use', async () => {
    const homeDir = makeTempDir();
    const server1 = new DaemonServer({ host: '127.0.0.1', port: 0, homeDir });
    const info1 = await server1.start();
    const server2 = new DaemonServer({ host: '127.0.0.1', port: info1.port, homeDir });
    try {
      const info2 = await server2.start();
      expect(info2.port).toBeGreaterThan(0);
      expect(info2.port).not.toBe(info1.port);
    } finally {
      await server2.close();
      await server1.close();
    }
  });

  it('serves dashboard HTML and loopback APIs without bearer token', async () => {
    const homeDir = makeTempDir();
    const server = new DaemonServer({ host: '127.0.0.1', port: 0, homeDir });
    try {
      const info = await server.start();
      const base = `http://${info.host}:${info.port}`;

      const htmlRes = await fetch(`${base}/dashboard`);
      expect(htmlRes.status).toBe(200);
      expect(htmlRes.headers.get('content-type')).toContain('text/html');
      expect(await htmlRes.text()).toContain('<title>Dune</title>');

      const apiRes = await fetch(`${base}/api/dashboard`);
      expect(apiRes.status).toBe(200);
      const payload = (await apiRes.json()) as {
        daemon: { port: number; workspaceCount: number; globalKeepalivePaused: boolean };
        keepaliveConfig: { enabledAgents: string[]; intervalSeconds: number; maxDurationMinutes: number };
        range: string;
        todayUsage: { inputTokens: number; outputTokens: number; cacheReadTokens: number };
        usageHistory: unknown[];
        periodUsage: { inputTokens: number; outputTokens: number; cacheReadTokens: number };
        periodSeries: unknown[];
        previousPeriodTotal: number;
        previousPeriodLabel: string;
        sessions: unknown[];
        archivedSessions: unknown[];
      };
      expect(payload.daemon.port).toBe(info.port);
      expect(payload.daemon.globalKeepalivePaused).toBe(false);
      expect(payload.keepaliveConfig.intervalSeconds).toBeGreaterThan(0);
      expect(payload.range).toBe('day');
      expect(payload.todayUsage.inputTokens).toBe(0);
      expect(payload.usageHistory).toHaveLength(14);
      expect(payload.periodUsage.inputTokens).toBe(0);
      expect(payload.periodSeries).toHaveLength(14);
      expect(payload.previousPeriodLabel).toBe('vs 7-day avg');
      expect(payload.sessions).toEqual([]);
      expect(payload.archivedSessions).toEqual([]);

      const weekRes = await fetch(`${base}/api/dashboard?range=week`);
      expect(weekRes.status).toBe(200);
      const weekPayload = (await weekRes.json()) as {
        range: string;
        periodSeries: unknown[];
        previousPeriodLabel: string;
      };
      expect(weekPayload.range).toBe('week');
      expect(weekPayload.periodSeries).toHaveLength(7);
      expect(weekPayload.previousPeriodLabel).toBe('vs last week');

      const monthRes = await fetch(`${base}/api/dashboard?range=month`);
      expect(monthRes.status).toBe(200);
      const monthPayload = (await monthRes.json()) as {
        range: string;
        periodSeries: unknown[];
        previousPeriodLabel: string;
      };
      expect(monthPayload.range).toBe('month');
      expect(monthPayload.periodSeries.length).toBeGreaterThanOrEqual(28);
      expect(monthPayload.previousPeriodLabel).toBe('vs last month');

      const pauseRes = await fetch(`${base}/api/keepalive/pause`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ paused: true }),
      });
      expect(pauseRes.status).toBe(200);
      expect(await pauseRes.json()).toEqual({ ok: true, paused: true });

      const bulkRes = await fetch(`${base}/api/keepalive/bulk`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ enabled: false }),
      });
      expect(bulkRes.status).toBe(200);
      expect(await bulkRes.json()).toEqual({ ok: true, enabled: false, updatedCount: 0 });

      const cfgPatchRes = await fetch(`${base}/api/dashboard/config`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          keepaliveAgents: ['agy', 'pi'],
          keepaliveIntervalSeconds: 180,
          keepaliveMaxDurationMinutes: 90,
        }),
      });
      expect(cfgPatchRes.status).toBe(200);
      expect(await cfgPatchRes.json()).toEqual({
        ok: true,
        keepaliveConfig: {
          enabledAgents: ['agy', 'pi'],
          intervalSeconds: 180,
          maxDurationMinutes: 90,
        },
      });

      const badToggle = await fetch(`${base}/api/keepalive/session`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ enabled: false }),
      });
      expect(badToggle.status).toBe(400);

      const okToggle = await fetch(`${base}/api/keepalive/session`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          workspaceKey: '/repo-test',
          agentId: 'agy',
          sessionId: 'sess-1',
          enabled: false,
        }),
      });
      expect(okToggle.status).toBe(200);
      expect(await okToggle.json()).toEqual({ ok: true, enabled: false });

      // Existing config endpoint remains token-protected.
      const cfgUnauth = await fetch(`${base}/api/config`);
      expect(cfgUnauth.status).toBe(401);
    } finally {
      await server.close();
    }
  });

  it('derives replyState, activeTool, and lastTurnError from SessionStore', () => {
    const store = new SessionStore();
    expect(store.getSessionReplyState('missing')).toEqual({
      state: 'idle',
      activeTool: null,
      lastTurnError: null,
    });

    store.appendUserTurn('s1', 'hello');
    expect(store.getSessionReplyState('s1')).toEqual({
      state: 'responding',
      activeTool: null,
      lastTurnError: null,
    });

    store.upsertToolCall('s1', {
      toolCallId: 't1',
      title: 'Read file',
      kind: 'read',
      status: 'in_progress',
    });
    expect(store.getSessionReplyState('s1')).toEqual({
      state: 'running_tool',
      activeTool: 'Read file',
      lastTurnError: null,
    });

    store.upsertToolCall('s1', {
      toolCallId: 't1',
      title: 'Read file',
      kind: 'read',
      status: 'completed',
    });
    expect(store.getSessionReplyState('s1').state).toBe('responding');

    store.recordError('s1', 'rate limit');
    expect(store.getSessionReplyState('s1')).toEqual({
      state: 'error',
      activeTool: null,
      lastTurnError: 'rate limit',
    });

    store.appendUserTurn('s1', 'retry');
    store.finishTurn('s1', 'end_turn');
    expect(store.getSessionReplyState('s1')).toEqual({
      state: 'idle',
      activeTool: null,
      lastTurnError: null,
    });
  });

  it('includes resumed open sessions in /api/dashboard even before a new prompt', async () => {
    const homeDir = makeTempDir();
    const workspaceDir = makeTempDir();
    const server = new DaemonServer({
      host: '127.0.0.1',
      port: 0,
      token: 'ws-open-test',
      homeDir,
    });
    const info = await server.start();
    const base = `http://${info.host}:${info.port}`;

    try {
      const ws = new WebSocket(`ws://${info.host}:${info.port}/ws?token=${info.token}`);
      await new Promise<void>((resolve, reject) => {
        ws.once('open', () => resolve());
        ws.once('error', reject);
      });

      const initAck = new Promise<{ ok: boolean }>((resolve) => {
        ws.on('message', (raw) => {
          const msg = JSON.parse(raw.toString()) as { type: string; id?: string; ok: boolean };
          if (msg.type === 'res' && msg.id === 'init-1') {
            resolve(msg);
          }
        });
      });

      ws.send(
        JSON.stringify({
          type: 'req',
          id: 'init-1',
          method: 'git/branch',
          params: { cwd: workspaceDir },
        })
      );

      expect((await initAck).ok).toBe(true);

      ws.send(
        JSON.stringify({
          type: 'subscribe',
          clientPanelId: 'panel-1',
          cwd: workspaceDir,
          agentId: 'agy',
          sessionId: 'resumed-sess-1',
          unreadCount: 2,
        })
      );

      // Give WS message handler one event-loop turn to record the subscription.
      await new Promise((resolve) => setTimeout(resolve, 25));

      const apiRes = await fetch(`${base}/api/dashboard`);
      expect(apiRes.status).toBe(200);
      const payload = (await apiRes.json()) as {
        sessions: Array<{
          sessionId: string;
          isOpen: boolean;
          hasActivity: boolean;
          replyState: string;
          unreadCount: number;
          needsAttention: boolean;
        }>;
      };
      expect(payload.sessions).toHaveLength(1);
      expect(payload.sessions[0]).toMatchObject({
        sessionId: 'resumed-sess-1',
        isOpen: true,
        hasActivity: false,
        replyState: 'idle',
        unreadCount: 2,
        needsAttention: true,
      });

      ws.close();
      await new Promise<void>((resolve) => ws.once('close', () => resolve()));
    } finally {
      await server.close();
    }
  });

  it('omits empty loaded New Thread sessions from /api/dashboard active sessions', async () => {
    const homeDir = makeTempDir();
    const workspaceDir = makeTempDir();
    const server = new DaemonServer({
      host: '127.0.0.1',
      port: 0,
      token: 'ws-empty-test',
      homeDir,
    });
    const info = await server.start();
    const base = `http://${info.host}:${info.port}`;

    try {
      const ws = new WebSocket(`ws://${info.host}:${info.port}/ws?token=${info.token}`);
      await new Promise<void>((resolve, reject) => {
        ws.once('open', () => resolve());
        ws.once('error', reject);
      });

      const initAck = new Promise<{ ok: boolean }>((resolve) => {
        ws.on('message', (raw) => {
          const msg = JSON.parse(raw.toString()) as { type: string; id?: string; ok: boolean };
          if (msg.type === 'res' && msg.id === 'init-empty') {
            resolve(msg);
          }
        });
      });

      ws.send(
        JSON.stringify({
          type: 'req',
          id: 'init-empty',
          method: 'git/branch',
          params: { cwd: workspaceDir },
        })
      );
      expect((await initAck).ok).toBe(true);

      const wm = (server as unknown as {
        workspaceManager: {
          list: () => Array<{
            getRuntime: (agentId: 'agy') => {
              store: {
                ensureSession: (id: string) => void;
              };
            };
          }>;
        };
      }).workspaceManager;
      const runtime = wm.list()[0]!.getRuntime('agy');
      runtime.store.ensureSession('empty-new-thread');

      ws.send(
        JSON.stringify({
          type: 'subscribe',
          clientPanelId: 'panel-empty',
          cwd: workspaceDir,
          agentId: 'agy',
          sessionId: 'empty-new-thread',
          unreadCount: 0,
        })
      );

      await new Promise((resolve) => setTimeout(resolve, 25));

      const apiRes = await fetch(`${base}/api/dashboard`);
      expect(apiRes.status).toBe(200);
      const payload = (await apiRes.json()) as {
        sessions: Array<{ sessionId: string }>;
      };
      expect(payload.sessions).toHaveLength(0);

      ws.close();
      await new Promise<void>((resolve) => ws.once('close', () => resolve()));
    } finally {
      await server.close();
    }
  });
});
