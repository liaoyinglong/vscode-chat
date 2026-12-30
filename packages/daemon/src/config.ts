import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { PairingTokenRecord } from '@vscode-chat/shared/daemonProtocol';
import { isAgentId, type AgentId } from '@vscode-chat/shared/protocol';
import {
  clampKeepaliveConfig,
  DEFAULT_KEEPALIVE_AGENTS,
  DEFAULT_KEEPALIVE_INTERVAL_SECONDS,
  DEFAULT_KEEPALIVE_MAX_CONCURRENT,
  DEFAULT_KEEPALIVE_MAX_DURATION_MINUTES,
} from './keepalive.js';
import type { CachedSessionSummary } from './sessionStore.js';

export interface DaemonConfig {
  defaultAgent: AgentId;
  agyCommand: string;
  piCommand: string;
  ompCommand: string;
  defaultModel: string;
  defaultEffort: string;
  keepaliveAgents: AgentId[];
  keepaliveIntervalSeconds: number;
  keepaliveMaxDurationMinutes: number;
  keepaliveMaxConcurrent: number;
  lanEnabled: boolean;
  pairingTokens: PairingTokenRecord[];
  knownWorkspaces: string[];
}

export const DEFAULT_DAEMON_CONFIG: DaemonConfig = {
  defaultAgent: 'agy',
  agyCommand: 'agy',
  piCommand: 'pi',
  ompCommand: 'omp',
  defaultModel: '',
  defaultEffort: '',
  keepaliveAgents: [...DEFAULT_KEEPALIVE_AGENTS],
  keepaliveIntervalSeconds: DEFAULT_KEEPALIVE_INTERVAL_SECONDS,
  keepaliveMaxDurationMinutes: DEFAULT_KEEPALIVE_MAX_DURATION_MINUTES,
  keepaliveMaxConcurrent: DEFAULT_KEEPALIVE_MAX_CONCURRENT,
  lanEnabled: false,
  pairingTokens: [],
  knownWorkspaces: [],
};

export interface LastUsedAgentConfig {
  model?: string;
  effort?: string;
}

export interface WorkspacePersistedState {
  hiddenSessionIds: Partial<Record<AgentId, string[]>>;
  sessionSummaries: Partial<Record<AgentId, CachedSessionSummary[]>>;
  lastUsedConfig: Partial<Record<AgentId, LastUsedAgentConfig>>;
}

export function getDaemonHomeDir(overrideDir?: string): string {
  if (overrideDir && overrideDir.trim()) {
    return path.resolve(overrideDir.trim());
  }
  const envDir = process.env.DUNEAGENT_HOME?.trim();
  if (envDir) {
    return path.resolve(envDir);
  }
  return path.join(os.homedir(), '.config', 'duneagent');
}

export function getDaemonConfigPath(homeDir?: string): string {
  return path.join(getDaemonHomeDir(homeDir), 'config.json');
}

export function getDaemonStatePath(homeDir?: string): string {
  return path.join(getDaemonHomeDir(homeDir), 'daemon.json');
}

export function normalizeWorkspacePath(cwd: string): string {
  const resolved = path.resolve(cwd || process.cwd());
  const normalized = resolved.replace(/\\/g, '/').replace(/\/+$/, '') || '/';
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

export function workspaceHash(cwd: string): string {
  return crypto
    .createHash('sha256')
    .update(normalizeWorkspacePath(cwd))
    .digest('hex')
    .slice(0, 12);
}

function parseAgentId(value: unknown): AgentId {
  return isAgentId(value) ? value : 'agy';
}

function normalizePairingTokens(raw: unknown): PairingTokenRecord[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const seenIds = new Set<string>();
  const out: PairingTokenRecord[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    const rec = item as Partial<PairingTokenRecord>;
    if (
      typeof rec.id !== 'string' ||
      !rec.id.trim() ||
      typeof rec.token !== 'string' ||
      rec.token.trim().length < 8 ||
      seenIds.has(rec.id)
    ) {
      continue;
    }
    seenIds.add(rec.id);
    out.push({
      id: rec.id.trim(),
      label: typeof rec.label === 'string' && rec.label.trim() ? rec.label.trim() : 'Phone',
      token: rec.token.trim(),
      createdAt: typeof rec.createdAt === 'number' && Number.isFinite(rec.createdAt) ? rec.createdAt : Date.now(),
      lastUsedAt:
        typeof rec.lastUsedAt === 'number' && Number.isFinite(rec.lastUsedAt) ? rec.lastUsedAt : null,
    });
  }
  return out;
}

function normalizeKnownWorkspaces(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string' || !item.trim()) {
      continue;
    }
    const resolved = path.resolve(item.trim());
    const key = normalizeWorkspacePath(resolved);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    out.push(resolved);
  }
  return out;
}

