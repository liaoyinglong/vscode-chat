/**
 * Lightweight, non-server daemon client entry point for `apps/vscode`.
 *
 * Strictly excludes `@effect/platform-node`, `node:sqlite`, HTTP/WS server code,
 * and daemon runtime orchestration so the VS Code Extension Host bundle stays
 * compatible with Electron Node runtimes.
 */
export {
  DEFAULT_DAEMON_CONFIG,
  getDaemonConfigPath,
  getDaemonHomeDir,
  getDaemonStatePath,
  loadDaemonConfig,
  normalizeWorkspacePath,
  saveDaemonConfig,
  type DaemonConfig,
  type LastUsedAgentConfig,
  type WorkspacePersistedState,
} from './config.js';
export {
  ensureDaemonRunning,
  getRunningDaemon,
  requestDaemonShutdown,
  type SpawnDaemonOptions,
} from './lifecycle.js';

export type QuotaGroupKey = 'gemini' | 'claude_gpt';

export function resolveQuotaGroupKey(modelId?: string): QuotaGroupKey {
  const normalized = (modelId ?? '').toLowerCase();
  if (normalized.includes('claude') || normalized.includes('gpt') || normalized.includes('oss')) {
    return 'claude_gpt';
  }
  return 'gemini';
}
