import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from '@effect/vitest';
import { WebSocket } from '@effect/platform-node/NodeWS';
import { Deferred, Effect } from 'effect';
import { normalizeWorkspacePath } from '../src/config.js';
import { ModelPricingService } from '../src/modelPricingService.js';
import { DaemonServer, type DaemonServerOptions } from '../src/server.js';
import { DuneSqliteStore } from '../src/sqliteStore.js';
import { openWs, waitUntil } from './helpers/fakeBackend.js';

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

const acquireDaemonServer = (options: Omit<DaemonServerOptions, 'sqliteStore'>) =>
  Effect.gen(function* () {
    const store = yield* Effect.acquireRelease(
      Effect.sync(
        () =>
          new DuneSqliteStore({
            homeDir: options.homeDir,
            dbPath: ':memory:',
            gcIntervalMs: 0,
          })
      ),
      (s) => Effect.sync(() => s.close())
    );

    const server = yield* Effect.acquireRelease(
      Effect.sync(
        () =>
          new DaemonServer({
            host: '127.0.0.1',
            port: 0,
            ...options,
            sqliteStore: store,
          })
      ),
      (s) => Effect.promise(() => s.close())
    );

    const info = yield* Effect.promise(() => server.start());
    return { server, info, baseUrl: `http://${info.host}:${info.port}` };
  });

