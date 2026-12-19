import { describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';
import {
  readAllAgyUsageQuotas,
  readAgyUsageQuota,
  resolveQuotaGroupKey,
  type UsageCommandRunner,
} from '../src/usageService.js';

const stdoutRunner =
  (stdout: string): UsageCommandRunner =>
  async () => ({ stdout });

const failingRunner =
  (error: Error): UsageCommandRunner =>
  async () => {
    throw error;
  };

describe('usageService', () => {
  it('resolves quota group keys based on model id', () => {
    expect(resolveQuotaGroupKey('claude-sonnet-4')).toBe('claude_gpt');
    expect(resolveQuotaGroupKey('gpt-5')).toBe('claude_gpt');
    expect(resolveQuotaGroupKey('gemini-2.5-pro')).toBe('gemini');
    expect(resolveQuotaGroupKey(undefined)).toBe('gemini');
  });

  it.effect('parses quota groups, sorts 5h before weekly, and rounds usedPercent', () =>
    Effect.gen(function* () {
      const payload = JSON.stringify({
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
      });

      const res = yield* Effect.promise(() =>
        readAllAgyUsageQuotas('agy', '/repo', stdoutRunner(payload))
      );
      expect(res.error).toBeUndefined();
      expect(
        res.quotas.gemini?.windows.map((w) => ({
          id: w.id,
          label: w.label,
          usedPercent: w.usedPercent,
        }))
      ).toEqual([
        { id: 'h', label: '5h', usedPercent: 60 },
        { id: 'w', label: 'Wek', usedPercent: 25 },
      ]);
      expect(res.quotas.claude_gpt?.windows[0].usedPercent).toBe(0);
    })
  );

  it.effect('returns error state on non-success status or command failure', () =>
    Effect.gen(function* () {
      const nonSuccess = yield* Effect.promise(() =>
        readAgyUsageQuota('/repo', 'gemini-pro', 'agy', stdoutRunner(JSON.stringify({ status: 'ERROR' })))
      );
      expect(nonSuccess.error).toBe('agy usage failed');
      expect(nonSuccess.windows).toEqual([]);

      const failed = yield* Effect.promise(() =>
        readAllAgyUsageQuotas('missing-agy', '/repo', failingRunner(new Error('spawn ENOENT')))
      );
      expect(failed.error).toBe('spawn ENOENT');
      expect(failed.quotas).toEqual({});
    })
  );
});