export function normalizeDaemonConfig(raw: Partial<DaemonConfig> | null | undefined): DaemonConfig {
  const input = raw && typeof raw === 'object' ? raw : {};
  const keepalive = clampKeepaliveConfig({
    enabledAgents: input.keepaliveAgents,
    intervalSeconds: input.keepaliveIntervalSeconds,
    maxDurationMinutes: input.keepaliveMaxDurationMinutes,
    maxConcurrent: input.keepaliveMaxConcurrent,
  });
  return {
    defaultAgent: parseAgentId(input.defaultAgent),
    agyCommand: typeof input.agyCommand === 'string' && input.agyCommand.trim() ? input.agyCommand.trim() : 'agy',
    piCommand: typeof input.piCommand === 'string' && input.piCommand.trim() ? input.piCommand.trim() : 'pi',
    ompCommand: typeof input.ompCommand === 'string' && input.ompCommand.trim() ? input.ompCommand.trim() : 'omp',
    defaultModel: typeof input.defaultModel === 'string' ? input.defaultModel.trim() : '',
    defaultEffort: typeof input.defaultEffort === 'string' ? input.defaultEffort.trim() : '',
    keepaliveAgents: keepalive.enabledAgents,
    keepaliveIntervalSeconds: keepalive.intervalSeconds,
    keepaliveMaxDurationMinutes: keepalive.maxDurationMinutes,
    keepaliveMaxConcurrent: keepalive.maxConcurrent,
    lanEnabled: input.lanEnabled === true,
    pairingTokens: normalizePairingTokens(input.pairingTokens),
    knownWorkspaces: normalizeKnownWorkspaces(input.knownWorkspaces),
  };
}

export function generatePairingTokenRecord(label?: string): PairingTokenRecord {
  const safeLabel = typeof label === 'string' && label.trim() ? label.trim().slice(0, 40) : 'Phone';
  return {
    id: crypto.randomBytes(6).toString('hex'),
    label: safeLabel,
    token: crypto.randomBytes(24).toString('base64url'),
    createdAt: Date.now(),
    lastUsedAt: null,
  };
}

function isLinkLocalIpv4(address: string): boolean {
  return address.startsWith('169.254.');
}

function getLanAddressPriority(address: string): number {
  if (address.startsWith('192.168.')) {
    return 0;
  }
  if (address.startsWith('10.')) {
    return 1;
  }
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(address)) {
    return 2;
  }
  return 3;
}

export function listLanAddresses(
  interfaces: NodeJS.Dict<os.NetworkInterfaceInfo[]> = os.networkInterfaces()
): string[] {
  const addresses: string[] = [];
  for (const entries of Object.values(interfaces)) {
    if (!entries) {
      continue;
    }
    for (const entry of entries) {
      if (entry.family !== 'IPv4' || entry.internal || isLinkLocalIpv4(entry.address)) {
        continue;
      }
      if (!addresses.includes(entry.address)) {
        addresses.push(entry.address);
      }
    }
  }
  return addresses.sort((a, b) => getLanAddressPriority(a) - getLanAddressPriority(b));
}

function atomicWriteJson(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

export function loadDaemonConfig(homeDir?: string): DaemonConfig {
  const configPath = getDaemonConfigPath(homeDir);
  try {
    if (!fs.existsSync(configPath)) {
      return {
        ...DEFAULT_DAEMON_CONFIG,
        keepaliveAgents: [...DEFAULT_DAEMON_CONFIG.keepaliveAgents],
        pairingTokens: [],
        knownWorkspaces: [],
      };
    }
    const text = fs.readFileSync(configPath, 'utf8');
    const parsed = JSON.parse(text) as Partial<DaemonConfig>;
    return normalizeDaemonConfig(parsed);
  } catch {
    return {
      ...DEFAULT_DAEMON_CONFIG,
      keepaliveAgents: [...DEFAULT_DAEMON_CONFIG.keepaliveAgents],
      pairingTokens: [],
      knownWorkspaces: [],
    };
  }
}

export function saveDaemonConfig(
  patch: Partial<DaemonConfig>,
  homeDir?: string
): DaemonConfig {
  const current = loadDaemonConfig(homeDir);
  const next = normalizeDaemonConfig({ ...current, ...patch });
  atomicWriteJson(getDaemonConfigPath(homeDir), next);
  return next;
}

export function loadWorkspaceState(cwd: string, homeDir?: string): WorkspacePersistedState {
  const statePath = path.join(getDaemonHomeDir(homeDir), 'workspaces', `${workspaceHash(cwd)}.json`);
  try {
    if (!fs.existsSync(statePath)) {
      return { hiddenSessionIds: {}, sessionSummaries: {}, lastUsedConfig: {} };
    }
    const parsed = JSON.parse(fs.readFileSync(statePath, 'utf8')) as Partial<WorkspacePersistedState>;
    return {
      hiddenSessionIds: parsed.hiddenSessionIds ?? {},
      sessionSummaries: parsed.sessionSummaries ?? {},
      lastUsedConfig: parsed.lastUsedConfig ?? {},
    };
  } catch {
    return { hiddenSessionIds: {}, sessionSummaries: {}, lastUsedConfig: {} };
  }
}

export function saveWorkspaceState(
  cwd: string,
  state: WorkspacePersistedState,
  homeDir?: string
): void {
  const statePath = path.join(getDaemonHomeDir(homeDir), 'workspaces', `${workspaceHash(cwd)}.json`);
  atomicWriteJson(statePath, state);
}
