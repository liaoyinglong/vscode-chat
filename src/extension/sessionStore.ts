import type {
  AcpToolCallPayload,
  PersistedSession,
  PersistedTurn,
} from '../shared/protocol.js';
import type { AcpSessionSummary } from './acpClient.js';

const MAX_SESSIONS = 50;

/**
 * In-memory session cache backed by ACP (`session/list` + `session/load`).
 * No duplicate local persistence in VSCode workspaceState.
 */
export class SessionStore {
  private sessions: PersistedSession[] = [];
  private activeSessionId: string | null = null;
  private readonly loadedSessions = new Set<string>();
  private readonly hiddenSessionIds = new Set<string>();

  constructor(initialHiddenIds?: string[]) {
    if (initialHiddenIds) {
      for (const id of initialHiddenIds) {
        if (id) {
          this.hiddenSessionIds.add(id);
        }
      }
    }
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

  public appendUserTurn(sessionId: string, text: string): void {
    const session = this.ensureSession(sessionId);
    if (session.turns.length === 0) {
      session.title = text.trim().slice(0, 48) || 'New Thread';
    }
    session.turns.push({
      id: `user-${Date.now()}`,
      role: 'user',
      text,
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
    const turn = this.getOrCreateStreamingTurn(sessionId);
    turn.toolCalls ??= [];
    const existing = turn.toolCalls.find((t) => t.toolCallId === toolCall.toolCallId);
    if (existing) {
      existing.title = toolCall.title || existing.title;
      existing.kind = toolCall.kind ?? existing.kind;
      existing.status = toolCall.status ?? existing.status;
      existing.rawInput = toolCall.rawInput ?? existing.rawInput;
      existing.rawOutput = toolCall.rawOutput ?? existing.rawOutput;
      existing.locations = toolCall.locations ?? existing.locations;
      existing.diff = toolCall.diff ?? existing.diff;
    } else {
      turn.toolCalls.push({ ...toolCall });
    }
    this.touchSession(sessionId);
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
