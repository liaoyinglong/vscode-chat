import { Context, Effect, Layer } from 'effect';
import { SqliteStoreService } from './sqliteStore.js';
import {
  WorkspaceRuntimeManager,
  type WorkspaceRuntime,
  type WorkspaceRuntimeManagerOptions,
} from './workspaceRuntime.js';

export interface WorkspaceRuntimeManagerServiceApi {
  readonly manager: WorkspaceRuntimeManager;
  readonly getOrCreate: (cwd: string) => Effect.Effect<WorkspaceRuntime>;
  readonly list: Effect.Effect<WorkspaceRuntime[]>;
  readonly disposeAll: Effect.Effect<void>;
}

export class WorkspaceRuntimeManagerService extends Context.Service<
  WorkspaceRuntimeManagerService,
  WorkspaceRuntimeManagerServiceApi
>()('duneagent/WorkspaceRuntimeManagerService') {}

/**
 * Provides a `Scope`-managed `WorkspaceRuntimeManager` wired to the injected
 * `SqliteStoreService` (enabling `:memory:` SQLite integration tests).
 */
export function makeWorkspaceRuntimeManagerLayer(
  options: Omit<WorkspaceRuntimeManagerOptions, 'sqliteStore'>
): Layer.Layer<WorkspaceRuntimeManagerService, never, SqliteStoreService> {
  return Layer.effect(
    WorkspaceRuntimeManagerService,
    Effect.gen(function* () {
      const sqliteStore = yield* SqliteStoreService;
      const manager = yield* Effect.acquireRelease(
        Effect.sync(() => new WorkspaceRuntimeManager({ ...options, sqliteStore })),
        (m) => Effect.sync(() => m.disposeAll())
      );

      return {
        manager,
        getOrCreate: (cwd) => Effect.sync(() => manager.getOrCreate(cwd)),
        list: Effect.sync(() => manager.list()),
        disposeAll: Effect.sync(() => manager.disposeAll()),
      };
    })
  );
}
