import { describe, expect, it } from 'vitest';
import {
  clampKeepaliveConfig,
  computeMaxKeepaliveCount,
  formatKeepalivePrompt,
  KeepaliveManager,
} from '../src/keepalive.js';

describe('keepalive helpers', () => {
  it('clamps interval, duration, and concurrency bounds and filters invalid agent IDs', () => {
    const cfg = clampKeepaliveConfig({
      enabledAgents: ['pi', 'invalid' as 'agy', 'pi', 'agy'],
      intervalSeconds: 5,
      maxDurationMinutes: 9999,
      maxConcurrent: 999,
    });
    expect(cfg).toEqual({
      enabledAgents: ['pi', 'agy'],
      intervalSeconds: 30,
      maxDurationMinutes: 480,
      maxConcurrent: 50,
    });
    expect(clampKeepaliveConfig({ maxConcurrent: 0 }).maxConcurrent).toBe(1);
    expect(clampKeepaliveConfig({}).maxConcurrent).toBe(5);
  });

  it('computes max count with minimum of 1 and formats keepalive prompt', () => {
    expect(
      computeMaxKeepaliveCount({
        enabledAgents: ['agy'],
        intervalSeconds: 150,
        maxDurationMinutes: 10,
        maxConcurrent: 5,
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

  it('ignores disabled agents, preserves sessions across syncSessionStates, and removes via removeSession', () => {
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
    mgr.syncSessionStates([]);
    expect(mgr.dueSessions(120_000)).toEqual([{ agentId: 'agy', sessionId: 's1' }]);

    expect(mgr.removeSession('agy', 's1')).toBe(true);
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

  it('restarts keepalive countdown on resume only when within maxDurationMinutes', () => {
    const mgr = new KeepaliveManager({
      enabledAgents: ['agy'],
      intervalSeconds: 60,
      maxDurationMinutes: 10, // 600_000 ms
    });

    // Empty session or disabled agent should not start keepalive.
    mgr.recordResumedSession('agy', 'empty', 'Empty', 500_000, false, 600_000);
    expect(mgr.getSessionStatus('agy', 'empty')).toBeNull();
    mgr.recordResumedSession('pi', 's-pi', 'Pi', 500_000, true, 600_000);
    expect(mgr.getSessionStatus('pi', 's-pi')).toBeNull();

    // Expired session (elapsed >= maxDurationMs) should not start keepalive.
    mgr.recordResumedSession('agy', 'expired', 'Old', 100_000, true, 700_000);
    expect(mgr.getSessionStatus('agy', 'expired')).toBeNull();

    // Within deadline (elapsed = 300_000 < 600_000): restarts countdown.
    mgr.recordResumedSession('agy', 'fresh', 'Fresh', 300_000, true, 600_000);
    const status = mgr.getSessionStatus('agy', 'fresh');
    expect(status?.nextPingAt).toBe(660_000);
    expect(status?.count).toBe(0);
    expect(status?.capped).toBe(false);

    // Calling again while already tracked preserves existing schedule.
    mgr.recordResumedSession('agy', 'fresh', 'Fresh Renamed', 550_000, true, 620_000);
    expect(mgr.getSessionStatus('agy', 'fresh')?.nextPingAt).toBe(660_000);
    expect(mgr.dueSessions(660_000)).toEqual([{ agentId: 'agy', sessionId: 'fresh' }]);
  });

  it('does not ping while streaming via syncSessionStates, reactive agent activity, or resume', () => {
    const mgr = new KeepaliveManager({
      enabledAgents: ['agy'],
      intervalSeconds: 60,
      maxDurationMinutes: 10,
    });

    mgr.recordUserPrompt('agy', 's1', 'Reactive', 0);
    mgr.recordTurnFinished('agy', 's1', 1_000);
    expect(mgr.dueSessions(61_000)).toEqual([{ agentId: 'agy', sessionId: 's1' }]);

    // Reactive / background turn starts without a user prompt.
    mgr.recordAgentActivity('agy', 's1', 30_000);
    expect(mgr.dueSessions(120_000)).toEqual([]);
    expect(mgr.getSessionStatus('agy', 's1')?.nextPingAt).toBeNull();

    // Streaming flag reported by syncSessionStates also blocks pings.
    mgr.recordUserPrompt('agy', 's2', 'Streaming', 0);
    mgr.recordTurnFinished('agy', 's2', 1_000);
    mgr.syncSessionStates([
      { agentId: 'agy', sessionId: 's1', title: 'Reactive', isStreaming: true },
      { agentId: 'agy', sessionId: 's2', title: 'Streaming', isStreaming: true },
    ]);
    expect(mgr.dueSessions(120_000)).toEqual([]);

    // Resuming an already-streaming session must not schedule a ping.
    mgr.recordResumedSession('agy', 's3', 'Resumed Streaming', 50_000, true, 60_000, true);
    expect(mgr.dueSessions(200_000)).toEqual([]);
    expect(mgr.getSessionStatus('agy', 's3')?.nextPingAt).toBeNull();
  });

  it('tracks lastUserActivityAt on user turns without advancing it on keepalive pings', () => {
    const mgr = new KeepaliveManager({
      enabledAgents: ['agy'],
      intervalSeconds: 60,
      maxDurationMinutes: 10,
    });

    mgr.recordUserPrompt('agy', 's1', 'Demo', 1_000);
    mgr.recordTurnFinished('agy', 's1', 2_000);
    expect(mgr.listSessions()[0]?.lastUserActivityAt).toBe(2_000);

    expect(mgr.markPingStarted('agy', 's1', 62_000)).toContain('[keepalive 1/10');
    mgr.markPingSent('agy', 's1', 62_500);
    mgr.recordTurnFinished('agy', 's1', 62_500);
    expect(mgr.listSessions()[0]?.lastUserActivityAt).toBe(2_000);
  });

  it('does not let an in-flight keepalive completion schedule pings during a concurrent user turn', () => {
    const mgr = new KeepaliveManager({
      enabledAgents: ['agy'],
      intervalSeconds: 60,
      maxDurationMinutes: 10,
    });

    mgr.recordUserPrompt('agy', 's1', 'Race', 0);
    mgr.recordTurnFinished('agy', 's1', 1_000);

    // Keepalive ping starts.
    expect(mgr.markPingStarted('agy', 's1', 61_000)).toContain('[keepalive 1/10');
    // User sends a real prompt while keepalive is still in flight.
    mgr.recordUserPrompt('agy', 's1', 'Race', 62_000);
    // Keepalive turn finishes and its sendPrompt resolves before the user turn ends.
    mgr.recordTurnFinished('agy', 's1', 63_000);
    mgr.markPingSent('agy', 's1', 63_500);

    // Must remain suppressed while the user turn is still running.
    expect(mgr.dueSessions(300_000)).toEqual([]);
    expect(mgr.getSessionStatus('agy', 's1')?.nextPingAt).toBeNull();

    // Once the user turn actually finishes, idle countdown resumes normally.
    mgr.recordTurnFinished('agy', 's1', 100_000);
    expect(mgr.dueSessions(159_999)).toEqual([]);
    expect(mgr.dueSessions(160_000)).toEqual([{ agentId: 'agy', sessionId: 's1' }]);
  });
});
