import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { QuotaWindow, UsageQuotaState } from '@vscode-chat/shared/protocol';
import { resolveQuotaGroupKey, type QuotaGroupKey } from './client.js';

export { resolveQuotaGroupKey, type QuotaGroupKey };

const execFileAsync = promisify(execFile);

interface AgyUsageBucket {
  id?: string;
  name?: string;
  window?: string;
  remaining_fraction?: number;
  reset_time?: string;
}

interface AgyUsageGroup {
  name?: string;
  buckets?: AgyUsageBucket[];
}

interface AgyUsageResponse {
  status?: string;
  command?: {
    name?: string;
    data?: {
      groups?: AgyUsageGroup[];
    };
  };
}

function parseGroupToQuotaState(group: AgyUsageGroup, checkedAt: string): UsageQuotaState {
  const windows: QuotaWindow[] = [];
  for (const bucket of group.buckets ?? []) {
    if (
      typeof bucket.remaining_fraction !== 'number' ||
      !Number.isFinite(bucket.remaining_fraction)
    ) {
      continue;
    }
    const usedPercent = Math.max(
      0,
      Math.min(100, Math.round((1 - bucket.remaining_fraction) * 100))
    );
    const resetMs = bucket.reset_time ? Date.parse(bucket.reset_time) : NaN;
    const resetsAt =
      Number.isFinite(resetMs) && resetMs > 0 ? new Date(resetMs).toISOString() : undefined;
    const label =
      bucket.window === '5h'
        ? '5h'
        : bucket.window === 'weekly'
          ? 'Wek'
          : (bucket.name ?? bucket.window ?? 'Quota');

    windows.push({
      id: bucket.id ?? label,
      label,
      usedPercent,
      resetsAt,
    });
  }

  windows.sort((a, b) => {
    if (a.label === '5h' && b.label !== '5h') return -1;
    if (a.label !== '5h' && b.label === '5h') return 1;
    return 0;
  });

  return {
    groupName: group.name,
    windows,
    checkedAt,
  };
}

function selectGroupForKey(groups: AgyUsageGroup[], key: QuotaGroupKey): AgyUsageGroup | undefined {
  if (groups.length === 0) {
    return undefined;
  }
  if (key === 'claude_gpt') {
    const match = groups.find((g) => {
      const name = (g.name ?? '').toLowerCase();
      return name.includes('claude') || name.includes('gpt');
    });
    if (match) {
      return match;
    }
  }
  const geminiGroup = groups.find((g) => (g.name ?? '').toLowerCase().includes('gemini'));
  return geminiGroup ?? groups[0];
}

export type UsageCommandRunner = (
  command: string,
  args: string[],
  options: { cwd: string; timeout: number; maxBuffer: number }
) => Promise<{ stdout: string }>;

