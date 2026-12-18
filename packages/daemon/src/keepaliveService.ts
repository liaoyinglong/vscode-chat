import { Clock, Context, Effect, Fiber, Layer, Ref, Schedule, type Scope } from 'effect';
import { KeepaliveManager, type KeepaliveConfig } from './keepalive.js';

export interface KeepaliveServiceApi {
  readonly manager: KeepaliveManager;
  readonly getConfig: Effect.Effect<KeepaliveConfig>;
  readonly updateConfig: (patch: Partial<KeepaliveConfig>) => Effect.Effect<KeepaliveConfig>;
  readonly isPaused: Effect.Effect<boolean>;
  readonly setPaused: (paused: boolean) => Effect.Effect<void>;
  readonly startScheduler: (options: {
    readonly tickIntervalMs: number;
    readonly onTick: (nowMs: number) => Effect.Effect<void>;
  }) => Effect.Effect<Fiber.Fiber<void, never>, never, Scope.Scope>;
  readonly getTickCount: Effect.Effect<number>;
}

export class KeepaliveService extends Context.Service<KeepaliveService, KeepaliveServiceApi>()(
  'duneagent/KeepaliveService'
) {}

/**
 * Effect-native keepalive scheduler built on `Ref`, `Clock`, `Schedule`, and
 * `Scope` so tests can drive ticks deterministically with `TestClock`.
 */
export function makeKeepaliveLayer(
  initialConfig: Partial<KeepaliveConfig> = {}
): Layer.Layer<KeepaliveService> {
  return Layer.effect(
    KeepaliveService,
    Effect.gen(function* () {
      const manager = new KeepaliveManager(initialConfig);
      const tickCountRef = yield* Ref.make(0);

      const getConfig = Effect.sync(() => manager.getConfig());
      const updateConfig = (patch: Partial<KeepaliveConfig>) =>
        Effect.sync(() => {
          manager.updateConfig(patch);
          return manager.getConfig();
        });
      const isPaused = Effect.sync(() => manager.isPaused());
      const setPaused = (paused: boolean) => Effect.sync(() => manager.setPaused(paused));
      const getTickCount = Ref.get(tickCountRef);

      const startScheduler = (options: {
        readonly tickIntervalMs: number;
        readonly onTick: (nowMs: number) => Effect.Effect<void>;
      }) =>
        Effect.repeat(
          Effect.gen(function* () {
            const nowMs = yield* Clock.currentTimeMillis;
            yield* Ref.update(tickCountRef, (n) => n + 1);
            yield* options.onTick(nowMs);
          }),
          Schedule.spaced(`${Math.max(1, options.tickIntervalMs)} millis`)
        ).pipe(Effect.asVoid, Effect.forkScoped);

      return {
        manager,
        getConfig,
        updateConfig,
        isPaused,
        setPaused,
        startScheduler,
        getTickCount,
      };
    })
  );
}
