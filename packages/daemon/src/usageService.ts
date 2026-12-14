import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { QuotaWindow, UsageQuotaState } from '@vscode-chat/shared/protocol';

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

export type QuotaGroupKey = 'gemini' | 'claude_gpt';

export function resolveQuotaGroupKey(modelId?: string): QuotaGroupKey {
  const normalized = (modelId ?? '').toLowerCase();
  if (normalized.includes('claude') || normalized.includes('gpt') || normalized.includes('oss')) {
    return 'claude_gpt';
  }
  return 'gemini';
}

function selectGroupForModel(groups: AgyUsageGroup[], modelId?: string): AgyUsageGroup | undefined {
  if (groups.length === 0) {
    return undefined;
  }
  if (resolveQuotaGroupKey(modelId) === 'claude_gpt') {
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

export async function readAgyUsageQuota(
  cwd: string,
  modelId?: string
): Promise<UsageQuotaState> {
  const checkedAt = new Date().toISOString();
  try {
    const { stdout } = await execFileAsync('agy', ['usage', '--json'], {
      cwd,
      timeout: 20000,
      maxBuffer: 512 * 1024,
    });
    const parsed = JSON.parse(stdout.trim()) as AgyUsageResponse;
    if (parsed.status !== 'SUCCESS') {
      return { windows: [], checkedAt, error: 'agy usage failed' };
    }
    const groups = parsed.command?.data?.groups ?? [];
    const group = selectGroupForModel(groups, modelId);
    if (!group) {
      return { windows: [], checkedAt, error: 'No quota groups' };
    }

    const windows: QuotaWindow[] = [];
    for (const bucket of group.buckets ?? []) {
      if (typeof bucket.remaining_fraction !== 'number' || !Number.isFinite(bucket.remaining_fraction)) {
        continue;
      }
      const usedPercent = Math.max(
        0,
        Math.min(100, Math.round((1 - bucket.remaining_fraction) * 100))
      );
      const resetMs = bucket.reset_time ? Date.parse(bucket.reset_time) : NaN;
      const resetsAt = Number.isFinite(resetMs) && resetMs > 0 ? new Date(resetMs).toISOString() : undefined;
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

    // Order 5h first, then Wek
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
  } catch (err) {
    return {
      windows: [],
      checkedAt,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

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