export async function readAllAgyUsageQuotas(
  agyCommand = 'agy',
  cwd = process.cwd(),
  runCommand: UsageCommandRunner = (cmd, args, opts) => execFileAsync(cmd, args, opts)
): Promise<{
  quotas: Partial<Record<QuotaGroupKey, UsageQuotaState>>;
  checkedAt: string;
  error?: string;
}> {
  const checkedAt = new Date().toISOString();
  try {
    const { stdout } = await runCommand(agyCommand || 'agy', ['usage', '--json'], {
      cwd,
      timeout: 20000,
      maxBuffer: 512 * 1024,
    });
    const parsed = JSON.parse(stdout.trim()) as AgyUsageResponse;
    if (parsed.status !== 'SUCCESS') {
      return { quotas: {}, checkedAt, error: 'agy usage failed' };
    }
    const groups = parsed.command?.data?.groups ?? [];
    if (groups.length === 0) {
      return { quotas: {}, checkedAt, error: 'No quota groups' };
    }

    const quotas: Partial<Record<QuotaGroupKey, UsageQuotaState>> = {};
    for (const key of ['gemini', 'claude_gpt'] as const) {
      const group = selectGroupForKey(groups, key);
      if (group) {
        quotas[key] = parseGroupToQuotaState(group, checkedAt);
      }
    }
    return { quotas, checkedAt };
  } catch (err) {
    return {
      quotas: {},
      checkedAt,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function readAgyUsageQuota(
  cwd: string,
  modelId?: string,
  agyCommand = 'agy',
  runCommand?: UsageCommandRunner
): Promise<UsageQuotaState> {
  const key = resolveQuotaGroupKey(modelId);
  const result = await readAllAgyUsageQuotas(agyCommand, cwd, runCommand);
  const matched = result.quotas[key];
  if (matched) {
    return matched;
  }
  return {
    windows: [],
    checkedAt: result.checkedAt,
    error: result.error ?? 'No quota groups',
  };
}

const QUOTA_TTL_MS = 60_000;
const QUOTA_MIN_GAP_MS = 5_000;

/**
 * Daemon-wide shared quota cache. One `agy usage --json` fetch populates both
 * `gemini` and `claude_gpt` groups for all workspaces, sessions, and clients.
 */
export class DaemonQuotaCache {
  private readonly getAgyCommand: () => string;
  private readonly onUpdated?: (quotas: Partial<Record<QuotaGroupKey, UsageQuotaState>>) => void;
  private cached: Partial<Record<QuotaGroupKey, UsageQuotaState>> = {};
  private lastFetchedAt = 0;
  private inFlight: Promise<Partial<Record<QuotaGroupKey, UsageQuotaState>>> | null = null;

  constructor(options: {
    getAgyCommand: () => string;
    onUpdated?: (quotas: Partial<Record<QuotaGroupKey, UsageQuotaState>>) => void;
  }) {
    this.getAgyCommand = options.getAgyCommand;
    this.onUpdated = options.onUpdated;
  }

  public getCached(): Partial<Record<QuotaGroupKey, UsageQuotaState>> {
    return { ...this.cached };
  }

  public async getAll(options?: {
    force?: boolean;
    cwd?: string;
  }): Promise<Partial<Record<QuotaGroupKey, UsageQuotaState>>> {
    const now = Date.now();
    const age = now - this.lastFetchedAt;
    const hasCache = Object.keys(this.cached).length > 0;
    const force = Boolean(options?.force);

    if (hasCache && ((!force && age < QUOTA_TTL_MS) || (force && age < QUOTA_MIN_GAP_MS))) {
      return this.getCached();
    }

    if (this.inFlight) {
      return this.inFlight;
    }

    const task = readAllAgyUsageQuotas(this.getAgyCommand(), options?.cwd ?? process.cwd())
      .then((res) => {
        const hasWindows = Object.values(res.quotas).some((q) => q && q.windows.length > 0);
        if (hasWindows) {
          this.cached = { ...this.cached, ...res.quotas };
          this.lastFetchedAt = Date.now();
          this.onUpdated?.(this.getCached());
          return this.getCached();
        }
        if (hasCache) {
          return this.getCached();
        }
        const fallback: UsageQuotaState = {
          windows: [],
          checkedAt: res.checkedAt,
          error: res.error ?? 'agy usage failed',
        };
        return { gemini: fallback, claude_gpt: fallback };
      })
      .finally(() => {
        this.inFlight = null;
      });

    this.inFlight = task;
    return task;
  }

  public async getForModel(
    modelId?: string,
    options?: { force?: boolean; cwd?: string }
  ): Promise<UsageQuotaState> {
    const key = resolveQuotaGroupKey(modelId);
    const all = await this.getAll(options);
    return (
      all[key] ?? {
        windows: [],
        checkedAt: new Date().toISOString(),
        error: 'No quota data',
      }
    );
  }
}

import { parseGitHubRepoSlug } from '@vscode-chat/shared/fileLink';

export async function readGitBranch(cwd: string): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
      cwd,
      timeout: 2000,
    });
    const branch = stdout.trim();
    return branch || null;
  } catch {
    return null;
  }
}

export async function readGitHubRepo(cwd: string): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync('git', ['remote', 'get-url', 'origin'], {
      cwd,
      timeout: 2000,
    });
    return parseGitHubRepoSlug(stdout);
  } catch {
    return null;
  }
}

import { Context as _UsageCtx, Effect as _UsageEffect, Layer as _UsageLayer } from 'effect';

export interface UsageServiceApi {
  readonly quotaCache: DaemonQuotaCache;
  readonly getQuotas: (options?: {
    force?: boolean;
    cwd?: string;
  }) => _UsageEffect.Effect<Partial<Record<QuotaGroupKey, UsageQuotaState>>>;
  readonly getGitBranch: (cwd: string) => _UsageEffect.Effect<string | null>;
}

export class UsageService extends _UsageCtx.Service<UsageService, UsageServiceApi>()(
  'duneagent/UsageService'
) {}

export function makeUsageLayer(options: {
  readonly getAgyCommand: () => string;
  readonly onUpdated?: (quotas: Partial<Record<QuotaGroupKey, UsageQuotaState>>) => void;
}): _UsageLayer.Layer<UsageService> {
  const quotaCache = new DaemonQuotaCache(options);
  return _UsageLayer.succeed(UsageService, {
    quotaCache,
    getQuotas: (opts) => _UsageEffect.promise(() => quotaCache.getAll(opts)),
    getGitBranch: (cwd) => _UsageEffect.promise(() => readGitBranch(cwd)),
  });
}
