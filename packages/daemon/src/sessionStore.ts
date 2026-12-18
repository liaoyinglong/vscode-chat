import { Context, Effect, Layer } from 'effect';
import type {
  AcpToolCallPayload,
  AgentMessageFrom,
  CacheDropInfo,
  HistorySessionRef,
  PersistedSession,
  PersistedTurn,
  PersistedTurnImage,
  PersistedTurnSkillRef,
} from '@vscode-chat/shared/protocol';
import type { AcpSessionSummary } from './acpClient.js';

export interface CachedSessionSummary {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
}

export type SessionReplyStatus = 'idle' | 'responding' | 'running_tool' | 'error';

export interface SessionReplyState {
  state: SessionReplyStatus;
  activeTool: string | null;
  lastTurnError: string | null;
}

const MAX_SESSIONS = 50;

/**
 * In-memory session cache backed by ACP (`session/list` + `session/load`).
 * Optional lightweight summary hydration avoids an empty history drawer on reload
 * without persisting full conversation turns in VSCode workspaceState.
 */
function getAskQuestionSignature(rawInput: unknown): string | null {
  if (!rawInput || typeof rawInput !== 'object' || Array.isArray(rawInput)) {
    return null;
  }
  const questions = (rawInput as Record<string, unknown>).questions;
  if (!Array.isArray(questions) || questions.length === 0) {
    return null;
  }
  const normalized = questions.map((q) => {
    const rec = q && typeof q === 'object' ? (q as Record<string, unknown>) : {};
    return {
      q: typeof rec.question === 'string' ? rec.question.trim() : '',
      o: Array.isArray(rec.options)
        ? rec.options.map((opt) => (typeof opt === 'string' ? opt.trim() : ''))
        : [],
    };
  });
  return JSON.stringify(normalized);
}

function isOpenToolCallStatus(status?: string): boolean {
  return !status || status === 'pending' || status === 'in_progress';
}

export class SessionStore {
  private sessions: PersistedSession[] = [];
  private activeSessionId: string | null = null;
  private readonly loadedSessions = new Set<string>();
  private readonly hiddenSessionIds = new Set<string>();

  constructor(initialHiddenIds?: string[], initialSummaries?: CachedSessionSummary[]) {
    if (initialHiddenIds) {
      for (const id of initialHiddenIds) {
        if (id) {
          this.hiddenSessionIds.add(id);
        }
      }
    }
    if (initialSummaries && initialSummaries.length > 0) {
      const seen = new Set<string>();
      const hydrated: PersistedSession[] = [];
      for (const item of initialSummaries) {
        if (!item?.id || seen.has(item.id) || this.hiddenSessionIds.has(item.id)) {
          continue;
        }
        seen.add(item.id);
        hydrated.push({
          id: item.id,
          title: item.title || 'Untitled',
          turns: [],
          createdAt: Number.isFinite(item.createdAt) ? item.createdAt : Date.now(),
          updatedAt: Number.isFinite(item.updatedAt) ? item.updatedAt : Date.now(),
        });
      }
      hydrated.sort((a, b) => b.updatedAt - a.updatedAt);
      this.sessions = hydrated.slice(0, MAX_SESSIONS);
    }
  }

  public getSessionSummaries(): CachedSessionSummary[] {
    return this.sessions.slice(0, MAX_SESSIONS).map((s) => ({
      id: s.id,
      title: s.title,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
    }));
  }

  public getHiddenSessionIds(): string[] {
    return Array.from(this.hiddenSessionIds);
  }

  public removeSession(sessionId: string): void {
    this.hiddenSessionIds.add(sessionId);
    this.sessions = this.sessions.filter((s) => s.id !== sessionId);
    this.loadedSessions.delete(sessionId);
    if (this.activeSessionId === sessionId) {
      this.activeSessionId = null;
    }
  }

  public getActiveSessionId(): string | null {
    return this.activeSessionId;
  }

  public getSessions(): PersistedSession[] {
    return this.sessions;
  }

  public isLoaded(sessionId: string): boolean {
    return this.loadedSessions.has(sessionId);
  }

  public isSessionStreaming(sessionId: string): boolean {
    const session = this.sessions.find((s) => s.id === sessionId);
    if (!session || session.turns.length === 0) {
      return false;
    }
    const last = session.turns[session.turns.length - 1];
    return last.role === 'assistant' && Boolean(last.isStreaming);
  }

