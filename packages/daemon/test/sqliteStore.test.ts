import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { DuneSqliteStore, resolveUsageRange } from '../src/sqliteStore.js';

const PNG_1X1_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';
const ALT_BYTES_BASE64 = Buffer.from('second-image-payload-bytes').toString('base64');

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dune-sqlite-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('DuneSqliteStore', () => {
  it('saves, deduplicates on disk, and restores turn images by session', () => {
    const homeDir = makeTempDir();
    const store = new DuneSqliteStore({ homeDir, gcIntervalMs: 0 });
    try {
      const saved = store.saveTurnImages({
        workspaceKey: 'ws-1',
        agentId: 'agy',
        sessionId: 'sess-1',
        turnIndex: 0,
        images: [
          { token: '[#image1]', mimeType: 'image/png', data: PNG_1X1_BASE64, name: 'one.png' },
          { token: '[#image2]', mimeType: 'image/png', data: PNG_1X1_BASE64, name: 'dup.png' },
        ],
      });
      expect(saved).toHaveLength(2);
      expect(saved[0].name).toBe('one.png');
      expect(saved[0].dataUrl.startsWith('data:image/png;base64,')).toBe(true);

      // Identical image content is content-addressed and stored once on disk.
      expect(fs.readdirSync(store.attachmentsDir)).toHaveLength(1);

      const loaded = store.getSessionImages('ws-1', 'agy', 'sess-1');
      expect(loaded.size).toBe(1);
      const turn0 = loaded.get(0)!;
      expect(turn0).toHaveLength(2);
      expect(turn0[0].token).toBe('[#image1]');
      expect(turn0[1].token).toBe('[#image2]');
      expect(turn0[0].dataUrl).toBe(`data:image/png;base64,${PNG_1X1_BASE64}`);
    } finally {
      store.close();
    }
  });

  it('ignores empty image lists, negative turnIndex, and empty base64', () => {
    const homeDir = makeTempDir();
    const store = new DuneSqliteStore({ homeDir, gcIntervalMs: 0 });
    try {
      expect(
        store.saveTurnImages({
          workspaceKey: 'ws-1',
          agentId: 'agy',
          sessionId: 'sess-1',
          turnIndex: 0,
          images: [],
        })
      ).toEqual([]);
      expect(
        store.saveTurnImages({
          workspaceKey: 'ws-1',
          agentId: 'agy',
          sessionId: 'sess-1',
          turnIndex: -1,
          images: [{ token: '[#image1]', mimeType: 'image/png', data: PNG_1X1_BASE64 }],
        })
      ).toEqual([]);
      expect(
        store.saveTurnImages({
          workspaceKey: 'ws-1',
          agentId: 'agy',
          sessionId: 'sess-1',
          turnIndex: 0,
          images: [{ token: '[#image1]', mimeType: 'image/png', data: '   ' }],
        })
      ).toEqual([]);
    } finally {
      store.close();
    }
  });

  it('deletes session refs and cleans orphaned files on GC', () => {
    const homeDir = makeTempDir();
    const store = new DuneSqliteStore({ homeDir, gcIntervalMs: 0 });
    try {
      store.saveTurnImages({
        workspaceKey: 'ws-1',
        agentId: 'agy',
        sessionId: 'sess-1',
        turnIndex: 0,
        images: [{ token: '[#image1]', mimeType: 'image/png', data: PNG_1X1_BASE64 }],
      });
      store.deleteSessionData('ws-1', 'agy', 'sess-1');

      const summary = store.runGarbageCollection();
      expect(summary.removedOrphans).toBe(1);
      expect(fs.readdirSync(store.attachmentsDir)).toHaveLength(0);
      expect(store.getSessionImages('ws-1', 'agy', 'sess-1').size).toBe(0);
    } finally {
      store.close();
    }
  });

  it('expires attachments older than maxAgeMs and sweeps untracked disk files', () => {
    const homeDir = makeTempDir();
    const store = new DuneSqliteStore({ homeDir, maxAgeMs: 1000, gcIntervalMs: 0 });
    try {
      store.saveTurnImages({
        workspaceKey: 'ws-1',
        agentId: 'pi',
        sessionId: 'sess-old',
        turnIndex: 0,
        images: [{ token: '[#image1]', mimeType: 'image/png', data: PNG_1X1_BASE64 }],
      });
      const strayPath = path.join(store.attachmentsDir, 'stray-orphan.bin');
      fs.writeFileSync(strayPath, Buffer.from('stray'));

      const summary = store.runGarbageCollection(Date.now() + 5000);
      expect(summary.expiredRefs).toBe(1);
      expect(summary.removedOrphans).toBe(1);
      expect(summary.removedDiskFiles).toBe(1);
      expect(fs.existsSync(strayPath)).toBe(false);
    } finally {
      store.close();
    }
  });

  it('evicts least-recently-used attachments when exceeding maxTotalBytes', () => {
    const homeDir = makeTempDir();
    const size1 = Buffer.from(PNG_1X1_BASE64, 'base64').length;
    const size2 = Buffer.from(ALT_BYTES_BASE64, 'base64').length;
    const store = new DuneSqliteStore({
      homeDir,
      maxTotalBytes: Math.max(size1, size2),
      gcIntervalMs: 0,
    });
    try {
      store.saveTurnImages({
        workspaceKey: 'ws-1',
        agentId: 'agy',
        sessionId: 's1',
        turnIndex: 0,
        images: [{ token: '[#image1]', mimeType: 'image/png', data: PNG_1X1_BASE64 }],
      });
      store.saveTurnImages({
        workspaceKey: 'ws-1',
        agentId: 'agy',
        sessionId: 's2',
        turnIndex: 0,
        images: [{ token: '[#image1]', mimeType: 'image/png', data: ALT_BYTES_BASE64 }],
      });

      const summary = store.runGarbageCollection();
      expect(summary.evictedLru).toBeGreaterThanOrEqual(1);
      expect(fs.readdirSync(store.attachmentsDir)).toHaveLength(1);
    } finally {
      store.close();
    }
  });

  it('persists daily usage deltas and session keepalive overrides across reopen', () => {
    const homeDir = makeTempDir();
    const store1 = new DuneSqliteStore({ homeDir, gcIntervalMs: 0 });
    try {
      store1.addDailyUsage({
        date: '2026-12-14',
        workspaceKey: '/repo-a',
        agentId: 'agy',
        sessionId: 's1',
        title: 'First Title',
        inputTokens: 100,
        outputTokens: 25,
        cacheReadTokens: 400,
        costUsd: 1.25,
        costSource: 'reported',
      });
      store1.addDailyUsage({
        date: '2026-12-14',
        workspaceKey: '/repo-a',
        agentId: 'agy',
        sessionId: 's1',
        title: null,
        inputTokens: 50,
        outputTokens: 10,
        cacheReadTokens: 200,
        costUsd: 0.75,
        costSource: 'estimated',
      });
      store1.addDailyUsage({
        date: '2026-12-14',
        workspaceKey: '/repo-b',
        agentId: 'pi',
        sessionId: 's2',
        inputTokens: 30,
        outputTokens: 5,
        cacheReadTokens: 0,
      });
      store1.updateSessionTitle({
        workspaceKey: '/repo-b',
        agentId: 'pi',
        sessionId: 's2',
        title: 'Synced Title',
      });
      store1.setSessionKeepaliveEnabled('/repo-a', 'agy', 's1', false);
    } finally {
      store1.close();
    }

    const store2 = new DuneSqliteStore({ homeDir, gcIntervalMs: 0 });
    try {
      expect(store2.getDailyUsageSummary('2026-12-14')).toEqual({
        date: '2026-12-14',
        inputTokens: 180,
        outputTokens: 40,
        cacheReadTokens: 600,
        costUsd: 2,
        costSource: 'estimated',
      });
      const sessionRows = store2.getDailyUsageBySession('2026-12-14');
      expect(sessionRows).toHaveLength(2);
      expect(sessionRows.find((r) => r.sessionId === 's1')?.title).toBe('First Title');
      expect(sessionRows.find((r) => r.sessionId === 's2')?.title).toBe('Synced Title');
      expect(store2.getSessionKeepaliveEnabled('/repo-a', 'agy', 's1')).toBe(false);
      expect(store2.listDisabledKeepaliveSessions('/repo-a')).toEqual([
        { workspaceKey: '/repo-a', agentId: 'agy', sessionId: 's1' },
      ]);

      store2.deleteSessionData('/repo-a', 'agy', 's1');
      expect(store2.getSessionKeepaliveEnabled('/repo-a', 'agy', 's1')).toBeNull();
      // Daily usage stays intact even after deleting a session.
      expect(store2.getDailyUsageSummary('2026-12-14').inputTokens).toBe(180);

      const history = store2.getDailyUsageHistory(7);
      expect(history).toHaveLength(7);
      const match = history.find((d) => d.date === '2026-12-14');
      if (match) {
        expect(match.inputTokens).toBe(180);
        expect(match.cacheReadTokens).toBe(600);
      }
    } finally {
      store2.close();
    }
  });

  it('resolves calendar day/week/month ranges and aggregates usage across dates', () => {
    const wednesday = new Date(2026, 11, 16); // Wed Dec 16, 2026
    expect(resolveUsageRange('day', wednesday)).toMatchObject({
      range: 'day',
      startDate: '2026-12-16',
      endDate: '2026-12-16',
      prevKind: 'avg',
      prevLabel: 'vs 7-day avg',
    });
    expect(resolveUsageRange('week', wednesday)).toMatchObject({
      range: 'week',
      startDate: '2026-12-14',
      endDate: '2026-12-16',
      seriesStartDate: '2026-12-14',
      seriesEndDate: '2026-12-20',
      prevStartDate: '2026-12-07',
      prevEndDate: '2026-12-13',
      prevKind: 'total',
      prevLabel: 'vs last week',
    });
    expect(resolveUsageRange('month', wednesday)).toMatchObject({
      range: 'month',
      startDate: '2026-12-01',
      endDate: '2026-12-16',
      seriesStartDate: '2026-12-01',
      seriesEndDate: '2026-12-31',
      prevStartDate: '2026-11-01',
      prevEndDate: '2026-11-30',
      prevKind: 'total',
      prevLabel: 'vs last month',
    });

    const homeDir = makeTempDir();
    const store = new DuneSqliteStore({ homeDir, gcIntervalMs: 0 });
    try {
      store.addDailyUsage({
        date: '2026-12-14',
        workspaceKey: '/repo-a',
        agentId: 'agy',
        sessionId: 's1',
        title: 'Early',
        inputTokens: 100,
        outputTokens: 20,
        cacheReadTokens: 300,
        costUsd: 1.5,
        costSource: 'reported',
      });
      store.addDailyUsage({
        date: '2026-12-16',
        workspaceKey: '/repo-a',
        agentId: 'agy',
        sessionId: 's1',
        title: 'Latest',
        inputTokens: 50,
        outputTokens: 10,
        cacheReadTokens: 200,
        costUsd: 0.5,
        costSource: 'reported',
      });
      expect(store.getUsageSummaryByRange('2026-12-14', '2026-12-16')).toEqual({
        startDate: '2026-12-14',
        endDate: '2026-12-16',
        inputTokens: 150,
        outputTokens: 30,
        cacheReadTokens: 500,
        costUsd: 2,
        costSource: 'reported',
      });
      const rows = store.getUsageBySessionByRange('2026-12-14', '2026-12-16');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        workspaceKey: '/repo-a',
        agentId: 'agy',
        sessionId: 's1',
        title: 'Latest',
        inputTokens: 150,
        outputTokens: 30,
        cacheReadTokens: 500,
      });
      const series = store.getDailyUsageSeriesByRange('2026-12-14', '2026-12-20');
      expect(series).toHaveLength(7);
      expect(series[0].inputTokens).toBe(100);
      expect(series[1].inputTokens).toBe(0);
      expect(series[2].inputTokens).toBe(50);
    } finally {
      store.close();
    }
  });

  it('persists turn cacheDrop metadata across reopen and deletes it on deleteSessionData', () => {
    const homeDir = makeTempDir();
    const drop = {
      prevHitPercent: 92,
      hitPercent: 18,
      missedTokens: 41_000,
      promptTokens: 50_000,
      severity: 'danger' as const,
    };
    const store1 = new DuneSqliteStore({ homeDir, gcIntervalMs: 0 });
    try {
      store1.saveTurnCacheDrop({
        workspaceKey: '/repo-a',
        agentId: 'agy',
        sessionId: 's1',
        turnIndex: 3,
        cacheDrop: drop,
      });
    } finally {
      store1.close();
    }

    const store2 = new DuneSqliteStore({ homeDir, gcIntervalMs: 0 });
    try {
      const drops = store2.getSessionCacheDrops('/repo-a', 'agy', 's1');
      expect(drops.get(3)).toEqual(drop);

      store2.deleteSessionData('/repo-a', 'agy', 's1');
      expect(store2.getSessionCacheDrops('/repo-a', 'agy', 's1').size).toBe(0);
    } finally {
      store2.close();
    }
  });
});
