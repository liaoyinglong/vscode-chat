import { isAgentId, type AgentId, type KeepaliveSessionStatus } from '@vscode-chat/shared/protocol';

export const DEFAULT_KEEPALIVE_AGENTS: AgentId[] = ['agy'];
export const DEFAULT_KEEPALIVE_INTERVAL_SECONDS = 150;
export const DEFAULT_KEEPALIVE_MAX_DURATION_MINUTES = 60;
export const DEFAULT_KEEPALIVE_MAX_CONCURRENT = 5;
export const KEEPALIVE_RETRY_MS = 60_000;

export interface KeepaliveConfig {
  enabledAgents: AgentId[];
  intervalSeconds: number;
  maxDurationMinutes: number;
  maxConcurrent: number;
}

export interface OpenSessionDescriptor {
  agentId: AgentId;
  sessionId: string;
  title: string;
  isStreaming: boolean;
}

interface TrackedSession {
  agentId: AgentId;
  sessionId: string;
  title: string;
  hasActivity: boolean;
  count: number;
  capped: boolean;
  idleSince: number | null;
  lastUserActivityAt: number;
  lastPingAt: number | null;
  nextPingAt: number | null;
  isStreaming: boolean;
  pendingUserTurn: boolean;
  sending: boolean;
  inKeepaliveTurn: boolean;
  generation: number;
  activePingGeneration: number | null;
  lastError: string | null;
}

export interface CappedSessionNotice {
  agentId: AgentId;
  sessionId: string;
  title: string;
  count: number;
  maxCount: number;
  maxDurationMinutes: number;
}

function sessionKey(agentId: AgentId, sessionId: string): string {
  return `${agentId}:${sessionId}`;
}

export function clampKeepaliveConfig(raw: Partial<KeepaliveConfig>): KeepaliveConfig {
  const agents = Array.isArray(raw.enabledAgents)
    ? Array.from(new Set(raw.enabledAgents.filter(isAgentId)))
    : [...DEFAULT_KEEPALIVE_AGENTS];

  const intervalSeconds =
    typeof raw.intervalSeconds === 'number' && Number.isFinite(raw.intervalSeconds)
      ? Math.min(3600, Math.max(30, Math.round(raw.intervalSeconds)))
      : DEFAULT_KEEPALIVE_INTERVAL_SECONDS;

  const maxDurationMinutes =
    typeof raw.maxDurationMinutes === 'number' && Number.isFinite(raw.maxDurationMinutes)
      ? Math.min(480, Math.max(5, Math.round(raw.maxDurationMinutes)))
      : DEFAULT_KEEPALIVE_MAX_DURATION_MINUTES;

  const maxConcurrent =
    typeof raw.maxConcurrent === 'number' && Number.isFinite(raw.maxConcurrent)
      ? Math.min(50, Math.max(1, Math.round(raw.maxConcurrent)))
      : DEFAULT_KEEPALIVE_MAX_CONCURRENT;

  return {
    enabledAgents: agents,
    intervalSeconds,
    maxDurationMinutes,
    maxConcurrent,
  };
}

export function computeMaxKeepaliveCount(config: KeepaliveConfig): number {
  return Math.max(1, Math.floor((config.maxDurationMinutes * 60) / config.intervalSeconds));
}

export function formatKeepalivePrompt(count: number, maxCount: number, now = Date.now()): string {
  const nextCount = Math.min(maxCount, count + 1);
  const d = new Date(now);
  const pad = (n: number) => String(n).padStart(2, '0');
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  return `[keepalive ${nextCount}/${maxCount} ${time}] Automated cache ping. Do not act on, confirm, or continue any prior question. Reply only: pong`;
}

export class KeepaliveManager {
  private config: KeepaliveConfig;
  private paused = false;
  private readonly pausedSessions = new Set<string>();
  private readonly sessions = new Map<string, TrackedSession>();
  private readonly notifiedCapped = new Set<string>();

  constructor(config: Partial<KeepaliveConfig> = {}) {
    this.config = clampKeepaliveConfig(config);
  }

  public getConfig(): KeepaliveConfig {
    return this.config;
  }

  public getMaxCount(): number {
    return computeMaxKeepaliveCount(this.config);
  }

  public getIntervalMs(): number {
    return this.config.intervalSeconds * 1000;
  }

  public getMaxDurationMs(): number {
    return this.config.maxDurationMinutes * 60 * 1000;
  }

  public getMaxConcurrent(): number {
    return this.config.maxConcurrent;
  }

  public isAgentEnabled(agentId: AgentId): boolean {
    return this.config.enabledAgents.includes(agentId);
  }

  public isPaused(): boolean {
    return this.paused;
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
  }

  public togglePaused(): boolean {
    this.paused = !this.paused;
    return this.paused;
  }

