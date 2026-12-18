import { Context, Effect, Layer } from 'effect';
import {
  DEFAULT_DAEMON_CONFIG,
  getDaemonConfigPath,
  getDaemonHomeDir,
  getDaemonStatePath,
  loadDaemonConfig,
  loadWorkspaceState,
  normalizeDaemonConfig,
  saveDaemonConfig,
  saveWorkspaceState,
  type DaemonConfig,
  type WorkspacePersistedState,
} from './config.js';
import { DaemonConfigError } from './errors.js';

export interface DaemonConfigServiceApi {
  readonly homeDir: string;
  readonly configPath: string;
  readonly statePath: string;
  readonly load: Effect.Effect<DaemonConfig, DaemonConfigError>;
  readonly save: (config: DaemonConfig) => Effect.Effect<void, DaemonConfigError>;
  readonly update: (
    patch: Partial<DaemonConfig>
  ) => Effect.Effect<DaemonConfig, DaemonConfigError>;
  readonly loadWorkspaceState: (
    cwd: string
  ) => Effect.Effect<WorkspacePersistedState, DaemonConfigError>;
  readonly saveWorkspaceState: (
    cwd: string,
    state: WorkspacePersistedState
  ) => Effect.Effect<void, DaemonConfigError>;
}

export class DaemonConfigService extends Context.Service<
  DaemonConfigService,
  DaemonConfigServiceApi
>()('duneagent/DaemonConfigService') {}

export function makeDaemonConfigLayer(
  options: { readonly homeDir?: string } = {}
): Layer.Layer<DaemonConfigService> {
  const homeDir = getDaemonHomeDir(options.homeDir);
  const configPath = getDaemonConfigPath(options.homeDir);
  const statePath = getDaemonStatePath(options.homeDir);

  const load = Effect.try({
    try: () => loadDaemonConfig(options.homeDir),
    catch: (cause) =>
      new DaemonConfigError({
        message: `Failed to load daemon config: ${cause instanceof Error ? cause.message : String(cause)}`,
        path: configPath,
        cause,
      }),
  });

  const save = (config: DaemonConfig) =>
    Effect.try({
      try: () => {
        saveDaemonConfig(config, options.homeDir);
      },
      catch: (cause) =>
        new DaemonConfigError({
          message: `Failed to save daemon config: ${cause instanceof Error ? cause.message : String(cause)}`,
          path: configPath,
          cause,
        }),
    });

  const update = (patch: Partial<DaemonConfig>) =>
    load.pipe(
      Effect.flatMap((current) => {
        const next = normalizeDaemonConfig({ ...DEFAULT_DAEMON_CONFIG, ...current, ...patch });
        return save(next).pipe(Effect.as(next));
      })
    );

  const loadWs = (cwd: string) =>
    Effect.try({
      try: () => loadWorkspaceState(cwd, options.homeDir),
      catch: (cause) =>
        new DaemonConfigError({
          message: `Failed to load workspace state: ${cause instanceof Error ? cause.message : String(cause)}`,
          path: homeDir,
          cause,
        }),
    });

  const saveWs = (cwd: string, state: WorkspacePersistedState) =>
    Effect.try({
      try: () => {
        saveWorkspaceState(cwd, state, options.homeDir);
      },
      catch: (cause) =>
        new DaemonConfigError({
          message: `Failed to save workspace state: ${cause instanceof Error ? cause.message : String(cause)}`,
          path: homeDir,
          cause,
        }),
    });

  return Layer.succeed(DaemonConfigService, {
    homeDir,
    configPath,
    statePath,
    load,
    save,
    update,
    loadWorkspaceState: loadWs,
    saveWorkspaceState: saveWs,
  });
}