  public getSessionReplyState(sessionId: string): SessionReplyState {
    const session = this.sessions.find((s) => s.id === sessionId);
    if (!session || session.turns.length === 0) {
      return { state: 'idle', activeTool: null, lastTurnError: null };
    }
    const last = session.turns[session.turns.length - 1];
    if (last.role !== 'assistant') {
      return { state: 'idle', activeTool: null, lastTurnError: null };
    }
    if (last.isStreaming) {
      const toolCalls = last.toolCalls ?? [];
      for (let i = toolCalls.length - 1; i >= 0; i -= 1) {
        const tool = toolCalls[i];
        if (tool.status === 'in_progress' || tool.status === 'pending') {
          const label = tool.title?.trim() || tool.kind?.trim() || 'Tool';
          return { state: 'running_tool', activeTool: label, lastTurnError: null };
        }
      }
      return { state: 'responding', activeTool: null, lastTurnError: null };
    }
    if (last.error) {
      return { state: 'error', activeTool: null, lastTurnError: last.error };
    }
    return { state: 'idle', activeTool: null, lastTurnError: null };
  }

  public syncFromAcp(acpSessions: AcpSessionSummary[]): void {
    const existingById = new Map(this.sessions.map((s) => [s.id, s]));
    const next: PersistedSession[] = [];
    const seen = new Set<string>();

    for (const item of acpSessions.slice(0, MAX_SESSIONS)) {
      if (this.hiddenSessionIds.has(item.sessionId)) {
        continue;
      }
      const prev = existingById.get(item.sessionId);
      next.push({
        id: item.sessionId,
        title: item.title || prev?.title || 'Untitled',
        turns: prev?.turns ?? [],
        createdAt: prev?.createdAt ?? item.updatedAt,
        updatedAt: Math.max(prev?.updatedAt ?? 0, item.updatedAt),
      });
      seen.add(item.sessionId);
    }

    // Preserve an active unsaved/newly-created session if ACP list hasn't indexed it yet.
    if (this.activeSessionId && !seen.has(this.activeSessionId)) {
      const active = existingById.get(this.activeSessionId);
      if (active) {
        next.unshift(active);
      }
    }

    this.sessions = next;
  }

  public setSessionTurns(sessionId: string, turns: PersistedTurn[]): void {
    const session = this.ensureSession(sessionId, false);
    session.turns = turns;
    this.loadedSessions.add(sessionId);
  }

  public ensureSession(sessionId: string, setActive = true): PersistedSession {
    let existing = this.sessions.find((s) => s.id === sessionId);
    if (!existing) {
      const now = Date.now();
      existing = {
        id: sessionId,
        title: 'New Thread',
        turns: [],
        createdAt: now,
        updatedAt: now,
      };
      this.sessions.unshift(existing);
      if (this.sessions.length > MAX_SESSIONS) {
        this.sessions = this.sessions.slice(0, MAX_SESSIONS);
      }
      this.loadedSessions.add(sessionId);
    }
    if (setActive) {
      this.activeSessionId = sessionId;
    }
    return existing;
  }

  public setActiveSession(sessionId: string | null): void {
    this.activeSessionId = sessionId;
  }

  public appendUserTurn(
    sessionId: string,
    text: string,
    images?: PersistedTurnImage[],
    skillRefs?: PersistedTurnSkillRef[],
    historyRefs?: HistorySessionRef[],
    agentMessageFrom?: AgentMessageFrom
  ): number {
    const session = this.ensureSession(sessionId);
    if (session.turns.length === 0) {
      session.title = text.trim().slice(0, 48) || 'New Thread';
    }
    const userTurnIndex = session.turns.length;
    session.turns.push({
      id: `user-${Date.now()}`,
      role: 'user',
      text,
      ...(images && images.length > 0 ? { images } : {}),
      ...(skillRefs && skillRefs.length > 0 ? { skillRefs } : {}),
      ...(historyRefs && historyRefs.length > 0 ? { historyRefs } : {}),
      ...(agentMessageFrom ? { agentMessageFrom } : {}),
      createdAt: Date.now(),
    });
    session.turns.push({
      id: `asst-${Date.now()}`,
      role: 'assistant',
      text: '',
      thought: '',
      toolCalls: [],
      isStreaming: true,
      createdAt: Date.now(),
    });
    session.updatedAt = Date.now();
    this.loadedSessions.add(sessionId);
    return userTurnIndex;
  }

  public appendAssistantChunk(sessionId: string, text: string): void {
    const turn = this.getOrCreateStreamingTurn(sessionId);
    turn.text += text;
    this.touchSession(sessionId);
  }

  public appendThoughtChunk(sessionId: string, text: string): void {
    const turn = this.getOrCreateStreamingTurn(sessionId);
    turn.thought = (turn.thought ?? '') + text;
    this.touchSession(sessionId);
  }