  public isSessionPaused(agentId: AgentId, sessionId: string): boolean {
    return this.pausedSessions.has(sessionKey(agentId, sessionId));
  }

  public setSessionPaused(agentId: AgentId, sessionId: string, paused: boolean): void {
    const key = sessionKey(agentId, sessionId);
    if (paused) {
      this.pausedSessions.add(key);
    } else {
      this.pausedSessions.delete(key);
    }
  }

  public updateConfig(raw: Partial<KeepaliveConfig>, now = Date.now()): void {
    this.config = clampKeepaliveConfig(raw);
    const maxCount = this.getMaxCount();
    const intervalMs = this.getIntervalMs();
    const maxDurationMs = this.getMaxDurationMs();

    for (const [key, session] of this.sessions.entries()) {
      if (!this.isAgentEnabled(session.agentId)) {
        this.sessions.delete(key);
        this.notifiedCapped.delete(key);
        continue;
      }

      if (!session.hasActivity || session.idleSince === null) {
        continue;
      }

      const elapsed = now - session.idleSince;
      if (session.count >= maxCount || elapsed >= maxDurationMs + intervalMs) {
        session.capped = true;
        session.nextPingAt = null;
      } else {
        session.capped = false;
        this.notifiedCapped.delete(key);
        if (!session.sending && !session.inKeepaliveTurn && !session.isStreaming && !session.pendingUserTurn) {
          const anchor = session.lastPingAt ?? session.idleSince;
          session.nextPingAt = anchor + intervalMs;
        }
      }
    }
  }

  /**
   * Refreshes title and streaming status for currently tracked sessions without
   * evicting sessions that have no open WS panel subscription.
   */
  public syncSessionStates(states: OpenSessionDescriptor[]): void {
    for (const item of states) {
      if (!this.isAgentEnabled(item.agentId)) {
        continue;
      }
      const key = sessionKey(item.agentId, item.sessionId);
      const existing = this.sessions.get(key);
      if (existing) {
        existing.title = item.title || existing.title;
        if (!existing.inKeepaliveTurn && !existing.sending) {
          existing.isStreaming = item.isStreaming;
          if (item.isStreaming) {
            existing.nextPingAt = null;
          }
        }
      }
    }
  }

  public removeSession(agentId: AgentId, sessionId: string): boolean {
    const key = sessionKey(agentId, sessionId);
    this.notifiedCapped.delete(key);
    return this.sessions.delete(key);
  }

  public clearSessions(): void {
    this.sessions.clear();
    this.notifiedCapped.clear();
  }

  public recordUserPrompt(
    agentId: AgentId,
    sessionId: string,
    title: string,
    now = Date.now()
  ): void {
    if (!this.isAgentEnabled(agentId)) {
      return;
    }
    const key = sessionKey(agentId, sessionId);
    const existing = this.sessions.get(key);
    this.notifiedCapped.delete(key);
    this.sessions.set(key, {
      agentId,
      sessionId,
      title: title || existing?.title || 'Thread',
      hasActivity: true,
      count: 0,
      capped: false,
      idleSince: null,
      lastUserActivityAt: now,
      lastPingAt: null,
      nextPingAt: null,
      isStreaming: true,
      pendingUserTurn: true,
      sending: existing?.sending ?? false,
      inKeepaliveTurn: existing?.inKeepaliveTurn ?? false,
      generation: (existing?.generation ?? 0) + 1,
      activePingGeneration: existing?.activePingGeneration ?? null,
      lastError: null,
    });
  }

  public recordAgentActivity(agentId: AgentId, sessionId: string, now = Date.now()): void {
    if (!this.isAgentEnabled(agentId)) {
      return;
    }
    const key = sessionKey(agentId, sessionId);
    const session = this.sessions.get(key);
    if (!session || session.inKeepaliveTurn || session.sending) {
      return;
    }
    session.isStreaming = true;
    session.generation += 1;
    session.count = 0;
    session.capped = false;
    session.idleSince = null;
    session.lastUserActivityAt = now;
    session.nextPingAt = null;
    session.lastError = null;
    this.notifiedCapped.delete(key);
  }

