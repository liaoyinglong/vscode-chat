import type { AgentId } from '@vscode-chat/shared/protocol';
import { Deferred, Effect, Layer, Option, Scope } from 'effect';
import { AgentBackendFactoryService } from './agentBackend.js';
import { getDaemonHomeDir } from './config.js';
import { DaemonConfigService, makeDaemonConfigLayer } from './configService.js';
import { KeepaliveService, makeKeepaliveLayer } from './keepaliveService.js';
import { makeModelPricingLayer, ModelPricingServiceTag } from './modelPricingService.js';
import { removeDaemonState, writeDaemonState } from './lifecycle.js';
import { DAEMON_VERSION, DaemonServer, type StartedDaemonInfo } from './server.js';
import { makeSqliteStoreLayer, SqliteStoreService } from './sqliteStore.js';
import { makeDaemonFileLoggerLayer, withDaemonLogContext } from './telemetry.js';
import { makeWsGatewayLayer, WsGatewayService } from './wsGateway.js';

export interface DaemonMainOptions {
  readonly host: string;
  readonly port: number;
  readonly homeDir?: string;
  readonly token?: string;
  readonly dbPath?: string;
  readonly keepaliveTickMs?: number;
  readonly onKeepaliveTick?: () => void;
  readonly createBackend?: import('./workspaceRuntime.js').AgentBackendCreator;
  readonly writeStateFile?: boolean;
  readonly onStarted?: (info: StartedDaemonInfo) => void;
}

export type DaemonMainServices =
  | DaemonConfigService
  | SqliteStoreService
  | ModelPricingServiceTag
  | KeepaliveService
  | WsGatewayService;

/**
 * Composes the production Effect `MainLive` layer for `duneagent`:
 * - `makeDaemonFileLoggerLayer`: single-writer async NDJSON logger + Windows-safe rotation
 * - `makeDaemonConfigLayer`: config load/save service
 * - `makeSqliteStoreLayer`: `Scope`-managed SQLite + `Schedule`-driven GC (no `setInterval`)
 * - `makeModelPricingLayer`: model pricing service
 * - `makeKeepaliveLayer`: `Schedule`-driven keepalive tick scheduler (no `setInterval`)
 * - `makeWsGatewayLayer`: `Ref` + `PubSub` WS gateway state
 */
export function makeDaemonMainLayer(options: {
  readonly homeDir?: string;
  readonly dbPath?: string;
  readonly useFileLogger?: boolean;
}): Layer.Layer<DaemonMainServices> {
  const homeDir = getDaemonHomeDir(options.homeDir);
  const core = Layer.mergeAll(
    makeDaemonConfigLayer({ homeDir }),
    makeSqliteStoreLayer({ homeDir, dbPath: options.dbPath }),
    makeModelPricingLayer({ homeDir }),
    makeKeepaliveLayer(),
    makeWsGatewayLayer()
  );

  if (options.useFileLogger === false) {
    return core;
  }

  return Layer.mergeAll(makeDaemonFileLoggerLayer({ homeDir }), core);
}

/**
 * Starts `DaemonServer` inside an Effect `Scope` wired to `DaemonMainServices`
 * and waits until `shutdownSignal` completes (via `/api/shutdown`, `SIGINT`,
 * `SIGTERM`, or caller-controlled `Deferred` in tests).
 */
