import fs from 'node:fs';
import path from 'node:path';
import { Context, Effect, Layer } from 'effect';
import { AGENT_IDS, type AgentId, type ModelOptionItem, type SessionConfigState } from '@vscode-chat/shared';
import { getDaemonHomeDir } from './config.js';

export interface CachedAgentModelConfig {
  availableModels: ModelOptionItem[];
  availableEfforts: ModelOptionItem[];
  modelConfigId?: string;
  effortConfigId?: string;
  defaultModelId?: string;
  defaultModelName?: string;
  defaultEffortId?: string;
  defaultEffortLabel?: string;
  updatedAt: number;
}

interface ModelConfigCacheFile {
  agents: Partial<Record<AgentId, CachedAgentModelConfig>>;
}

const CACHE_FILENAME = 'model-config-cache.json';

function getCachePath(homeDir?: string): string {
  return path.join(getDaemonHomeDir(homeDir), CACHE_FILENAME);
}

function normalizeOptions(raw: unknown): ModelOptionItem[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const items: ModelOptionItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') {
      continue;
    }
    const value = typeof (entry as ModelOptionItem).value === 'string' ? (entry as ModelOptionItem).value : '';
    const name = typeof (entry as ModelOptionItem).name === 'string' ? (entry as ModelOptionItem).name : value;
    if (value) {
      items.push({ value, name });
    }
  }
  return items;
}

function areOptionsEqual(a: ModelOptionItem[], b: ModelOptionItem[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    if (a[i].value !== b[i].value || a[i].name !== b[i].name) {
      return false;
    }
  }
  return true;
}

function areEntriesEqual(a: CachedAgentModelConfig | undefined, b: CachedAgentModelConfig): boolean {
  if (!a) {
    return false;
  }
  return (
    a.modelConfigId === b.modelConfigId &&
    a.effortConfigId === b.effortConfigId &&
    a.defaultModelId === b.defaultModelId &&
    a.defaultModelName === b.defaultModelName &&
    a.defaultEffortId === b.defaultEffortId &&
    a.defaultEffortLabel === b.defaultEffortLabel &&
    areOptionsEqual(a.availableModels, b.availableModels) &&
    areOptionsEqual(a.availableEfforts, b.availableEfforts)
  );
}

function readCacheFile(homeDir?: string): ModelConfigCacheFile {
  const cachePath = getCachePath(homeDir);
  try {
    if (!fs.existsSync(cachePath)) {
      return { agents: {} };
    }
    const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf8')) as Partial<ModelConfigCacheFile>;
    if (!parsed || typeof parsed.agents !== 'object' || !parsed.agents) {
      return { agents: {} };
    }
    const agents: Partial<Record<AgentId, CachedAgentModelConfig>> = {};
    for (const agentId of AGENT_IDS) {
      const entry = parsed.agents[agentId];
      if (!entry || typeof entry !== 'object') {
        continue;
      }
      const availableModels = normalizeOptions(entry.availableModels);
      const availableEfforts = normalizeOptions(entry.availableEfforts);
      if (availableModels.length === 0 && availableEfforts.length === 0) {
        continue;
      }
      agents[agentId] = {
        availableModels,
        availableEfforts,
        modelConfigId: typeof entry.modelConfigId === 'string' ? entry.modelConfigId : undefined,
        effortConfigId: typeof entry.effortConfigId === 'string' ? entry.effortConfigId : undefined,
        defaultModelId: typeof entry.defaultModelId === 'string' ? entry.defaultModelId : undefined,
        defaultModelName: typeof entry.defaultModelName === 'string' ? entry.defaultModelName : undefined,
        defaultEffortId: typeof entry.defaultEffortId === 'string' ? entry.defaultEffortId : undefined,
        defaultEffortLabel: typeof entry.defaultEffortLabel === 'string' ? entry.defaultEffortLabel : undefined,
        updatedAt: typeof entry.updatedAt === 'number' && Number.isFinite(entry.updatedAt) ? entry.updatedAt : 0,
      };
    }
    return { agents };
  } catch {
    return { agents: {} };
  }
}

