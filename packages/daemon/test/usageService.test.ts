import { describe, expect, it, vi } from 'vitest';

const execFileMock = vi.fn();

vi.mock('node:child_process', () => ({
  execFile: (...args: unknown[]) => execFileMock(...args),
}));

const {
  readAllAgyUsageQuotas,
  readAgyUsageQuota,
  resolveQuotaGroupKey,
} = await import('../src/usageService.js');

function mockExecFileStdout(stdout: string) {
  execFileMock.mockImplementationOnce(
    (_cmd: string, _args: string[], _opts: unknown, cb: (err: Error | null, res: { stdout: string }) => void) => {
      cb(null, { stdout });
    }
  );
}

function mockExecFileError(error: Error) {
  execFileMock.mockImplementationOnce(
    (_cmd: string, _args: string[], _opts: unknown, cb: (err: Error | null) => void) => {
      cb(error);
    }
  );
}

describe('usageService', () => {
  it('resolves quota group keys based on model id', () => {
    expect(resolveQuotaGroupKey('claude-sonnet-4')).toBe('claude_gpt');
    expect(resolveQuotaGroupKey('gpt-5')).toBe('claude_gpt');
    expect(resolveQuotaGroupKey('gemini-2.5-pro')).toBe('gemini');
    expect(resolveQuotaGroupKey(undefined)).toBe('gemini');
  });

  it('parses quota groups, sorts 5h before weekly, and rounds usedPercent', async () => {
    mockExecFileStdout(
      JSON.stringify({
        status: 'SUCCESS',
        command: {
          name: 'usage',
          data: {
            groups: [
              {
                name: 'Gemini Models',
                buckets: [
                  { id: 'w', window: 'weekly', remaining_fraction: 0.75, reset_time: '2026-12-20T00:00:00Z' },
                  { id: 'h', window: '5h', remaining_fraction: 0.4 },
                  { id: 'bad', window: '5h', remaining_fraction: null },
                ],
              },
              {
                name: 'Claude / GPT',
                buckets: [
                  { id: 'cg', window: '5h', remaining_fraction: 1.2 },
                ],
              },
            ],
          },
        },
      })
    );

    const res = await readAllAgyUsageQuotas('agy', '/repo');
    expect(res.error).toBeUndefined();
    expect(res.quotas.gemini?.windows.map((w) => ({ id: w.id, label: w.label, usedPercent: w.usedPercent }))).toEqual([
      { id: 'h', label: '5h', usedPercent: 60 },
      { id: 'w', label: 'Wek', usedPercent: 25 },
    ]);
    expect(res.quotas.claude_gpt?.windows[0].usedPercent).toBe(0);
  });

  it('returns error state on non-success status or command failure', async () => {
    mockExecFileStdout(JSON.stringify({ status: 'ERROR' }));
    const nonSuccess = await readAgyUsageQuota('/repo', 'gemini-pro', 'agy');
    expect(nonSuccess.error).toBe('agy usage failed');
    expect(nonSuccess.windows).toEqual([]);

    mockExecFileError(new Error('spawn ENOENT'));
    const failed = await readAllAgyUsageQuotas('missing-agy', '/repo');
    expect(failed.error).toBe('spawn ENOENT');
    expect(failed.quotas).toEqual({});
  });
});
