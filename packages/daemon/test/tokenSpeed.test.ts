import { describe, expect, it } from 'vitest';
import { estimateChunkTokens, TurnSpeedTracker } from '../src/tokenSpeed.js';

describe('tokenSpeed', () => {
  it('estimates mixed CJK and ASCII chunk tokens', () => {
    expect(estimateChunkTokens('')).toBe(0);
    expect(estimateChunkTokens('abcdefgh')).toBeCloseTo(2, 5);
    expect(estimateChunkTokens('你好世界')).toBeCloseTo(4, 5);
    expect(estimateChunkTokens('你好abcd')).toBeCloseTo(3, 5);
  });

  it('excludes TTFT and rounds final TPS to one decimal place', () => {
    const tracker = new TurnSpeedTracker();
    tracker.start(0);
    // 5 seconds of TTFT before the first token arrives
    expect(tracker.onTextChunk('hello world!', 5000)).toBeNull();
    // 1 second of actual generation producing 100 tokens -> 100.0 tok/s (not 16.7)
    const result = tracker.finish(100, 6000);
    expect(result.durationMs).toBe(1000);
    expect(result.tokensPerSecond).toBe(100);

    tracker.start(0);
    tracker.onTextChunk('hi', 1000);
    const fractional = tracker.finish(55, 2500);
    expect(fractional.tokensPerSecond).toBe(36.7);
  });

  it('excludes overlapping tool execution intervals without double-counting', () => {
    const tracker = new TurnSpeedTracker();
    tracker.start(0);
    tracker.onTextChunk('start', 1000);
    tracker.onToolStart('t1', 1500);
    tracker.onToolStart('t2', 2500);
    tracker.onToolEnd('t1', 4500);
    tracker.onToolEnd('t2', 5500); // total paused window = 1500..5500 = 4000ms
    const result = tracker.finish(120, 7000); // total since first token = 6000ms -> net = 2000ms
    expect(result.durationMs).toBe(2000);
    expect(result.tokensPerSecond).toBe(60);
  });

  it('throttles live TPS updates during streaming', () => {
    const tracker = new TurnSpeedTracker({ liveEmitIntervalMs: 350, minLiveDurationMs: 200 });
    tracker.start(1000);
    expect(tracker.onTextChunk('a'.repeat(40), 1100)).toBeNull(); // first token (genMs=0)
    const firstEmit = tracker.onTextChunk('a'.repeat(40), 1300); // genMs=200 >= 200 -> emits
    expect(firstEmit).not.toBeNull();
    expect(firstEmit!).toBeGreaterThan(0);
    const throttled = tracker.onTextChunk('a'.repeat(40), 1400); // only 100ms since last emit -> null
    expect(throttled).toBeNull();
    const nextEmit = tracker.onTextChunk('a'.repeat(40), 1700); // 400ms since last emit -> emits
    expect(nextEmit).not.toBeNull();
    expect(nextEmit!).toBeGreaterThan(0);
  });
});
