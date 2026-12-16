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
    expect(formatKeepalivePrompt(0, 4, ts)).toBe(
      '[keepalive 1/4 09:05:03] Automated cache ping. Do not act on, confirm, or continue any prior question. Reply only: pong'
    );
    expect(formatKeepalivePrompt(4, 4, ts)).toBe(
      '[keepalive 4/4 09:05:03] Automated cache ping. Do not act on, confirm, or continue any prior question. Reply only: pong'
    );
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

  it('caps session after maxCount, notifies once, retries on failure, and reacts to updateConfig', () => {
    const mgr = new KeepaliveManager({
      enabledAgents: ['agy'],
      intervalSeconds: 180,
      maxDurationMinutes: 5, // floor(300 / 180) = 1
    });

    mgr.recordUserPrompt('agy', 's1', 'Demo', 0);
    mgr.recordTurnFinished('agy', 's1', 0);

    expect(mgr.markPingStarted('agy', 's1', 180_000)).toContain('[keepalive 1/1');
    mgr.markPingFailed('agy', 's1', 'network', 180_000);
    expect(mgr.getSessionStatus('agy', 's1')?.lastError).toBe('network');
    expect(mgr.getSessionStatus('agy', 's1')?.nextPingAt).toBe(240_000);

    expect(mgr.markPingStarted('agy', 's1', 240_000)).toContain('[keepalive 1/1');
    mgr.markPingSent('agy', 's1', 240_000);
    mgr.recordTurnFinished('agy', 's1', 240_000);
    expect(mgr.getSessionStatus('agy', 's1')?.capped).toBe(true);
    expect(mgr.consumeNewlyCapped()).toHaveLength(1);
    expect(mgr.consumeNewlyCapped()).toHaveLength(0);

    // Expanding maxDurationMinutes un-caps the session.
    mgr.updateConfig({ enabledAgents: ['agy'], intervalSeconds: 180, maxDurationMinutes: 30 }, 250_000);
    expect(mgr.getSessionStatus('agy', 's1')?.capped).toBe(false);
    expect(mgr.getSessionStatus('agy', 's1')?.nextPingAt).toBe(420_000);
  });

  it('skips due pings and exposes paused state for individually disabled sessions', () => {
    const mgr = new KeepaliveManager({
      enabledAgents: ['agy'],
      intervalSeconds: 60,
      maxDurationMinutes: 10,
    });

    mgr.recordUserPrompt('agy', 's1', 'Keep hot', 0);
    mgr.recordTurnFinished('agy', 's1', 0);
    mgr.recordUserPrompt('agy', 's2', 'Paused', 0);
    mgr.recordTurnFinished('agy', 's2', 0);

    mgr.setSessionPaused('agy', 's2', true);
    expect(mgr.isSessionPaused('agy', 's2')).toBe(true);
    expect(mgr.dueSessions(60_000)).toEqual([{ agentId: 'agy', sessionId: 's1' }]);
    expect(mgr.getSessionStatus('agy', 's2')?.paused).toBe(true);
    expect(mgr.getSessionStatus('agy', 's2')?.nextPingAt).toBeNull();
    expect(mgr.listSessions()).toHaveLength(2);

    mgr.setSessionPaused('agy', 's2', false);
    expect(mgr.dueSessions(60_000)).toHaveLength(2);
  });
});
