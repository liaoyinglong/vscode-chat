const CJK_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/g;

/**
 * Lightweight mixed CJK / ASCII token estimate for live streaming throughput.
 * Returns a fractional estimate so small chunks accumulate smoothly without
 * jittering between 0 and 1.
 */
export function estimateChunkTokens(text: string): number {
  if (!text) {
    return 0;
  }
  const cjkMatches = text.match(CJK_RE);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;
  const otherCount = Math.max(0, text.length - cjkCount);
  return cjkCount * 1.0 + otherCount / 4;
}

function roundOneDecimal(value: number): number {
  return Math.round(value * 10) / 10;
}

export interface TurnSpeedOptions {
  readonly liveEmitIntervalMs?: number;
  readonly minLiveDurationMs?: number;
  readonly minFinalDurationMs?: number;
}

/**
 * Tracks net model generation duration and token throughput for a single turn:
 * - Excludes TTFT (time before first text/thought chunk arrives).
 * - Excludes overlapping tool execution windows (`onToolStart` / `onToolEnd`).
 * - Provides throttled live estimates during streaming and exact TPS at turn end.
 */
export class TurnSpeedTracker {
  private readonly liveEmitIntervalMs: number;
  private readonly minLiveDurationMs: number;
  private readonly minFinalDurationMs: number;

  private turnStartedAt: number | null = null;
  private firstTokenAt: number | null = null;
  private estimatedOutTokens = 0;
  private lastLiveEmitAt = 0;
  private readonly activeTools = new Set<string>();
  private toolPausedAt: number | null = null;
  private toolDurationMs = 0;

  constructor(options: TurnSpeedOptions = {}) {
    this.liveEmitIntervalMs = options.liveEmitIntervalMs ?? 350;
    this.minLiveDurationMs = options.minLiveDurationMs ?? 200;
    this.minFinalDurationMs = options.minFinalDurationMs ?? 100;
  }

  public start(nowMs = Date.now()): void {
    this.turnStartedAt = nowMs;
    this.firstTokenAt = null;
    this.estimatedOutTokens = 0;
    this.lastLiveEmitAt = 0;
    this.activeTools.clear();
    this.toolPausedAt = null;
    this.toolDurationMs = 0;
  }

  public reset(): void {
    this.turnStartedAt = null;
    this.firstTokenAt = null;
    this.estimatedOutTokens = 0;
    this.lastLiveEmitAt = 0;
    this.activeTools.clear();
    this.toolPausedAt = null;
    this.toolDurationMs = 0;
  }

  public onToolStart(toolCallId: string, nowMs = Date.now()): void {
    if (this.turnStartedAt === null || this.firstTokenAt === null) {
      return;
    }
    if (this.activeTools.size === 0) {
      this.toolPausedAt = nowMs;
    }
    this.activeTools.add(toolCallId);
  }

  public onToolEnd(toolCallId: string, nowMs = Date.now()): void {
    if (!this.activeTools.delete(toolCallId)) {
      return;
    }
    if (this.activeTools.size === 0 && this.toolPausedAt !== null) {
      this.toolDurationMs += Math.max(0, nowMs - this.toolPausedAt);
      this.toolPausedAt = null;
    }
  }

  /**
   * Records a streamed text or thought chunk and returns a new live TPS
   * estimate when the throttle window has elapsed (otherwise `null`).
   */
  public onTextChunk(text: string, nowMs = Date.now()): number | null {
    if (this.turnStartedAt === null) {
      this.turnStartedAt = nowMs;
    }
    if (this.firstTokenAt === null) {
      this.firstTokenAt = nowMs;
    }
    // If text arrives while a tool was still marked open, close the pause so
    // active token streaming is counted cleanly.
    if (this.toolPausedAt !== null && this.activeTools.size > 0) {
      this.toolDurationMs += Math.max(0, nowMs - this.toolPausedAt);
      this.toolPausedAt = nowMs;
    }
    this.estimatedOutTokens += estimateChunkTokens(text);
    if (this.estimatedOutTokens <= 0) {
      return null;
    }
    if (nowMs - this.lastLiveEmitAt < this.liveEmitIntervalMs) {
      return null;
    }
    const genMs = this.getGenerationMs(nowMs);
    if (genMs === null || genMs < this.minLiveDurationMs) {
      return null;
    }
    const tps = roundOneDecimal(this.estimatedOutTokens / (genMs / 1000));
    if (tps <= 0) {
      return null;
    }
    this.lastLiveEmitAt = nowMs;
    return tps;
  }

  public getGenerationMs(nowMs = Date.now()): number | null {
    const start = this.firstTokenAt ?? this.turnStartedAt;
    if (start === null) {
      return null;
    }
    const openPause = this.toolPausedAt !== null ? Math.max(0, nowMs - this.toolPausedAt) : 0;
    return Math.max(0, nowMs - start - this.toolDurationMs - openPause);
  }

  public finish(
    exactOutputTokens: number,
    nowMs = Date.now()
  ): { tokensPerSecond: number | null; durationMs: number | null } {
    const totalDurationMs = this.turnStartedAt !== null ? Math.max(0, nowMs - this.turnStartedAt) : null;
    const genMs = this.getGenerationMs(nowMs);
    let tokensPerSecond: number | null = null;
    if (genMs !== null && genMs >= this.minFinalDurationMs && exactOutputTokens > 0) {
      const tps = roundOneDecimal(exactOutputTokens / (genMs / 1000));
      if (tps > 0) {
        tokensPerSecond = tps;
      }
    }
    this.reset();
    return {
      tokensPerSecond,
      durationMs: genMs !== null && genMs > 0 ? genMs : totalDurationMs,
    };
  }
}