  public upsertToolCall(sessionId: string, toolCall: AcpToolCallPayload): void {
    const session = this.sessions.find((s) => s.id === sessionId);
    let existing: AcpToolCallPayload | undefined;
    if (session) {
      for (let i = session.turns.length - 1; i >= 0; i -= 1) {
        const candidateTurn = session.turns[i];
        if (candidateTurn.role !== 'assistant' || !candidateTurn.toolCalls) {
          continue;
        }
        const found = candidateTurn.toolCalls.find(
          (t) => t.toolCallId === toolCall.toolCallId
        );
        if (found) {
          existing = found;
          break;
        }
      }
      if (!existing) {
        const incomingSig = getAskQuestionSignature(toolCall.rawInput);
        if (incomingSig) {
          for (let i = session.turns.length - 1; i >= 0; i -= 1) {
            const candidateTurn = session.turns[i];
            if (candidateTurn.role !== 'assistant' || !candidateTurn.toolCalls) {
              continue;
            }
            const found = candidateTurn.toolCalls.find(
              (t) =>
                isOpenToolCallStatus(t.status) &&
                getAskQuestionSignature(t.rawInput) === incomingSig
            );
            if (found) {
              existing = found;
              break;
            }
          }
        }
      }
    }
    if (existing) {
      existing.toolCallId = toolCall.toolCallId || existing.toolCallId;
      existing.title = toolCall.title || existing.title;
      existing.kind = toolCall.kind ?? existing.kind;
      existing.status = toolCall.status ?? existing.status;
      existing.rawInput = toolCall.rawInput ?? existing.rawInput;
      existing.rawOutput = toolCall.rawOutput ?? existing.rawOutput;
      existing.locations = toolCall.locations ?? existing.locations;
      existing.diff = toolCall.diff ?? existing.diff;
      this.touchSession(sessionId);
      return;
    }
    const turn = this.getOrCreateStreamingTurn(sessionId);
    turn.toolCalls ??= [];
    turn.toolCalls.push({ ...toolCall });
    this.touchSession(sessionId);
  }

  public setLastAssistantCacheDrop(sessionId: string, cacheDrop: CacheDropInfo): number | null {
    const session = this.sessions.find((s) => s.id === sessionId);
    if (!session) {
      return null;
    }
    for (let i = session.turns.length - 1; i >= 0; i -= 1) {
      if (session.turns[i].role === 'assistant') {
        session.turns[i].cacheDrop = cacheDrop;
        return i;
      }
    }
    return null;
  }

  public finishTurn(sessionId: string, stopReason: string): void {
    const session = this.sessions.find((s) => s.id === sessionId);
    if (!session) {
      return;
    }
    const last = session.turns[session.turns.length - 1];
    if (last && last.role === 'assistant') {
      last.isStreaming = false;
      last.stopReason = stopReason;
      last.completedAt = Date.now();
    }
    session.updatedAt = Date.now();
  }

  public recordError(sessionId: string | undefined, message: string): void {
    const targetId = sessionId ?? this.activeSessionId;
    if (!targetId) {
      return;
    }
    const session = this.sessions.find((s) => s.id === targetId);
    if (!session) {
      return;
    }
    const last = session.turns[session.turns.length - 1];
    if (last && last.role === 'assistant' && last.isStreaming) {
      last.isStreaming = false;
      last.error = message;
      last.completedAt = Date.now();
    } else {
      session.turns.push({
        id: `err-${Date.now()}`,
        role: 'assistant',
        text: '',
        error: message,
        isStreaming: false,
        createdAt: Date.now(),
      });
    }
    session.updatedAt = Date.now();
  }

  private getOrCreateStreamingTurn(sessionId: string): PersistedTurn {
    const session = this.ensureSession(sessionId);
    const last = session.turns[session.turns.length - 1];
    if (last && last.role === 'assistant' && last.isStreaming) {
      return last;
    }
    const turn: PersistedTurn = {
      id: `asst-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: 'assistant',
      text: '',
      thought: '',
      toolCalls: [],
      isStreaming: true,
      createdAt: Date.now(),
    };
    session.turns.push(turn);
    return turn;
  }

  private touchSession(sessionId: string): void {
    const session = this.sessions.find((s) => s.id === sessionId);
    if (session) {
      session.updatedAt = Date.now();
    }
  }
}

export class SessionStoreService extends Context.Service<SessionStoreService, SessionStore>()(
  'duneagent/SessionStoreService'
) {}

export function makeSessionStoreLayer(store?: SessionStore): Layer.Layer<SessionStoreService> {
  return Layer.succeed(SessionStoreService, store ?? new SessionStore());
}
