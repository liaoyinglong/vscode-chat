import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_PRICING_TTL_MS,
  ModelPricingService,
  estimateTokenCost,
  parseModelsDevPricing,
} from '../src/modelPricingService.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'duneagent-pricing-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

const SAMPLE_MODELS_DEV = {
  reseller: {
    models: {
      'anthropic/claude-sonnet-4': {
        id: 'anthropic/claude-sonnet-4',
        name: 'Claude Sonnet 4',
        cost: { input: 9.9, output: 99, cache_read: 9.9 },
      },
    },
  },
  anthropic: {
    models: {
      'claude-sonnet-4': {
        id: 'claude-sonnet-4',
        name: 'Claude Sonnet 4',
        cost: { input: 3, output: 15, cache_read: 0.3 },
      },
      'claude-opus-4-20250514': {
        id: 'claude-opus-4-20250514',
        name: 'Claude Opus 4',
        cost: { input: 15, output: 75, cache_read: 1.5 },
      },
      'broken-model': {
        id: 'broken-model',
        cost: { input: -1, output: 10 },
      },
    },
  },
  google: {
    models: {
      'gemini-2.5-pro': {
        id: 'gemini-2.5-pro',
        name: 'Gemini 2.5 Pro',
        cost: { input: 1.25, output: 10 },
      },
    },
  },
};

describe('modelPricingService', () => {
  it('prefers canonical providers and ignores invalid entries when parsing', () => {
    const parsed = parseModelsDevPricing(SAMPLE_MODELS_DEV);
    expect(parsed['claude-sonnet-4']).toEqual({ input: 3, output: 15, cacheRead: 0.3 });
    expect(parsed['gemini-2.5-pro']).toEqual({ input: 1.25, output: 10, cacheRead: null });
    expect(parsed['broken-model']).toBeUndefined();
  });

  it('computes token cost and estimated cache savings accurately', () => {
    const res = estimateTokenCost(
      {
        inputTokens: 1_000_000,
        outputTokens: 500_000,
        cacheReadTokens: 2_000_000,
      },
      { input: 3, output: 15, cacheRead: 0.3 }
    );
    // 1M * 3 + 0.5M * 15 + 2M * 0.3 = 3 + 7.5 + 0.6 = 11.1
    expect(res.costUsd).toBeCloseTo(11.1, 6);
    // 2M * (3 - 0.3) = 5.4
    expect(res.estimatedCacheSavedUsd).toBeCloseTo(5.4, 6);

    const noCacheRate = estimateTokenCost(
      { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 1_000_000 },
      { input: 2, output: 8, cacheRead: null }
    );
    expect(noCacheRate.costUsd).toBeCloseTo(4, 6);
    expect(noCacheRate.estimatedCacheSavedUsd).toBeNull();
  });

  it('fetches once, caches to disk, and skips refetch within 24h TTL', async () => {
    const homeDir = makeTempDir();
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify(SAMPLE_MODELS_DEV), { status: 200 })
    );
    const t0 = 1_700_000_000_000;
    const svc = new ModelPricingService({ homeDir, fetchImpl: fetchMock });

    expect(await svc.refreshNow(t0)).toBe(true);
    expect(svc.getUpdatedAt()).toBe(t0);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Within 24h TTL: new instance loads from disk and does not refetch
    const svc2 = new ModelPricingService({ homeDir, fetchImpl: fetchMock });
    expect(svc2.getUpdatedAt()).toBe(t0);
    svc2.maybeRefresh(t0 + DEFAULT_PRICING_TTL_MS - 1_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(svc2.findPrice('anthropic/claude-sonnet-4-thinking')).toEqual({
      input: 3,
      output: 15,
      cacheRead: 0.3,
    });
  });

  it('keeps stale cache when refresh fails and respects retry backoff', async () => {
    const homeDir = makeTempDir();
    const t0 = 1_700_000_000_000;
    const okFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify(SAMPLE_MODELS_DEV), { status: 200 })
    );
    const svc = new ModelPricingService({ homeDir, fetchImpl: okFetch });
    expect(await svc.refreshNow(t0)).toBe(true);

    const failFetch = vi.fn<typeof fetch>().mockRejectedValue(new Error('offline'));
    const logs: string[] = [];
    const svc2 = new ModelPricingService({
      homeDir,
      fetchImpl: failFetch,
      log: (m) => logs.push(m),
    });

    const staleTime = t0 + DEFAULT_PRICING_TTL_MS + 1_000;
    expect(await svc2.refreshNow(staleTime)).toBe(false);
    expect(svc2.findPrice('claude-sonnet-4')).toEqual({
      input: 3,
      output: 15,
      cacheRead: 0.3,
    });
    expect(logs.some((l) => l.includes('offline'))).toBe(true);

    // Backoff prevents immediate retry loop
    svc2.maybeRefresh(staleTime + 5_000);
    expect(failFetch).toHaveBeenCalledTimes(1);
  });

  it('returns null for unmatched short or unknown model IDs', async () => {
    const homeDir = makeTempDir();
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify(SAMPLE_MODELS_DEV), { status: 200 })
    );
    const svc = new ModelPricingService({ homeDir, fetchImpl: fetchMock });
    await svc.refreshNow();

    expect(svc.findPrice('gpt')).toBeNull();
    expect(svc.findPrice('totally-unknown-model-xyz')).toBeNull();
    expect(svc.estimateCost('unknown-xyz', null, {
      inputTokens: 1000,
      outputTokens: 1000,
      cacheReadTokens: 0,
    })).toBeNull();
  });
});
