import { describe, expect, it } from 'vitest';
import { SessionStore } from '../src/sessionStore.js';

describe('SessionStore', () => {
  it('hydrates initial summaries sorted by updatedAt descending while skipping hidden IDs', () => {
    const store = new SessionStore(
      ['hidden-1'],
      [
        { id: 's-old', title: 'Old', createdAt: 1, updatedAt: 10 },
        { id: 'hidden-1', title: 'Hidden', createdAt: 1, updatedAt: 99 },
        { id: 's-new', title: 'New', createdAt: 1, updatedAt: 50 },
        { id: 's-new', title: 'Dup', createdAt: 1, updatedAt: 60 },
      ]
    );
    const sessions = store.getSessions();
    expect(sessions.map((s) => s.id)).toEqual(['s-new', 's-old']);
    expect(sessions[0].title).toBe('New');
  });

  it('tracks streaming lifecycle across user turn, chunks, tool calls, and finish', () => {
    const store = new SessionStore();
    const userIndex = store.appendUserTurn('s1', 'Hello world from user prompt');
    expect(userIndex).toBe(0);
    expect(store.getActiveSessionId()).toBe('s1');
    expect(store.isSessionStreaming('s1')).toBe(true);
    expect(store.isLoaded('s1')).toBe(true);
    expect(store.getSessions()[0].title).toBe('Hello world from user prompt');

    store.appendThoughtChunk('s1', 'Thinking ');
    store.appendThoughtChunk('s1', 'hard');
    store.appendAssistantChunk('s1', 'Hi ');
    store.appendAssistantChunk('s1', 'there!');

    store.upsertToolCall('s1', {
      sessionId: 's1',
      toolCallId: 'tc-1',
      title: 'Run command',
      status: 'pending',
    });
    store.upsertToolCall('s1', {
      sessionId: 's1',
      toolCallId: 'tc-1',
      title: 'Run command',
      status: 'completed',
      rawOutput: 'ok',
    });

    const asst = store.getSessions()[0].turns[1];
    expect(asst.thought).toBe('Thinking hard');
    expect(asst.text).toBe('Hi there!');
    expect(asst.toolCalls).toHaveLength(1);
    expect(asst.toolCalls?.[0].status).toBe('completed');
    expect(asst.toolCalls?.[0].rawOutput).toBe('ok');

    store.finishTurn('s1', 'end_turn');
    expect(store.isSessionStreaming('s1')).toBe(false);
    expect(asst.stopReason).toBe('end_turn');
    expect(typeof asst.completedAt).toBe('number');
  });

  it('records error on streaming turn or appends an error turn when idle', () => {
    const store = new SessionStore();
    store.appendUserTurn('s1', 'hi');
    store.recordError('s1', 'boom');
    expect(store.isSessionStreaming('s1')).toBe(false);
    expect(store.getSessions()[0].turns[1].error).toBe('boom');

    store.recordError('s1', 'second failure');
    expect(store.getSessions()[0].turns).toHaveLength(3);
    expect(store.getSessions()[0].turns[2].error).toBe('second failure');
  });

  it('preserves active unsaved session during syncFromAcp and hides deleted sessions', () => {
    const store = new SessionStore();
    store.appendUserTurn('local-active', 'unsaved draft');
    store.syncFromAcp([
      { sessionId: 'remote-1', title: 'Remote 1', cwd: '/repo', updatedAt: 100 },
      { sessionId: 'remote-2', title: 'Remote 2', cwd: '/repo', updatedAt: 50 },
    ]);
    expect(store.getSessions().map((s) => s.id)).toEqual([
      'local-active',
      'remote-1',
      'remote-2',
    ]);

    store.removeSession('remote-1');
    expect(store.getHiddenSessionIds()).toContain('remote-1');
    store.syncFromAcp([
      { sessionId: 'remote-1', title: 'Remote 1', cwd: '/repo', updatedAt: 200 },
    ]);
    expect(store.getSessions().some((s) => s.id === 'remote-1')).toBe(false);
  });

  it('updates an existing toolCallId on an earlier assistant turn instead of duplicating it', () => {
    const store = new SessionStore();
    store.appendUserTurn('s1', 'Ask me');
    store.upsertToolCall('s1', {
      sessionId: 's1',
      toolCallId: 'tc-ask',
      title: 'Run ask_question',
      status: 'in_progress',
    });
    store.appendUserTurn('s1', 'Option 1');
    store.upsertToolCall('s1', {
      sessionId: 's1',
      toolCallId: 'tc-ask',
      title: 'Run ask_question',
      status: 'completed',
      rawOutput: 'A1: Option 1',
    });

    const turns = store.getSessions()[0].turns;
    expect(turns[1].toolCalls).toHaveLength(1);
    expect(turns[1].toolCalls?.[0].status).toBe('completed');
    expect(turns[1].toolCalls?.[0].rawOutput).toBe('A1: Option 1');
    expect(
      turns.slice(2).some((t) => t.toolCalls?.some((c) => c.toolCallId === 'tc-ask'))
    ).toBe(false);
  });

  it('merges a completed ask_question with a new toolCallId into the earlier open matching ask_question', () => {
    const store = new SessionStore();
    const rawInput = { questions: [{ question: 'Ready?', options: ['Yes', 'No'] }] };
    store.appendUserTurn('s1', 'Ask me');
    store.upsertToolCall('s1', {
      sessionId: 's1',
      toolCallId: 'tc-ask-1',
      title: 'Run ask_question',
      status: 'in_progress',
      rawInput,
    });
    store.appendUserTurn('s1', 'Yes');
    store.upsertToolCall('s1', {
      sessionId: 's1',
      toolCallId: 'tc-ask-2',
      title: 'Run ask_question',
      status: 'in_progress',
      rawInput,
    });
    store.upsertToolCall('s1', {
      sessionId: 's1',
      toolCallId: 'tc-ask-2',
      title: 'Run ask_question',
      status: 'completed',
      rawOutput: 'A1: Yes',
    });

    const turns = store.getSessions()[0].turns;
    expect(turns[1].toolCalls).toHaveLength(1);
    expect(turns[1].toolCalls?.[0].status).toBe('completed');
    expect(turns[1].toolCalls?.[0].rawOutput).toBe('A1: Yes');
    expect(turns.slice(2).some((t) => (t.toolCalls?.length ?? 0) > 0)).toBe(false);
  });

  it('stores skillRefs on appended user turns when provided', () => {
    const store = new SessionStore();
    const skillRefs = [{ name: 'skill:upskill', filePath: '/skills/upskill/SKILL.md' }];
    store.appendUserTurn('s1', '/skill:upskill', undefined, skillRefs);
    expect(store.getSessions()[0].turns[0].skillRefs).toEqual(skillRefs);
  });

  it('derives replyState, activeTool, and lastTurnError from SessionStore', () => {
    const store = new SessionStore();
    expect(store.getSessionReplyState('missing')).toEqual({
      state: 'idle',
      activeTool: null,
      lastTurnError: null,
    });

    store.appendUserTurn('s1', 'hello');
    expect(store.getSessionReplyState('s1')).toEqual({
      state: 'responding',
      activeTool: null,
      lastTurnError: null,
    });

    store.upsertToolCall('s1', {
      sessionId: 's1',
      toolCallId: 't1',
      title: 'Read file',
      kind: 'read',
      status: 'in_progress',
    });
    expect(store.getSessionReplyState('s1')).toEqual({
      state: 'running_tool',
      activeTool: 'Read file',
      lastTurnError: null,
    });

    store.upsertToolCall('s1', {
      sessionId: 's1',
      toolCallId: 't1',
      title: 'Read file',
      kind: 'read',
      status: 'completed',
    });
    expect(store.getSessionReplyState('s1').state).toBe('responding');

    store.recordError('s1', 'rate limit');
    expect(store.getSessionReplyState('s1')).toEqual({
      state: 'error',
      activeTool: null,
      lastTurnError: 'rate limit',
    });

    store.appendUserTurn('s1', 'retry');
    store.finishTurn('s1', 'end_turn');
    expect(store.getSessionReplyState('s1')).toEqual({
      state: 'idle',
      activeTool: null,
      lastTurnError: null,
    });
  });
});