  public recordTurnFinished(agentId: AgentId, sessionId: string, now = Date.now()): void {
    if (!this.isAgentEnabled(agentId)) {
      return;
    }
    const key = sessionKey(agentId, sessionId);
    const session = this.sessions.get(key);
    if (!session || !session.hasActivity) {
      return;
    }

    const maxCount = this.getMaxCount();
    const intervalMs = this.getIntervalMs();
    const maxDurationMs = this.getMaxDurationMs();

    if (session.inKeepaliveTurn) {
      session.inKeepaliveTurn = false;
      if (session.pendingUserTurn || session.activePingGeneration !== session.generation) {
        return;
      }
      if (!session.sending) {
        const exceededDuration =
          session.idleSince !== null && now - session.idleSince >= maxDurationMs + intervalMs;
        if (session.count >= maxCount || exceededDuration) {
          session.capped = true;
          session.nextPingAt = null;
        } else {
          session.nextPingAt = (session.lastPingAt ?? now) + intervalMs;
        }
      }
      return;
    }

    // Normal user turn finished -> start a fresh idle streak.
    session.pendingUserTurn = false;
    session.isStreaming = false;
    session.count = 0;
    session.capped = false;
    session.idleSince = now;
    session.lastUserActivityAt = now;
    session.lastPingAt = null;
    session.lastError = null;
    session.nextPingAt = now + intervalMs;
    this.notifiedCapped.delete(key);
  }

  public recordResumedSession(
    agentId: AgentId,
    sessionId: string,
    title: string,
    lastActivityAt: number,
    hasTurns: boolean,
    now = Date.now(),
    isStreaming = false
  ): void {
    if (!this.isAgentEnabled(agentId) || !hasTurns) {
      return;
    }
    if (!Number.isFinite(lastActivityAt) || lastActivityAt <= 0) {
      return;
    }
    const key = sessionKey(agentId, sessionId);
    const existing = this.sessions.get(key);
    if (existing) {
      existing.title = title || existing.title;
      if (isStreaming && !existing.inKeepaliveTurn && !existing.sending) {
        existing.isStreaming = true;
        existing.nextPingAt = null;
      }
      return;
    }
    const elapsed = Math.max(0, now - lastActivityAt);
    if (elapsed >= this.getMaxDurationMs()) {
      return;
    }
    this.notifiedCapped.delete(key);
    this.sessions.set(key, {
      agentId,
      sessionId,
      title: title || 'Thread',
      hasActivity: true,
      count: 0,
      capped: false,
      idleSince: isStreaming ? null : lastActivityAt,
      lastUserActivityAt: lastActivityAt,
      lastPingAt: null,
      nextPingAt: isStreaming ? null : now + this.getIntervalMs(),
      isStreaming,
      pendingUserTurn: false,
      sending: false,
      inKeepaliveTurn: false,
      generation: 0,
      activePingGeneration: null,
      lastError: null,
    });
  }

  public recordTurnError(
    agentId: AgentId,
    sessionId: string,
    error: string,
    now = Date.now()
  ): void {
    const key = sessionKey(agentId, sessionId);
    const session = this.sessions.get(key);
    if (!session) {
      return;
    }
    if (session.inKeepaliveTurn) {
      const superseded =
        session.pendingUserTurn || session.activePingGeneration !== session.generation;
      session.inKeepaliveTurn = false;
      session.sending = false;
      session.activePingGeneration = null;
      if (superseded) {
        return;
      }
      session.lastError = error;
      session.nextPingAt = session.capped ? null : now + KEEPALIVE_RETRY_MS;
    } else if (session.hasActivity && session.idleSince === null) {
      session.pendingUserTurn = false;
      session.isStreaming = false;
      session.idleSince = now;
      session.nextPingAt = now + this.getIntervalMs();
    }
  }

  public isSessionDue(agentId: AgentId, sessionId: string, now = Date.now()): boolean {
    if (this.paused || !this.isAgentEnabled(agentId)) {
      return false;
    }
    const key = sessionKey(agentId, sessionId);
    if (this.pausedSessions.has(key)) {
      return false;
    }
    const session = this.sessions.get(key);
    if (!session) {
      return false;
    }
    if (
      !session.hasActivity ||
      session.capped ||
      session.sending ||
      session.inKeepaliveTurn ||
      session.isStreaming ||
      session.pendingUserTurn
    ) {
      return false;
    }
    if (session.nextPingAt === null || now < session.nextPingAt) {
      return false;
    }
    const maxCount = this.getMaxCount();
    const maxDurationMs = this.getMaxDurationMs();
    const exceededDuration =
      session.idleSince !== null &&
      now - session.idleSince >= maxDurationMs + this.getIntervalMs();
    if (session.count >= maxCount || exceededDuration) {
      session.capped = true;
      session.nextPingAt = null;
      return false;
    }
    return true;
  }

  public dueSessions(now = Date.now()): Array<{ agentId: AgentId; sessionId: string }> {
    if (this.paused) {
      return [];
    }
    const due: Array<{ agentId: AgentId; sessionId: string }> = [];

    for (const session of this.sessions.values()) {
      if (this.isSessionDue(session.agentId, session.sessionId, now)) {
        due.push({ agentId: session.agentId, sessionId: session.sessionId });
      }
    }
    return due;
  }