function writeCacheFile(data: ModelConfigCacheFile, homeDir?: string): void {
  const cachePath = getCachePath(homeDir);
  const dir = path.dirname(cachePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${cachePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(data)}\n`, 'utf8');
  fs.renameSync(tmpPath, cachePath);
}

/**
 * Load cached model and thinking-level options for an agent.
 */
export function loadCachedAgentModelConfig(
  agentId: AgentId,
  homeDir?: string
): CachedAgentModelConfig | null {
  return readCacheFile(homeDir).agents[agentId] ?? null;
}

/**
 * Persist non-empty model and thinking-level options for an agent when changed.
 */
export function saveCachedAgentModelConfig(
  agentId: AgentId,
  config: SessionConfigState,
  homeDir?: string
): boolean {
  const nextModels = normalizeOptions(config.availableModels);
  const nextEfforts = normalizeOptions(config.availableEfforts);
  if (nextModels.length === 0 && nextEfforts.length === 0) {
    return false;
  }

  const file = readCacheFile(homeDir);
  const prev = file.agents[agentId];
  const merged: CachedAgentModelConfig = {
    availableModels: nextModels.length > 0 ? nextModels : (prev?.availableModels ?? []),
    availableEfforts: nextEfforts.length > 0 ? nextEfforts : (prev?.availableEfforts ?? []),
    modelConfigId: config.modelConfigId ?? prev?.modelConfigId,
    effortConfigId: config.effortConfigId ?? prev?.effortConfigId,
    defaultModelId: config.modelId ?? prev?.defaultModelId,
    defaultModelName: config.modelName ?? prev?.defaultModelName,
    defaultEffortId: config.effortId ?? prev?.defaultEffortId,
    defaultEffortLabel: config.effortLabel ?? prev?.defaultEffortLabel,
    updatedAt: Date.now(),
  };

  if (areEntriesEqual(prev, merged)) {
    return false;
  }

  file.agents[agentId] = merged;
  writeCacheFile(file, homeDir);
  return true;
}

/**
 * Build a fallback SessionConfigState from cached options and preferred defaults.
 */
export function buildSessionConfigFromCache(
  cached: CachedAgentModelConfig,
  preferred?: { modelId?: string; effortId?: string }
): SessionConfigState {
  const modelId = preferred?.modelId || cached.defaultModelId;
  const matchedModel = modelId
    ? cached.availableModels.find((m) => m.value === modelId)
    : undefined;
  const modelName =
    matchedModel?.name ??
    (modelId && modelId === cached.defaultModelId ? cached.defaultModelName : undefined) ??
    modelId;

  const effortId = preferred?.effortId || cached.defaultEffortId;
  const matchedEffort = effortId
    ? cached.availableEfforts.find((e) => e.value === effortId)
    : undefined;
  const effortLabel =
    matchedEffort?.name ??
    (effortId && effortId === cached.defaultEffortId ? cached.defaultEffortLabel : undefined) ??
    effortId;

  return {
    modelId,
    modelName,
    modelConfigId: cached.modelConfigId,
    availableModels: cached.availableModels,
    effortId,
    effortLabel,
    effortConfigId: cached.effortConfigId,
    availableEfforts: cached.availableEfforts,
  };
}

export interface ModelConfigCacheServiceApi {
  readonly load: (agentId: AgentId) => Effect.Effect<CachedAgentModelConfig | null>;
  readonly save: (
    agentId: AgentId,
    config: SessionConfigState
  ) => Effect.Effect<void>;
  readonly buildFromCache: (agentId: AgentId) => Effect.Effect<SessionConfigState | null>;
}

export class ModelConfigCacheService extends Context.Service<
  ModelConfigCacheService,
  ModelConfigCacheServiceApi
>()('duneagent/ModelConfigCacheService') {}

export function makeModelConfigCacheLayer(
  options: { readonly homeDir?: string } = {}
): Layer.Layer<ModelConfigCacheService> {
  return Layer.succeed(ModelConfigCacheService, {
    load: (agentId) => Effect.sync(() => loadCachedAgentModelConfig(agentId, options.homeDir)),
    save: (agentId, config) =>
      Effect.sync(() => saveCachedAgentModelConfig(agentId, config, options.homeDir)),
    buildFromCache: (agentId) =>
      Effect.sync(() => {
        const cached = loadCachedAgentModelConfig(agentId, options.homeDir);
        return cached ? buildSessionConfigFromCache(cached) : null;
      }),
  });
}
