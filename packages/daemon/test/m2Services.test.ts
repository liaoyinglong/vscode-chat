import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from '@effect/vitest';
import { Effect, Layer } from 'effect';
import { TestClock } from 'effect/testing';
import { DaemonConfigService, makeDaemonConfigLayer } from '../src/configService.js';
import {
  ModelConfigCacheService,
  makeModelConfigCacheLayer,
} from '../src/modelConfigCache.js';
import {
  ModelPricingServiceTag,
  makeModelPricingLayer,
} from '../src/modelPricingService.js';
import { SessionStoreService, makeSessionStoreLayer } from '../src/sessionStore.js';
import { SkillScannerLive, SkillScannerService } from '../src/skillScanner.js';
import { SqliteStoreService, makeSqliteStoreLayer } from '../src/sqliteStore.js';
import { UsageService, makeUsageLayer } from '../src/usageService.js';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'duneagent-m2-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('M2 Effect infrastructure services', () => {
  it.effect('supports DaemonConfigService, ModelConfigCacheService, and SessionStoreService', () => {
    const dir = createTempDir();
    const layer = Layer.mergeAll(
      makeDaemonConfigLayer({ homeDir: dir }),
      makeModelConfigCacheLayer({ homeDir: dir }),
      makeSessionStoreLayer()
    );

    return Effect.gen(function* () {
      const cfgSvc = yield* DaemonConfigService;
      const updated = yield* cfgSvc.update({ keepaliveIntervalSeconds: 300 });
      expect(updated.keepaliveIntervalSeconds).toBe(300);
      const reloaded = yield* cfgSvc.load;
      expect(reloaded.keepaliveIntervalSeconds).toBe(300);

      const cacheSvc = yield* ModelConfigCacheService;
      yield* cacheSvc.save('agy', {
        modelId: 'gemini-2.5-pro',
        modelName: 'Gemini 2.5 Pro',
        availableModels: [{ value: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro' }],
        availableEfforts: [],
      });
      const cached = yield* cacheSvc.buildFromCache('agy');
      expect(cached?.modelId).toBe('gemini-2.5-pro');

      const sessionStore = yield* SessionStoreService;
      expect(sessionStore.getSessions()).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  it.effect('supports SqliteStoreService with :memory: and TestClock-scheduled GC', () => {
    const dir = createTempDir();
    const layer = makeSqliteStoreLayer({
      homeDir: dir,
      dbPath: ':memory:',
      gcIntervalMs: 60_000,
    });

    return Effect.gen(function* () {
      const store = yield* SqliteStoreService;
      expect(store.dbPath).toBe(':memory:');
      yield* TestClock.adjust('60 seconds');
      expect(store.runGarbageCollection()).toMatchObject({
        expiredRefs: 0,
        removedOrphans: 0,
        evictedLru: 0,
        removedDiskFiles: 0,
      });
    }).pipe(Effect.provide(layer));
  });

  it.effect('supports SkillScannerService, ModelPricingServiceTag, and UsageService', () => {
    const dir = createTempDir();
    const layer = Layer.mergeAll(
      SkillScannerLive,
      makeModelPricingLayer({ homeDir: dir }),
      makeUsageLayer({ getAgyCommand: () => 'agy' })
    );

    return Effect.gen(function* () {
      const scanner = yield* SkillScannerService;
      const merged = scanner.mergeSlashItems(
        [{ name: 'help', kind: 'command', insertText: '/help' }],
        [{ name: 'demo', kind: 'skill', insertText: '/skill:demo' }]
      );
      expect(merged.map((m) => m.name)).toEqual(['help', 'demo']);

      const pricing = yield* ModelPricingServiceTag;
      expect(pricing.getModelCount()).toBe(0);

      const usage = yield* UsageService;
      expect(usage.quotaCache.getCached()).toEqual({});
    }).pipe(Effect.provide(layer));
  });
});