  public markPingStarted(agentId: AgentId, sessionId: string, now = Date.now()): string | null {
    const session = this.sessions.get(sessionKey(agentId, sessionId));
    if (!session) {
      return null;
    }
    session.sending = true;
    session.inKeepaliveTurn = true;
    session.activePingGeneration = session.generation;
    session.lastError = null;
    return formatKeepalivePrompt(session.count, this.getMaxCount(), now);
  }

  public markPingSent(agentId: AgentId, sessionId: string, now = Date.now()): void {
    const session = this.sessions.get(sessionKey(agentId, sessionId));
    if (!session) {
      return;
    }
    const superseded =
      session.pendingUserTurn ||
      session.isStreaming ||
      session.activePingGeneration !== session.generation;
    session.sending = false;
    session.activePingGeneration = null;
    if (superseded) {
      return;
    }
    const maxCount = this.getMaxCount();
    const maxDurationMs = this.getMaxDurationMs();
    session.count += 1;
    session.lastPingAt = now;
    session.lastError = null;

    const exceededDuration =
      session.idleSince !== null &&
      now - session.idleSince >= maxDurationMs + this.getIntervalMs();
    if (session.count >= maxCount || exceededDuration) {
      session.capped = true;
      session.nextPingAt = null;
    } else {
      session.nextPingAt = now + this.getIntervalMs();
    }
  }

  public markPingFailed(
    agentId: AgentId,
    sessionId: string,
    error: string,
    now = Date.now()
  ): void {
    const session = this.sessions.get(sessionKey(agentId, sessionId));
    if (!session) {
      return;
    }
    const superseded =
      session.pendingUserTurn ||
      session.isStreaming ||
      session.activePingGeneration !== session.generation;
    session.sending = false;
    session.inKeepaliveTurn = false;
    session.activePingGeneration = null;
    if (superseded) {
      return;
    }
    session.lastError = error;
    session.nextPingAt = session.capped ? null : now + KEEPALIVE_RETRY_MS;
  }

  public consumeNewlyCapped(): CappedSessionNotice[] {
    const notices: CappedSessionNotice[] = [];
    const maxCount = this.getMaxCount();
    for (const [key, session] of this.sessions.entries()) {
      if (session.capped && !this.notifiedCapped.has(key)) {
        this.notifiedCapped.add(key);
        notices.push({
          agentId: session.agentId,
          sessionId: session.sessionId,
          title: session.title,
          count: session.count,
          maxCount,
          maxDurationMinutes: this.config.maxDurationMinutes,
        });
      }
    }
    return notices;
  }

  public getSessionStatus(
    agentId: AgentId,
    sessionId: string | null
  ): KeepaliveSessionStatus | null {
    if (!sessionId || !this.isAgentEnabled(agentId)) {
      return null;
    }
    const key = sessionKey(agentId, sessionId);
    const session = this.sessions.get(key);
    if (!session || !session.hasActivity) {
      return null;
    }
    const effectivePaused = this.paused || this.pausedSessions.has(key);
    return {
      agentId: session.agentId,
      sessionId: session.sessionId,
      enabled: true,
      paused: effectivePaused,
      count: session.count,
      maxCount: this.getMaxCount(),
      maxDurationMinutes: this.config.maxDurationMinutes,
      capped: session.capped,
      nextPingAt:
        effectivePaused || session.isStreaming || session.pendingUserTurn
          ? null
          : session.nextPingAt,
      lastPingAt: session.lastPingAt,
      sending: session.sending,
      lastError: session.lastError,
    };
  }

  public listSessions(): Array<{
    agentId: AgentId;
    sessionId: string;
    title: string;
    hasActivity: boolean;
    count: number;
    maxCount: number;
    capped: boolean;
    paused: boolean;
    idleSince: number | null;
    lastUserActivityAt: number;
    lastPingAt: number | null;
    nextPingAt: number | null;
    sending: boolean;
    lastError: string | null;
  }> {
    const maxCount = this.getMaxCount();
    const out = [];
    for (const [key, session] of this.sessions.entries()) {
      const effectivePaused = this.paused || this.pausedSessions.has(key);
      out.push({
        agentId: session.agentId,
        sessionId: session.sessionId,
        title: session.title,
        hasActivity: session.hasActivity,
        count: session.count,
        maxCount,
        capped: session.capped,
        paused: effectivePaused,
        idleSince: session.idleSince,
        lastUserActivityAt: session.lastUserActivityAt,
        lastPingAt: session.lastPingAt,
        nextPingAt:
          effectivePaused || session.isStreaming || session.pendingUserTurn
            ? null
            : session.nextPingAt,
        sending: session.sending,
        lastError: session.lastError,
      });
    }
    return out;
  }
}
