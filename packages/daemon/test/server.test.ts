import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { WebSocket } from '@effect/platform-node/NodeWS';
import { ModelPricingService } from '../src/modelPricingService.js';
import { DaemonServer } from '../src/server.js';
import { SessionStore } from '../src/sessionStore.js';
import { waitUntil } from './helpers/fakeBackend.js';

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

let reqSeq = 0;

function wsRpc<T = unknown>(
  ws: WebSocket,
  method: string,
  params: unknown = {}
): Promise<{ ok: boolean; data: T; error?: string }> {
  const id = `srv-test-${++reqSeq}`;
  return new Promise((resolve, reject) => {
    const onMessage = (raw: WebSocket.RawData) => {
      const msg = JSON.parse(String(raw)) as {
        type: string;
        id?: string;
        ok?: boolean;
        data?: T;
        error?: string;
      };
      if (msg.type === 'res' && msg.id === id) {
        ws.off('message', onMessage);
        resolve({ ok: Boolean(msg.ok), data: msg.data as T, error: msg.error });
      }
    };
    ws.on('message', onMessage);
    ws.once('error', reject);
    ws.send(JSON.stringify({ type: 'req', id, method, params }));
  });
}

describe('DaemonServer HTTP & WS', () => {
  it('serves /health unauthenticated and enforces bearer token on /api/shutdown', async () => {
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

      // Legacy HTTP config route is removed (replaced by WS config/update).
      const removedConfigRes = await fetch(`${baseUrl}/api/config`);
      expect(removedConfigRes.status).toBe(404);

      const unauthShutdown = await fetch(`${baseUrl}/api/shutdown`, { method: 'POST' });
      expect(unauthShutdown.status).toBe(401);

      const authHeaders = {
        Authorization: `Bearer ${info.token}`,
        'Content-Type': 'application/json',
      };

      const notFoundRes = await fetch(`${baseUrl}/api/unknown`, { headers: authHeaders });
      expect(notFoundRes.status).toBe(404);

      const shutdownRes = await fetch(`${baseUrl}/api/shutdown`, {
        method: 'POST',
        headers: authHeaders,
      });
      expect(shutdownRes.status).toBe(200);
      await waitUntil(() => onShutdownRequested.mock.calls.length === 1);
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

  it('serves dashboard HTML and handles dashboard/keepalive operations over WS RPC', async () => {
    const homeDir = makeTempDir();
    const server = new DaemonServer({ host: '127.0.0.1', port: 0, homeDir });
    try {
      const info = await server.start();
      const base = `http://${info.host}:${info.port}`;

      const htmlRes = await fetch(`${base}/dashboard`);
      expect(htmlRes.status).toBe(200);
      expect(htmlRes.headers.get('content-type')).toContain('text/html');
      expect(await htmlRes.text()).toContain('<title>Dune</title>');

      const ws = new WebSocket(`ws://${info.host}:${info.port}/ws`);
      await new Promise<void>((resolve, reject) => {
        ws.once('open', () => resolve());
        ws.once('error', reject);
      });

      const apiRes = await wsRpc<{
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
      }>(ws, 'dashboard/get', {});
      expect(apiRes.ok).toBe(true);
      const payload = apiRes.data;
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

      const weekRes = await wsRpc<{
        range: string;
        periodSeries: unknown[];
        previousPeriodLabel: string;
      }>(ws, 'dashboard/get', { range: 'week' });
      expect(weekRes.ok).toBe(true);
      expect(weekRes.data.range).toBe('week');
      expect(weekRes.data.periodSeries).toHaveLength(7);
      expect(weekRes.data.previousPeriodLabel).toBe('vs last week');

      const monthRes = await wsRpc<{
        range: string;
        periodSeries: unknown[];
        previousPeriodLabel: string;
      }>(ws, 'dashboard/get', { range: 'month' });
      expect(monthRes.ok).toBe(true);
      expect(monthRes.data.range).toBe('month');
      expect(monthRes.data.periodSeries.length).toBeGreaterThanOrEqual(28);
      expect(monthRes.data.previousPeriodLabel).toBe('vs last month');

      const pauseRes = await wsRpc(ws, 'keepalive/togglePause', { paused: true });
      expect(pauseRes.ok).toBe(true);
      expect(pauseRes.data).toEqual({ paused: true });

      const bulkRes = await wsRpc(ws, 'keepalive/bulk', { enabled: false });
      expect(bulkRes.ok).toBe(true);
      expect(bulkRes.data).toEqual({ ok: true, enabled: false, updatedCount: 0 });

      const cfgPatchRes = await wsRpc(ws, 'dashboard/updateConfig', {
        keepaliveAgents: ['agy', 'pi'],
        keepaliveIntervalSeconds: 180,
        keepaliveMaxDurationMinutes: 90,
      });
      expect(cfgPatchRes.ok).toBe(true);
      expect(cfgPatchRes.data).toEqual({
        ok: true,
        keepaliveConfig: {
          enabledAgents: ['agy', 'pi'],
          intervalSeconds: 180,
          maxDurationMinutes: 90,
        },
      });

      const okToggle = await wsRpc(ws, 'keepalive/session', {
        workspaceKey: '/repo-test',
        agentId: 'agy',
        sessionId: 'sess-1',
        enabled: false,
      });
      expect(okToggle.ok).toBe(true);
      expect(okToggle.data).toEqual({ ok: true, enabled: false });

      // Removed legacy HTTP business endpoints return 404.
      const cfgRemoved = await fetch(`${base}/api/config`);
      expect(cfgRemoved.status).toBe(404);
      const dashRemoved = await fetch(`${base}/api/dashboard`);
      expect(dashRemoved.status).toBe(404);

      ws.close();
      await new Promise<void>((resolve) => ws.once('close', () => resolve()));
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
      sessionId: 's1',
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
      sessionId: 's1',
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

      await waitUntil(async () => {
        const res = await wsRpc<{ sessions: Array<{ sessionId: string }> }>(ws, 'dashboard/get', {});
        return res.ok && res.data.sessions.some((s) => s.sessionId === 'resumed-sess-1');
      });

      const apiRes = await wsRpc<{
        sessions: Array<{
          sessionId: string;
          isOpen: boolean;
          hasActivity: boolean;
          replyState: string;
          unreadCount: number;
          needsAttention: boolean;
        }>;
      }>(ws, 'dashboard/get', {});
      expect(apiRes.ok).toBe(true);
      const payload = apiRes.data;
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

  it('resolves reported costUsd first, falls back to models.dev estimate, and nulls unmatched models', async () => {
    const homeDir = makeTempDir();
    const workspaceDir = makeTempDir();
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          anthropic: {
            models: {
              'claude-sonnet-4': {
                id: 'claude-sonnet-4',
                name: 'Claude Sonnet 4',
                cost: { input: 3, output: 15, cache_read: 0.3 },
              },
            },
          },
        }),
        { status: 200 }
      )
    );
    const t0 = Date.now();
    const modelPricing = new ModelPricingService({ homeDir, fetchImpl: fetchMock });
    expect(await modelPricing.refreshNow(t0)).toBe(true);

    const server = new DaemonServer({
      host: '127.0.0.1',
      port: 0,
      token: 'pricing-test',
      homeDir,
      modelPricing,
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
          if (msg.type === 'res' && msg.id === 'init-cost') {
            resolve(msg);
          }
        });
      });

      ws.send(
        JSON.stringify({
          type: 'req',
          id: 'init-cost',
          method: 'git/branch',
          params: { cwd: workspaceDir },
        })
      );
      expect((await initAck).ok).toBe(true);

      const manager = (
        server as unknown as {
          workspaceManager: {
            list: () => Array<{
              workspaceKey: string;
              sqliteStore: {
                addDailyUsage: (params: {
                  workspaceKey: string;
                  agentId: 'agy';
                  sessionId: string;
                  title?: string | null;
                  inputTokens: number;
                  outputTokens: number;
                  cacheReadTokens: number;
                }) => void;
              };
              getSessionConfig: (agentId: 'agy', sessionId: string) => unknown;
              getSessionUsage: (agentId: 'agy', sessionId: string) => unknown;
            }>;
          };
        }
      ).workspaceManager;
      const runtime = manager.list()[0]!;

      // Record usage for 3 sessions
      for (const id of ['sess-reported', 'sess-estimated', 'sess-unknown']) {
        runtime.sqliteStore.addDailyUsage({
          workspaceKey: runtime.workspaceKey,
          agentId: 'agy',
          sessionId: id,
          title: id,
          inputTokens: 1_000_000,
          outputTokens: 0,
          cacheReadTokens: 1_000_000,
        });
      }

      vi.spyOn(runtime, 'getSessionConfig').mockImplementation((_agent, id) => {
        if (id === 'sess-unknown') {
          return { modelId: 'unknown-xyz', modelName: 'Unknown', effortId: null, effortLabel: null };
        }
        return {
          modelId: 'claude-sonnet-4',
          modelName: 'Claude Sonnet 4',
          effortId: null,
          effortLabel: null,
        };
      });
      vi.spyOn(runtime, 'getSessionUsage').mockImplementation((_agent, id) => {
        if (id === 'sess-reported') {
          return { usedTokens: 100, contextWindow: 1000, costUsd: 9.87 };
        }
        return { usedTokens: 100, contextWindow: 1000 };
      });

      for (const id of ['sess-reported', 'sess-estimated', 'sess-unknown']) {
        ws.send(
          JSON.stringify({
            type: 'subscribe',
            clientPanelId: `panel-${id}`,
            cwd: workspaceDir,
            agentId: 'agy',
            sessionId: id,
          })
        );
      }
      await waitUntil(async () => {
        const res = await wsRpc<{ sessions: Array<{ sessionId: string }> }>(ws, 'dashboard/get', {});
        return res.ok && res.data.sessions.length >= 3;
      });

      const apiRes = await wsRpc<{
        pricingUpdatedAt: number | null;
        sessions: Array<{
          sessionId: string;
          costUsd: number | null;
          costSource: 'reported' | 'estimated' | null;
          estimatedCacheSavedUsd: number | null;
        }>;
      }>(ws, 'dashboard/get', {});
      expect(apiRes.ok).toBe(true);
      const payload = apiRes.data;
      expect(payload.pricingUpdatedAt).toBe(t0);
      const byId = new Map(payload.sessions.map((s) => [s.sessionId, s]));

      expect(byId.get('sess-reported')).toMatchObject({
        costUsd: 9.87,
        costSource: 'reported',
      });
      expect(byId.get('sess-reported')?.estimatedCacheSavedUsd).toBeCloseTo(2.7, 6);

      expect(byId.get('sess-estimated')?.costSource).toBe('estimated');
      // 1M * 3 + 1M * 0.3 = 3.3
      expect(byId.get('sess-estimated')?.costUsd).toBeCloseTo(3.3, 6);
      expect(byId.get('sess-estimated')?.estimatedCacheSavedUsd).toBeCloseTo(2.7, 6);

      expect(byId.get('sess-unknown')).toMatchObject({
        costUsd: null,
        costSource: null,
        estimatedCacheSavedUsd: null,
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

      const getSubCount = () => {
        const subs = (server as unknown as { clientSubs: Map<WebSocket, Map<string, unknown>> }).clientSubs;
        let total = 0;
        for (const m of subs.values()) total += m.size;
        return total;
      };
      await waitUntil(() => getSubCount() >= 1);

      const apiRes = await wsRpc<{
        sessions: Array<{ sessionId: string }>;
      }>(ws, 'dashboard/get', {});
      expect(apiRes.ok).toBe(true);
      const payload = apiRes.data;
      expect(payload.sessions).toHaveLength(0);

      ws.send(
        JSON.stringify({
          type: 'subscribe',
          clientPanelId: 'panel-empty-untracked',
          cwd: workspaceDir,
          agentId: 'agy',
          sessionId: 'empty-untracked-thread',
          unreadCount: 0,
        })
      );

      await waitUntil(() => getSubCount() >= 2);

      const apiRes2 = await wsRpc<{
        sessions: Array<{ sessionId: string }>;
      }>(ws, 'dashboard/get', {});
      expect(apiRes2.ok).toBe(true);
      const payload2 = apiRes2.data;
      expect(payload2.sessions).toHaveLength(0);

      ws.close();
      await new Promise<void>((resolve) => ws.once('close', () => resolve()));
    } finally {
      await server.close();
    }
  });
});
