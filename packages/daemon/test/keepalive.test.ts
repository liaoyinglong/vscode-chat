import { describe, expect, it } from 'vitest';
import {
  clampKeepaliveConfig,
  computeMaxKeepaliveCount,
  formatKeepalivePrompt,
  KeepaliveManager,
} from '../src/keepalive.js';

describe('keepalive helpers', () => {
  it('clamps interval and duration bounds and filters invalid agent IDs', () => {
    const cfg = clampKeepaliveConfig({
      enabledAgents: ['pi', 'invalid' as 'agy', 'pi', 'agy'],
      intervalSeconds: 5,
      maxDurationMinutes: 9999,
    });
    expect(cfg).toEqual({
      enabledAgents: ['pi', 'agy'],
      intervalSeconds: 30,
      maxDurationMinutes: 480,
    });
  });

  it('computes max count with minimum of 1 and formats keepalive prompt', () => {
    expect(
      computeMaxKeepaliveCount({
        enabledAgents: ['agy'],
        intervalSeconds: 150,
        maxDurationMinutes: 10,
      })
    ).toBe(4);
    const ts = new Date(2026, 0, 1, 9, 5, 3).getTime();
    expect(formatKeepalivePrompt(0, 4, ts)).toBe('reply ok (1/4 09:05:03)');
    expect(formatKeepalivePrompt(4, 4, ts)).toBe('reply ok (4/4 09:05:03)');
  });
});

describe('KeepaliveManager', () => {
  it('schedules idle pings only after user turn finishes and respects pause', () => {
    const mgr = new KeepaliveManager({
      enabledAgents: ['agy'],
      intervalSeconds: 60,
      maxDurationMinutes: 5,
    });

    mgr.recordUserPrompt('agy', 's1', 'Demo', 0);
    expect(mgr.dueSessions(120_000)).toEqual([]);

    mgr.recordTurnFinished('agy', 's1', 1_000);
    expect(mgr.dueSessions(60_999)).toEqual([]);
    expect(mgr.dueSessions(61_000)).toEqual([{ agentId: 'agy', sessionId: 's1' }]);

    mgr.setPaused(true);
    expect(mgr.dueSessions(61_000)).toEqual([]);
    mgr.togglePaused();
    expect(mgr.dueSessions(61_000)).toEqual([{ agentId: 'agy', sessionId: 's1' }]);
  });

  it('ignores disabled agents and removes closed sessions on syncOpenSessions', () => {
    const mgr = new KeepaliveManager({
      enabledAgents: ['agy'],
      intervalSeconds: 60,
      maxDurationMinutes: 5,
    });

    mgr.recordUserPrompt('pi', 's-pi', 'Pi thread', 0);
    mgr.recordTurnFinished('pi', 's-pi', 1_000);
    expect(mgr.dueSessions(120_000)).toEqual([]);

    mgr.recordUserPrompt('agy', 's1', 'Agy thread', 0);
    mgr.recordTurnFinished('agy', 's1', 1_000);
    mgr.syncOpenSessions([]);
    expect(mgr.dueSessions(120_000)).toEqual([]);
  });
});