export function runDaemonWithSignal(
  options: DaemonMainOptions,
  shutdownSignal: Deferred.Deferred<string>
): Effect.Effect<StartedDaemonInfo, Error, DaemonMainServices | Scope.Scope> {
  return Effect.gen(function* () {
    const configService = yield* DaemonConfigService;
    const sqliteStore = yield* SqliteStoreService;
    const modelPricing = yield* ModelPricingServiceTag;
    const keepaliveService = yield* KeepaliveService;
    const wsGateway = yield* WsGatewayService;
    const backendFactoryOpt = yield* Effect.serviceOption(AgentBackendFactoryService);
    const runtimeScope = yield* Scope.Scope;
    const homeDir = configService.homeDir;

    const createBackend =
      options.createBackend ??
      (Option.isSome(backendFactoryOpt)
        ? (
            agentId: AgentId,
            opts: { cwd: string; command: string; onLog: (msg: string) => void }
          ) =>
            Effect.runSync(
              Scope.provide(runtimeScope)(
                backendFactoryOpt.value.create(agentId, {
                  cwd: opts.cwd,
                  command: opts.command,
                })
              )
            ).backend
        : undefined);

    const services = yield* Effect.context<DaemonMainServices>();
    const log = (msg: string) => {
      Effect.runFork(
        withDaemonLogContext(Effect.logInfo(msg), { component: 'daemon' }).pipe(
          Effect.provide(services)
        )
      );
    };

    const server = new DaemonServer({
      host: options.host,
      port: options.port,
      homeDir,
      token: options.token,
      sqliteStore,
      modelPricing,
      wsGateway,
      createBackend,
      externalKeepaliveScheduler: true,
      log,
      onShutdownRequested: () => {
        Effect.runFork(Deferred.succeed(shutdownSignal, 'http'));
      },
    });

    yield* Effect.addFinalizer(() =>
      Effect.gen(function* () {
        if (options.writeStateFile !== false) {
          yield* Effect.sync(() => removeDaemonState(homeDir, process.pid));
        }
        yield* Effect.promise(() => server.close());
      })
    );

    const info = yield* Effect.tryPromise({
      try: () => server.start(),
      catch: (err) => (err instanceof Error ? err : new Error(String(err))),
    });

    if (options.writeStateFile !== false) {
      yield* Effect.sync(() =>
        writeDaemonState(
          {
            pid: process.pid,
            host: info.host,
            port: info.port,
            token: info.token,
            startedAt: Date.now(),
            version: DAEMON_VERSION,
          },
          homeDir
        )
      );
    }

    yield* keepaliveService.startScheduler({
      tickIntervalMs: options.keepaliveTickMs ?? 10_000,
      onTick: () => {
        options.onKeepaliveTick?.();
        return Effect.promise(() => server.runKeepaliveTick()).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning(`keepalive tick failed: ${String(cause)}`)
          )
        );
      },
    });

    yield* withDaemonLogContext(
      Effect.logInfo(`Daemon running on Effect MainLive at http://${info.host}:${info.port}`),
      { component: 'daemon', pid: process.pid }
    );

    options.onStarted?.(info);

    const reason = yield* Deferred.await(shutdownSignal);
    yield* withDaemonLogContext(Effect.logInfo(`Shutting down daemon (${reason})...`), {
      component: 'daemon',
      reason,
    });

    return info;
  });
}

/**
 * Production entry point used by `duneagent daemon start --foreground`.
 */
export async function runDaemonForegroundEffect(options: DaemonMainOptions): Promise<void> {
  const homeDir = getDaemonHomeDir(options.homeDir);
  const mainLayer = makeDaemonMainLayer({ homeDir, dbPath: options.dbPath, useFileLogger: true });

  const program = Effect.scoped(
    Effect.gen(function* () {
      const shutdownSignal = yield* Deferred.make<string>();

      const onSigInt = () => {
        Effect.runFork(Deferred.succeed(shutdownSignal, 'SIGINT'));
      };
      const onSigTerm = () => {
        Effect.runFork(Deferred.succeed(shutdownSignal, 'SIGTERM'));
      };
      const onExit = () => {
        if (options.writeStateFile !== false) {
          removeDaemonState(homeDir, process.pid);
        }
      };

      process.on('SIGINT', onSigInt);
      process.on('SIGTERM', onSigTerm);
      process.on('exit', onExit);

      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          process.off('SIGINT', onSigInt);
          process.off('SIGTERM', onSigTerm);
          process.off('exit', onExit);
        })
      );

      yield* runDaemonWithSignal(options, shutdownSignal);
    })
  ).pipe(Effect.provide(mainLayer));

  await Effect.runPromise(program);
}