const acquireWs = (url: string) =>
  Effect.acquireRelease(
    Effect.promise(() => openWs(url)),
    (ws) =>
      Effect.promise(
        () =>
          new Promise<void>((resolve) => {
            if (ws.readyState === WebSocket.CLOSED) {
              resolve();
              return;
            }
            ws.once('close', () => resolve());
            ws.close();
          })
      )
  );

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
  it.live('serves /health unauthenticated and enforces bearer token on /api/shutdown', () =>
    Effect.scoped(
      Effect.gen(function* () {
        const homeDir = makeTempDir();
        const shutdownRequested = yield* Deferred.make<void>();
        const { info, baseUrl } = yield* acquireDaemonServer({
          token: 'secret-test-token',
          homeDir,
          onShutdownRequested: () => {
            Effect.runFork(Deferred.succeed(shutdownRequested, undefined));
          },
        });

        const healthRes = yield* Effect.promise(() => fetch(`${baseUrl}/health`));
        expect(healthRes.status).toBe(200);
        const health = (yield* Effect.promise(
          () => healthRes.json() as Promise<{ ok: boolean; activeClients: number }>
        ));
        expect(health.ok).toBe(true);
        expect(health.activeClients).toBe(0);

        // Legacy HTTP config route is removed (replaced by WS config/update).
        const removedConfigRes = yield* Effect.promise(() => fetch(`${baseUrl}/api/config`));
        expect(removedConfigRes.status).toBe(404);

        const unauthShutdown = yield* Effect.promise(() =>
          fetch(`${baseUrl}/api/shutdown`, { method: 'POST' })
        );
        expect(unauthShutdown.status).toBe(401);

        const authHeaders = {
          Authorization: `Bearer ${info.token}`,
          'Content-Type': 'application/json',
        };

        const notFoundRes = yield* Effect.promise(() =>
          fetch(`${baseUrl}/api/unknown`, { headers: authHeaders })
        );
        expect(notFoundRes.status).toBe(404);

        const shutdownRes = yield* Effect.promise(() =>
          fetch(`${baseUrl}/api/shutdown`, {
            method: 'POST',
            headers: authHeaders,
          })
        );
        expect(shutdownRes.status).toBe(200);
        yield* Deferred.await(shutdownRequested).pipe(Effect.timeout('2 seconds'));
      })
    )
  );

  it.live('rejects unauthorized WS connections and handles config/update RPC', () =>
    Effect.scoped(
      Effect.gen(function* () {
        const homeDir = makeTempDir();
        const { info } = yield* acquireDaemonServer({
          token: 'ws-secret',
          homeDir,
        });

        const rejected = yield* Effect.promise(
          () =>
            new Promise<number | undefined>((resolve) => {
              const ws = new WebSocket(`ws://${info.host}:${info.port}/ws?token=wrong`);
              ws.on('unexpected-response', (_req, res) => {
                resolve(res.statusCode);
              });
              ws.on('error', () => {});
            })
        );
        expect(rejected).toBe(401);

        const ws = yield* acquireWs(`ws://${info.host}:${info.port}/ws?token=${info.token}`);
        const res = yield* Effect.promise(() =>
          wsRpc<{ config: { defaultEffort: string } }>(ws, 'config/update', {
            patch: { defaultEffort: 'high' },
          })
        );
        expect(res.ok).toBe(true);
        expect(res.data.config.defaultEffort).toBe('high');
      })
    )
  );

  it.live('falls back to an ephemeral port when the requested port is in use', () =>
    Effect.scoped(
      Effect.gen(function* () {
        const homeDir = makeTempDir();
        const first = yield* acquireDaemonServer({ homeDir });
        const second = yield* acquireDaemonServer({ port: first.info.port, homeDir });
        expect(second.info.port).toBeGreaterThan(0);
        expect(second.info.port).not.toBe(first.info.port);
      })
    )
  );

  it.live('serves dashboard HTML and handles dashboard/keepalive operations over WS RPC', () =>
    Effect.scoped(
      Effect.gen(function* () {
        const homeDir = makeTempDir();
        const { info, baseUrl } = yield* acquireDaemonServer({ homeDir });

        const htmlRes = yield* Effect.promise(() => fetch(`${baseUrl}/dashboard`));
        expect(htmlRes.status).toBe(200);
        expect(htmlRes.headers.get('content-type')).toContain('text/html');
        expect(yield* Effect.promise(() => htmlRes.text())).toContain('<title>Dune</title>');

        const ws = yield* acquireWs(`ws://${info.host}:${info.port}/ws`);

        const apiRes = yield* Effect.promise(() =>
          wsRpc<{
            daemon: { port: number; workspaceCount: number; globalKeepalivePaused: boolean };
            keepaliveConfig: {
              enabledAgents: string[];
              intervalSeconds: number;
              maxDurationMinutes: number;
            };
            range: string;
            todayUsage: { inputTokens: number; outputTokens: number; cacheReadTokens: number };
            usageHistory: unknown[];
            periodUsage: { inputTokens: number; outputTokens: number; cacheReadTokens: number };
            periodSeries: unknown[];
            previousPeriodTotal: number;
            previousPeriodLabel: string;
            sessions: unknown[];
            archivedSessions: unknown[];
          }>(ws, 'dashboard/get', {})
        );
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

        const weekRes = yield* Effect.promise(() =>
          wsRpc<{
            range: string;
            periodSeries: unknown[];
            previousPeriodLabel: string;
          }>(ws, 'dashboard/get', { range: 'week' })
        );
        expect(weekRes.ok).toBe(true);
        expect(weekRes.data.range).toBe('week');
        expect(weekRes.data.periodSeries).toHaveLength(7);
        expect(weekRes.data.previousPeriodLabel).toBe('vs last week');

        const monthRes = yield* Effect.promise(() =>
          wsRpc<{
            range: string;
            periodSeries: unknown[];
            previousPeriodLabel: string;
          }>(ws, 'dashboard/get', { range: 'month' })
        );
        expect(monthRes.ok).toBe(true);
        expect(monthRes.data.range).toBe('month');
        expect(monthRes.data.periodSeries.length).toBeGreaterThanOrEqual(28);
        expect(monthRes.data.previousPeriodLabel).toBe('vs last month');

        const pauseRes = yield* Effect.promise(() =>
          wsRpc(ws, 'keepalive/togglePause', { paused: true })
        );
        expect(pauseRes.ok).toBe(true);
        expect(pauseRes.data).toEqual({ paused: true });

        const bulkRes = yield* Effect.promise(() =>
          wsRpc(ws, 'keepalive/bulk', { enabled: false })
        );
        expect(bulkRes.ok).toBe(true);
        expect(bulkRes.data).toEqual({ ok: true, enabled: false, updatedCount: 0 });

        const cfgPatchRes = yield* Effect.promise(() =>
          wsRpc(ws, 'dashboard/updateConfig', {
            keepaliveAgents: ['agy', 'pi'],
            keepaliveIntervalSeconds: 180,
            keepaliveMaxDurationMinutes: 90,
          })
        );
        expect(cfgPatchRes.ok).toBe(true);
        expect(cfgPatchRes.data).toEqual({
          ok: true,
          keepaliveConfig: {
            enabledAgents: ['agy', 'pi'],
            intervalSeconds: 180,
            maxDurationMinutes: 90,
            maxConcurrent: 5,
          },
        });

        const okToggle = yield* Effect.promise(() =>
          wsRpc(ws, 'keepalive/session', {
            workspaceKey: '/repo-test',
            agentId: 'agy',
            sessionId: 'sess-1',
            enabled: false,
          })
        );
        expect(okToggle.ok).toBe(true);
        expect(okToggle.data).toEqual({ ok: true, enabled: false });

        // Removed legacy HTTP business endpoints return 404.
        const cfgRemoved = yield* Effect.promise(() => fetch(`${baseUrl}/api/config`));
        expect(cfgRemoved.status).toBe(404);
        const dashRemoved = yield* Effect.promise(() => fetch(`${baseUrl}/api/dashboard`));
        expect(dashRemoved.status).toBe(404);
      })
    )
  );

  it.live('includes resumed open sessions in /api/dashboard even before a new prompt', () =>
    Effect.scoped(
      Effect.gen(function* () {
        const homeDir = makeTempDir();
        const workspaceDir = makeTempDir();
        const { info } = yield* acquireDaemonServer({
          token: 'ws-open-test',
          homeDir,
        });

        const ws = yield* acquireWs(`ws://${info.host}:${info.port}/ws?token=${info.token}`);
        const initAck = yield* Effect.promise(() =>
          wsRpc(ws, 'git/branch', { cwd: workspaceDir })
        );
        expect(initAck.ok).toBe(true);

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

        yield* Effect.promise(() =>
          waitUntil(async () => {
            const res = await wsRpc<{ sessions: Array<{ sessionId: string }> }>(
              ws,
              'dashboard/get',
              {}
            );
            return res.ok && res.data.sessions.some((s) => s.sessionId === 'resumed-sess-1');
          })
        );

        const apiRes = yield* Effect.promise(() =>
          wsRpc<{
            sessions: Array<{
              sessionId: string;
              isOpen: boolean;
              hasActivity: boolean;
              replyState: string;
              unreadCount: number;
              needsAttention: boolean;
            }>;
          }>(ws, 'dashboard/get', {})
        );
        expect(apiRes.ok).toBe(true);
        expect(apiRes.data.sessions).toHaveLength(1);
        expect(apiRes.data.sessions[0]).toMatchObject({
          sessionId: 'resumed-sess-1',
          isOpen: true,
          hasActivity: false,
          replyState: 'idle',
          unreadCount: 2,
          needsAttention: true,
        });
      })
    )
  );

  it.live(
    'resolves reported costUsd first, falls back to models.dev estimate, and nulls unmatched models',
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const homeDir = makeTempDir();
          const workspaceDir = makeTempDir();
          const fetchMock: typeof fetch = async () =>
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
            );
          const t0 = Date.now();
          const modelPricing = new ModelPricingService({ homeDir, fetchImpl: fetchMock });
          expect(yield* Effect.promise(() => modelPricing.refreshNow(t0))).toBe(true);

          const { server, info } = yield* acquireDaemonServer({
            token: 'pricing-test',
            homeDir,
            modelPricing,
          });

          const ws = yield* acquireWs(`ws://${info.host}:${info.port}/ws?token=${info.token}`);
          const initAck = yield* Effect.promise(() =>
            wsRpc(ws, 'git/branch', { cwd: workspaceDir })
          );
          expect(initAck.ok).toBe(true);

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

          runtime.getSessionConfig = (_agent, id) => {
            if (id === 'sess-unknown') {
              return {
                modelId: 'unknown-xyz',
                modelName: 'Unknown',
                effortId: null,
                effortLabel: null,
              };
            }
            return {
              modelId: 'claude-sonnet-4',
              modelName: 'Claude Sonnet 4',
              effortId: null,
              effortLabel: null,
            };
          };
          runtime.getSessionUsage = (_agent, id) => {
            if (id === 'sess-reported') {
              return { usedTokens: 100, contextWindow: 1000, costUsd: 9.87 };
            }
            return { usedTokens: 100, contextWindow: 1000 };
          };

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
          yield* Effect.promise(() =>
            waitUntil(async () => {
              const res = await wsRpc<{ sessions: Array<{ sessionId: string }> }>(
                ws,
                'dashboard/get',
                {}
              );
              return res.ok && res.data.sessions.length >= 3;
            })
          );

          const apiRes = yield* Effect.promise(() =>
            wsRpc<{
              pricingUpdatedAt: number | null;
              sessions: Array<{
                sessionId: string;
                costUsd: number | null;
                costSource: 'reported' | 'estimated' | null;
                estimatedCacheSavedUsd: number | null;
              }>;
            }>(ws, 'dashboard/get', {})
          );
          expect(apiRes.ok).toBe(true);
          expect(apiRes.data.pricingUpdatedAt).toBe(t0);
          const byId = new Map(apiRes.data.sessions.map((s) => [s.sessionId, s]));

          expect(byId.get('sess-reported')).toMatchObject({
            costUsd: 9.87,
            costSource: 'reported',
          });
          expect(byId.get('sess-reported')?.estimatedCacheSavedUsd).toBeCloseTo(2.7, 6);

          expect(byId.get('sess-estimated')?.costSource).toBe('estimated');
          expect(byId.get('sess-estimated')?.costUsd).toBeCloseTo(3.3, 6);
          expect(byId.get('sess-estimated')?.estimatedCacheSavedUsd).toBeCloseTo(2.7, 6);

          expect(byId.get('sess-unknown')).toMatchObject({
            costUsd: null,
            costSource: null,
            estimatedCacheSavedUsd: null,
          });
        })
      )
  );

  it.live('omits empty loaded New Thread sessions from /api/dashboard active sessions', () =>
    Effect.scoped(
      Effect.gen(function* () {
        const homeDir = makeTempDir();
        const workspaceDir = makeTempDir();
        const { server, info } = yield* acquireDaemonServer({
          token: 'ws-empty-test',
          homeDir,
        });

        const ws = yield* acquireWs(`ws://${info.host}:${info.port}/ws?token=${info.token}`);
        const initAck = yield* Effect.promise(() =>
          wsRpc(ws, 'git/branch', { cwd: workspaceDir })
        );
        expect(initAck.ok).toBe(true);

        const wm = (
          server as unknown as {
            workspaceManager: {
              list: () => Array<{
                getRuntime: (agentId: 'agy') => {
                  store: {
                    ensureSession: (id: string) => void;
                  };
                };
              }>;
            };
          }
        ).workspaceManager;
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

        const workspaceKey = normalizeWorkspacePath(workspaceDir);
        yield* Effect.promise(() =>
          waitUntil(
            () => server.getActiveSubscriberCount(workspaceKey, 'agy', 'empty-new-thread') >= 1
          )
        );

        const apiRes = yield* Effect.promise(() =>
          wsRpc<{ sessions: Array<{ sessionId: string }> }>(ws, 'dashboard/get', {})
        );
        expect(apiRes.ok).toBe(true);
        expect(apiRes.data.sessions).toHaveLength(0);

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

        yield* Effect.promise(() =>
          waitUntil(
            () =>
              server.getActiveSubscriberCount(workspaceKey, 'agy', 'empty-untracked-thread') >= 1
          )
        );

        const apiRes2 = yield* Effect.promise(() =>
          wsRpc<{ sessions: Array<{ sessionId: string }> }>(ws, 'dashboard/get', {})
        );
        expect(apiRes2.ok).toBe(true);
        expect(apiRes2.data.sessions).toHaveLength(0);
      })
    )
  );

  it.live(
    'decouples keepalive from non-tab subscriptions, enforces global LRU cap, and exits on vscode-tab close',
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const homeDir = makeTempDir();
          const wsDirA = makeTempDir();
          const wsDirB = makeTempDir();
          const { server, info } = yield* acquireDaemonServer({
            token: 'ws-keepalive-lru-test',
            homeDir,
          });

          const ws = yield* acquireWs(`ws://${info.host}:${info.port}/ws?token=${info.token}`);
          yield* Effect.promise(() => wsRpc(ws, 'git/branch', { cwd: wsDirA }));
          yield* Effect.promise(() => wsRpc(ws, 'git/branch', { cwd: wsDirB }));

          const wm = (
            server as unknown as {
              workspaceManager: {
                get: (cwd: string) => {
                  workspaceKey: string;
                  keepalive: {
                    recordUserPrompt: (
                      agentId: 'agy',
                      sessionId: string,
                      title: string,
                      now?: number
                    ) => void;
                    recordTurnFinished: (agentId: 'agy', sessionId: string, now?: number) => void;
                    listSessions: () => Array<{ sessionId: string }>;
                  };
                };
              };
              enforceGlobalKeepaliveLimit: () => void;
            }
          ).workspaceManager;

          const runtimeA = wm.get(wsDirA)!;
          const runtimeB = wm.get(wsDirB)!;

          // Seed 6 active sessions across 2 workspaces (default maxConcurrent = 5).
          for (let i = 1; i <= 3; i += 1) {
            runtimeA.keepalive.recordUserPrompt('agy', `a-${i}`, `A${i}`, i * 1_000);
            runtimeA.keepalive.recordTurnFinished('agy', `a-${i}`, i * 1_000 + 100);
          }
          for (let i = 1; i <= 3; i += 1) {
            runtimeB.keepalive.recordUserPrompt('agy', `b-${i}`, `B${i}`, (i + 3) * 1_000);
            runtimeB.keepalive.recordTurnFinished('agy', `b-${i}`, (i + 3) * 1_000 + 100);
          }

          // Enforce LRU cap via tick -> oldest session (a-1) is evicted, 5 remain.
          yield* Effect.promise(() => server.runKeepaliveTick());
          expect(runtimeA.keepalive.listSessions().map((s) => s.sessionId)).toEqual(['a-2', 'a-3']);
          expect(runtimeB.keepalive.listSessions().map((s) => s.sessionId)).toEqual([
            'b-1',
            'b-2',
            'b-3',
          ]);

          // Switching a single nsh panel subscription does NOT drop keepalive for a-2.
          ws.send(
            JSON.stringify({
              type: 'subscribe',
              clientPanelId: 'nsh-main',
              cwd: wsDirA,
              agentId: 'agy',
              sessionId: 'a-2',
            })
          );
          ws.send(
            JSON.stringify({
              type: 'subscribe',
              clientPanelId: 'nsh-main',
              cwd: wsDirB,
              agentId: 'agy',
              sessionId: 'b-1',
            })
          );
          yield* Effect.promise(() =>
            waitUntil(() => server.getActiveSubscriberCount(runtimeB.workspaceKey, 'agy', 'b-1') === 1)
          );
          expect(runtimeA.keepalive.listSessions().map((s) => s.sessionId)).toEqual(['a-2', 'a-3']);

          // Closing a vscode-tab panel removes keepalive when no other panel is subscribed.
          ws.send(
            JSON.stringify({
              type: 'subscribe',
              clientPanelId: 'vscode-tab-1234',
              cwd: wsDirA,
              agentId: 'agy',
              sessionId: 'a-3',
            })
          );
          yield* Effect.promise(() =>
            waitUntil(() => server.getActiveSubscriberCount(runtimeA.workspaceKey, 'agy', 'a-3') === 1)
          );
          ws.send(
            JSON.stringify({
              type: 'unsubscribe',
              clientPanelId: 'vscode-tab-1234',
            })
          );
          yield* Effect.promise(() =>
            waitUntil(() => server.getActiveSubscriberCount(runtimeA.workspaceKey, 'agy', 'a-3') === 0)
          );
          expect(runtimeA.keepalive.listSessions().map((s) => s.sessionId)).toEqual(['a-2']);
        })
      )
  );
});
