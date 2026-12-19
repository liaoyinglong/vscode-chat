import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from '@effect/vitest';
import { Deferred, Effect, Fiber, Layer } from 'effect';
import { TestClock } from 'effect/testing';
import { makeDaemonMainLayer, runDaemonWithSignal } from '../src/mainRuntime.js';
import { makeMemoryLoggerLayer, type DaemonLogEntry } from '../src/telemetry.js';
import { WsGatewayService } from '../src/wsGateway.js';
import { WebSocket } from '@effect/platform-node/NodeWS';
import type { StartedDaemonInfo } from '../src/server.js';
import { waitUntil } from './helpers/fakeBackend.js';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'duneagent-main-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Effect MainLive production runtime', () => {
  it('boots DaemonServer on MainLive (:memory: SQLite + memory logger) and shuts down cleanly via Deferred', async () => {
    const dir = createTempDir();
    const memLog = makeMemoryLoggerLayer();
    const layer = Layer.mergeAll(
      memLog.layer,
      makeDaemonMainLayer({ homeDir: dir, dbPath: ':memory:', useFileLogger: false })
    );

    const program = Effect.scoped(
      Effect.gen(function* () {
        const started = yield* Deferred.make<StartedDaemonInfo>();
        const shutdown = yield* Deferred.make<string>();

        const fiber = yield* runDaemonWithSignal(
          {
            host: '127.0.0.1',
            port: 0,
            homeDir: dir,
            token: 'tok-main',
            writeStateFile: false,
            onStarted: (info) => {
              Effect.runFork(Deferred.succeed(started, info));
            },
          },
          shutdown
        ).pipe(Effect.forkScoped);

        const info = yield* Deferred.await(started);
        const health = yield* Effect.promise(() =>
          fetch(`http://${info.host}:${info.port}/health`).then((r) => r.json())
        );
        expect((health as { ok: boolean }).ok).toBe(true);

        yield* Deferred.succeed(shutdown, 'test');
        yield* Fiber.join(fiber);
      })
    ).pipe(Effect.provide(layer));

    await Effect.runPromise(program);

    expect(
      memLog.entries.some((e) => e.message.includes('Daemon running on Effect MainLive'))
    ).toBe(true);
    expect(
      memLog.entries.some((e) => e.message.includes('Shutting down daemon (test)'))
    ).toBe(true);
  });

  it('writes NDJSON logs to daemon.log and flushes on Scope close', async () => {
    const dir = createTempDir();
    const layer = makeDaemonMainLayer({ homeDir: dir, dbPath: ':memory:', useFileLogger: true });

    const program = Effect.scoped(
      Effect.gen(function* () {
        const started = yield* Deferred.make<StartedDaemonInfo>();
        const shutdown = yield* Deferred.make<string>();

        const fiber = yield* runDaemonWithSignal(
          {
            host: '127.0.0.1',
            port: 0,
            homeDir: dir,
            token: 'tok-main-log',
            writeStateFile: false,
            onStarted: (info) => {
              Effect.runFork(Deferred.succeed(started, info));
            },
          },
          shutdown
        ).pipe(Effect.forkScoped);

        yield* Deferred.await(started);
        yield* Deferred.succeed(shutdown, 'file-log-test');
        yield* Fiber.join(fiber);
      })
    ).pipe(Effect.provide(layer));

    await Effect.runPromise(program);

    const logPath = path.join(dir, 'daemon.log');
    expect(fs.existsSync(logPath)).toBe(true);
    const lines = fs
      .readFileSync(logPath, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as DaemonLogEntry);
    expect(lines.some((e) => e.message.includes('Daemon running on Effect MainLive'))).toBe(true);
    expect(lines.some((e) => e.message.includes('Shutting down daemon (file-log-test)'))).toBe(
      true
    );
  });

  it.effect('runs keepalive scheduler ticks on MainLive and stops them on Scope close', () => {
    const dir = createTempDir();
    const layer = makeDaemonMainLayer({ homeDir: dir, dbPath: ':memory:', useFileLogger: false });

    let ticks = 0;
    let ticksAfterClose = 0;
    let closed = false;

    return Effect.gen(function* () {
      yield* Effect.scoped(
        Effect.gen(function* () {
          const started = yield* Deferred.make<StartedDaemonInfo>();
          const shutdown = yield* Deferred.make<string>();

          const fiber = yield* runDaemonWithSignal(
            {
              host: '127.0.0.1',
              port: 0,
              homeDir: dir,
              token: 'tok-keepalive',
              keepaliveTickMs: 25,
              onKeepaliveTick: () => {
                if (closed) {
                  ticksAfterClose += 1;
                  return;
                }
                ticks += 1;
              },
              writeStateFile: false,
              onStarted: (info) => {
                Effect.runFork(Deferred.succeed(started, info));
              },
            },
            shutdown
          ).pipe(Effect.forkScoped);

          yield* Deferred.await(started);
          yield* TestClock.adjust('100 millis');
          expect(ticks).toBeGreaterThanOrEqual(2);

          yield* Deferred.succeed(shutdown, 'keepalive-stop-test');
          yield* Fiber.join(fiber);
        })
      );

      closed = true;
      yield* TestClock.adjust('200 millis');
      expect(ticksAfterClose).toBe(0);
    }).pipe(Effect.provide(layer));
  });

  it.live('tracks live WebSocket client and subscription stats in WsGatewayService', () => {
    const dir = createTempDir();
    const layer = makeDaemonMainLayer({ homeDir: dir, dbPath: ':memory:', useFileLogger: false });

    return Effect.scoped(
      Effect.gen(function* () {
        const wsGateway = yield* WsGatewayService;
        const started = yield* Deferred.make<StartedDaemonInfo>();
        const shutdown = yield* Deferred.make<string>();

        const fiber = yield* runDaemonWithSignal(
          {
            host: '127.0.0.1',
            port: 0,
            homeDir: dir,
            token: 'tok-gateway',
            writeStateFile: false,
            onStarted: (info) => {
              Effect.runFork(Deferred.succeed(started, info));
            },
          },
          shutdown
        ).pipe(Effect.forkScoped);

        const info = yield* Deferred.await(started);
        const ws = new WebSocket(`ws://${info.host}:${info.port}/ws`);
        yield* Effect.promise(
          () =>
            new Promise<void>((resolve, reject) => {
              ws.once('open', () => resolve());
              ws.once('error', reject);
            })
        );

        ws.send(
          JSON.stringify({
            type: 'subscribe',
            clientPanelId: 'gw-panel',
            cwd: dir,
            agentId: 'agy',
            sessionId: null,
            unreadCount: 0,
          })
        );
        yield* Effect.promise(() =>
          waitUntil(async () => {
            const s = await Effect.runPromise(wsGateway.getStats);
            return s.activeClients === 1 && s.activeSubscriptions === 1;
          })
        );
        expect(yield* wsGateway.getStats).toEqual({ activeClients: 1, activeSubscriptions: 1 });

        const closed = new Promise<void>((resolve) => ws.once('close', () => resolve()));
        ws.close();
        yield* Effect.promise(() => closed);
        yield* Effect.promise(() =>
          waitUntil(async () => {
            const s = await Effect.runPromise(wsGateway.getStats);
            return s.activeClients === 0 && s.activeSubscriptions === 0;
          })
        );

        const afterCloseStats = yield* wsGateway.getStats;
        expect(afterCloseStats).toEqual({ activeClients: 0, activeSubscriptions: 0 });

        yield* Deferred.succeed(shutdown, 'gateway-test');
        yield* Fiber.join(fiber);
      })
    ).pipe(Effect.provide(layer));
  });
});
