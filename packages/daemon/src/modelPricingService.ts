import * as fs from 'node:fs';
import * as path from 'node:path';
import { getDaemonHomeDir } from './config.js';

export const MODELS_DEV_API_URL = 'https://models.dev/api.json';
export const DEFAULT_PRICING_TTL_MS = 24 * 60 * 60 * 1000;
const FAILED_REFRESH_BACKOFF_MS = 10 * 60 * 1000;
const FETCH_TIMEOUT_MS = 10_000;
const MIN_FUZZY_KEY_LEN = 6;

const PREFERRED_PROVIDERS = new Set([
  'anthropic',
  'openai',
  'google',
  'deepseek',
  'xai',
  'mistral',
  'meta',
  'qwen',
  'moonshotai',
  'zhipuai',
]);

export interface ModelPrice {
  input: number;
  output: number;
  cacheRead: number | null;
}

export interface TokenUsageCounts {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
}

export interface CostEstimate {
  costUsd: number;
  estimatedCacheSavedUsd: number | null;
  price: ModelPrice;
}

interface PricingCacheFile {
  updatedAt: number;
  source: string;
  prices: Record<string, ModelPrice>;
}

interface ModelsDevModel {
  id?: unknown;
  name?: unknown;
  cost?: {
    input?: unknown;
    output?: unknown;
    cache_read?: unknown;
  };
}

interface ModelsDevProvider {
  models?: Record<string, ModelsDevModel>;
}

export interface ModelPricingServiceOptions {
  homeDir?: string;
  cachePath?: string;
  apiUrl?: string;
  ttlMs?: number;
  fetchImpl?: typeof fetch;
  log?: (msg: string) => void;
}

function isNonNegativeFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function normalizeModelKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\[[^\]]*\]/g, '')
    .replace(/:(thinking|free|extended)$/i, '')
    .replace(/-(thinking|preview)$/i, '')
    .replace(/[_\s]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

function extractModelSuffix(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  const slashIdx = trimmed.lastIndexOf('/');
  return slashIdx >= 0 ? trimmed.slice(slashIdx + 1) : trimmed;
}

export function parseModelsDevPricing(raw: unknown): Record<string, ModelPrice> {
  if (!raw || typeof raw !== 'object') {
    return {};
  }
  const prices: Record<string, ModelPrice> = {};
  const fromPreferred = new Set<string>();

  const put = (rawKey: string, price: ModelPrice, preferred: boolean): void => {
    const key = rawKey.trim().toLowerCase();
    if (!key) return;
    if (prices[key] && !preferred) return;
    if (prices[key] && fromPreferred.has(key) && preferred) return;
    prices[key] = price;
    if (preferred) {
      fromPreferred.add(key);
    }
  };

  for (const [providerId, providerRaw] of Object.entries(raw as Record<string, ModelsDevProvider>)) {
    const models = providerRaw?.models;
    if (!models || typeof models !== 'object') continue;
    const preferred = PREFERRED_PROVIDERS.has(providerId.toLowerCase());

    for (const [modelKey, model] of Object.entries(models)) {
      const cost = model?.cost;
      if (!cost || !isNonNegativeFinite(cost.input) || !isNonNegativeFinite(cost.output)) {
        continue;
      }
      const price: ModelPrice = {
        input: cost.input,
        output: cost.output,
        cacheRead: isNonNegativeFinite(cost.cache_read) ? cost.cache_read : null,
      };
      put(modelKey, price, preferred);
      put(extractModelSuffix(modelKey), price, preferred);
      if (typeof model.id === 'string' && model.id.trim()) {
        put(model.id, price, preferred);
        put(extractModelSuffix(model.id), price, preferred);
      }
    }
  }

  return prices;
}

export function estimateTokenCost(usage: TokenUsageCounts, price: ModelPrice): CostEstimate {
  const inputTokens = Math.max(0, Number(usage.inputTokens || 0));
  const outputTokens = Math.max(0, Number(usage.outputTokens || 0));
  const cacheReadTokens = Math.max(0, Number(usage.cacheReadTokens || 0));
  const cacheReadRate = price.cacheRead ?? price.input;

  const costUsd =
    (inputTokens / 1_000_000) * price.input +
    (outputTokens / 1_000_000) * price.output +
    (cacheReadTokens / 1_000_000) * cacheReadRate;

  const estimatedCacheSavedUsd =
    price.cacheRead != null && price.input > price.cacheRead && cacheReadTokens > 0
      ? (cacheReadTokens / 1_000_000) * (price.input - price.cacheRead)
      : null;

  return { costUsd, estimatedCacheSavedUsd, price };
}

export class ModelPricingService {
  private readonly cachePath: string;
  private readonly apiUrl: string;
  private readonly ttlMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly log?: (msg: string) => void;

  private prices: Record<string, ModelPrice> = {};
  private sortedKeys: string[] = [];
  private updatedAt: number | null = null;
  private lastAttemptAt = 0;
  private inFlight: Promise<boolean> | null = null;

  constructor(options: ModelPricingServiceOptions = {}) {
    this.cachePath =
      options.cachePath ?? path.join(getDaemonHomeDir(options.homeDir), 'model-pricing-cache.json');
    this.apiUrl = options.apiUrl ?? MODELS_DEV_API_URL;
    this.ttlMs = options.ttlMs ?? DEFAULT_PRICING_TTL_MS;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.log = options.log;
    this.loadFromDisk();
  }

  public getUpdatedAt(): number | null {
    return this.updatedAt;
  }

  public getModelCount(): number {
    return this.sortedKeys.length;
  }

  public maybeRefresh(now = Date.now()): void {
    if (this.inFlight) return;
    if (this.updatedAt != null && now - this.updatedAt < this.ttlMs) return;
    if (this.lastAttemptAt > 0 && now - this.lastAttemptAt < FAILED_REFRESH_BACKOFF_MS) return;
    void this.refreshNow(now);
  }

  public async refreshNow(now = Date.now()): Promise<boolean> {
    if (this.inFlight) return this.inFlight;
    this.lastAttemptAt = now;
    const task = this.doRefresh(now).finally(() => {
      if (this.inFlight === task) {
        this.inFlight = null;
      }
    });
    this.inFlight = task;
    return task;
  }

  public findPrice(modelId?: string | null, modelName?: string | null): ModelPrice | null {
    if (this.sortedKeys.length === 0) {
      return null;
    }
    const candidates: string[] = [];
    for (const raw of [modelId, modelName]) {
      if (typeof raw !== 'string' || !raw.trim()) continue;
      const lower = raw.trim().toLowerCase();
      const suffix = extractModelSuffix(lower);
      const norm = normalizeModelKey(suffix);
      for (const c of [lower, suffix, norm]) {
        if (c && !candidates.includes(c)) {
          candidates.push(c);
        }
      }
    }

    for (const candidate of candidates) {
      const exact = this.prices[candidate];
      if (exact) return exact;
    }

    let bestKey: string | null = null;
    for (const candidate of candidates) {
      if (candidate.length < MIN_FUZZY_KEY_LEN) continue;
      for (const key of this.sortedKeys) {
        if (key.length < MIN_FUZZY_KEY_LEN) break;
        if (candidate.includes(key) || key.includes(candidate)) {
          bestKey = key;
          break;
        }
      }
      if (bestKey) break;
    }

    return bestKey ? this.prices[bestKey] ?? null : null;
  }

  public estimateCost(
    modelId: string | null | undefined,
    modelName: string | null | undefined,
    usage: TokenUsageCounts
  ): CostEstimate | null {
    const price = this.findPrice(modelId, modelName);
    if (!price) return null;
    return estimateTokenCost(usage, price);
  }

  private setPrices(prices: Record<string, ModelPrice>, updatedAt: number): void {
    this.prices = prices;
    this.sortedKeys = Object.keys(prices).sort((a, b) => b.length - a.length);
    this.updatedAt = updatedAt;
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(this.cachePath)) return;
      const raw = JSON.parse(fs.readFileSync(this.cachePath, 'utf8')) as Partial<PricingCacheFile>;
      if (!raw || typeof raw.prices !== 'object' || !raw.prices) return;
      if (typeof raw.updatedAt !== 'number' || !Number.isFinite(raw.updatedAt)) return;
      this.setPrices(raw.prices, raw.updatedAt);
    } catch (err) {
      this.log?.(
        `modelPricing: failed to read cache ${this.cachePath}: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  private saveToDisk(data: PricingCacheFile): void {
    const dir = path.dirname(this.cachePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${this.cachePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, `${JSON.stringify(data)}\n`, 'utf8');
    fs.renameSync(tmpPath, this.cachePath);
  }

  private async doRefresh(now: number): Promise<boolean> {
    try {
      const res = await this.fetchImpl(this.apiUrl, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!res.ok) {
        this.log?.(`modelPricing: fetch failed with HTTP ${res.status}`);
        return false;
      }
      const payload = (await res.json()) as unknown;
      const parsed = parseModelsDevPricing(payload);
      const count = Object.keys(parsed).length;
      if (count === 0) {
        this.log?.('modelPricing: fetched payload contained no valid model prices');
        return false;
      }
      this.setPrices(parsed, now);
      this.saveToDisk({ updatedAt: now, source: this.apiUrl, prices: parsed });
      return true;
    } catch (err) {
      this.log?.(
        `modelPricing: refresh failed: ${err instanceof Error ? err.message : String(err)}`
      );
      return false;
    }
  }
}

import { Context as _PricingCtx, Layer as _PricingLayer } from 'effect';

export class ModelPricingServiceTag extends _PricingCtx.Service<
  ModelPricingServiceTag,
  ModelPricingService
>()('duneagent/ModelPricingService') {}

export function makeModelPricingLayer(
  options: ModelPricingServiceOptions = {}
): _PricingLayer.Layer<ModelPricingServiceTag> {
  return _PricingLayer.succeed(ModelPricingServiceTag, new ModelPricingService(options));
}
