import type * as vscode from 'vscode';
import type {
  AcpToolCallPayload,
  PersistedSession,
  PersistedTurn,
} from '../shared/protocol.js';

const STORAGE_KEY = 'vscodeChat.sessions.v1';
const ACTIVE_KEY = 'vscodeChat.activeSessionId.v1';
const MAX_SESSIONS = 50;

export class SessionStore {
  private sessions: PersistedSession[];
  private activeSessionId: string | null;

  constructor(private readonly state: vscode.Memento) {
    const saved = state.get<PersistedSession[]>(STORAGE_KEY, []);
    this.sessions = saved.map((s) => ({
      ...s,
      turns: s.turns.map((t) => ({ ...t, isStreaming: false })),
    }));
    this.activeSessionId = state.get<string | null>(ACTIVE_KEY, null);
    if (this.activeSessionId && !this.sessions.some((s) => s.id === this.activeSessionId)) {
      this.activeSessionId = this.sessions[0]?.id ?? null;
    }
  }

  public getActiveSessionId(): string | null {
    return this.activeSessionId;
  }

  public getSessions(): PersistedSession[] {
    return this.sessions;
  }

  public ensureSession(sessionId: string): PersistedSession {
    let existing = this.sessions.find((s) => s.id === sessionId);
    if (!existing) {
      const now = Date.now();
      existing = {
        id: sessionId,
        title: 'New Chat',
        turns: [],
        createdAt: now,
        updatedAt: now,
      };
      this.sessions.unshift(existing);
      if (this.sessions.length > MAX_SESSIONS) {
        this.sessions = this.sessions.slice(0, MAX_SESSIONS);
      }
    }
    this.activeSessionId = sessionId;
    this.persist();
    return existing;
  }

  public setActiveSession(sessionId: string | null): void {
    this.activeSessionId = sessionId;
    this.persist();
  }

  public deleteSession(sessionId: string): void {
    this.sessions = this.sessions.filter((s) => s.id !== sessionId);
    if (this.activeSessionId === sessionId) {
      this.activeSessionId = this.sessions[0]?.id ?? null;
    }
    this.persist();
  }

  public appendUserTurn(sessionId: string, text: string): void {
    const session = this.ensureSession(sessionId);
    if (session.turns.length === 0) {
      session.title = text.trim().slice(0, 48) || 'New Chat';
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
    this.persist();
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
    }
    session.updatedAt = Date.now();
    this.persist();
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
    this.persist();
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
      this.persist();
    }
  }

  private persist(): void {
    void this.state.update(STORAGE_KEY, this.sessions);
    void this.state.update(ACTIVE_KEY, this.activeSessionId);
  }
}
