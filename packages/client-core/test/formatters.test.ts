import { describe, expect, it } from 'vitest';
import type {
  DaemonBroadcastEvent,
  PersonalAgentStatePayload,
} from '@vscode-chat/shared/daemonProtocol';
import type { PersonalApprovalItem } from '@vscode-chat/shared/daemonProtocol';
import {
  extractReplyDraft,
  applyPersonalAgentLiveEvent,
  formatCompactTokens,
  formatUptime,
  formatUsd,
  parseNewChatCommand,
  sortDashboardSessions,
  type DashboardSession,
} from '../src/index.js';

describe('client-core formatters', () => {
  it('formats tokens, USD cost, and uptime concisely', () => {
    expect(formatCompactTokens(0)).toBe('0');
    expect(formatCompactTokens(15_400)).toBe('15.4K');
    expect(formatCompactTokens(2_345_000)).toBe('2.35M');
    expect(formatUsd(null)).toBe('—');
    expect(formatUsd(0.0025)).toBe('$0.0025');
    expect(formatUsd(1.5)).toBe('$1.50');
    expect(formatUptime(90 * 60_000)).toBe('1h 30m');
    expect(formatUptime(26 * 60 * 60_000)).toBe('1d 2h');
  });

  it('extracts editable reply_draft fields from approval payload', () => {
    const approval: PersonalApprovalItem = {
      id: 'ap-1',
      personalAgentId: 'default',
      kind: 'reply_draft',
      title: 'Comment on WMA-2917',
      summary: 'Deployed to prod',
      payload: {
        target: 'jira',
        issueKey: 'WMA-2917',
        url: 'https://eradahcapital.atlassian.net/browse/WMA-2917',
        draftBody: 'Deployed in release/2026.12.',
      },
      status: 'pending',
      decisionNote: null,
      result: null,
      createdAt: 1,
      decidedAt: null,
    };

    expect(extractReplyDraft(approval)).toEqual({
      target: 'jira',
      targetId: 'WMA-2917',
      url: 'https://eradahcapital.atlassian.net/browse/WMA-2917',
      bodyKey: 'draftBody',
      body: 'Deployed in release/2026.12.',
    });
  });

  it('prioritizes attention-needed and active sessions ahead of idle ones', () => {
    const base = (overrides: Partial<DashboardSession>): DashboardSession => ({
      workspaceKey: '/repo',
      agentId: 'agy',
      sessionId: 's',
      title: 'Session',
      modelId: null,
      modelName: null,
      effortId: null,
      effortLabel: null,
      contextUsage: null,
      costUsd: null,
      costSource: null,
      estimatedCacheSavedUsd: null,
      isOpen: false,
      hasActivity: false,
      count: 0,
      maxCount: 24,
      capped: false,
      paused: false,
      globalPaused: false,
      keepaliveEnabled: false,
      createdAt: null,
      idleSince: null,
      lastPingAt: null,
      nextPingAt: null,
      sending: false,
      lastError: null,
      replyState: 'idle',
      activeTool: null,
      lastTurnError: null,
      unreadCount: 0,
      needsAttention: false,
      todayUsage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 },
      periodUsage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 },
      ...overrides,
    });

    const sorted = sortDashboardSessions([
      base({
        sessionId: 'idle-big',
        todayUsage: { inputTokens: 9000, outputTokens: 0, cacheReadTokens: 0 },
      }),
      base({ sessionId: 'running', replyState: 'responding' }),
      base({ sessionId: 'attention', needsAttention: true }),
    ]);

    expect(sorted.map((s) => s.sessionId)).toEqual(['attention', 'running', 'idle-big']);
  });

  it('parses Alma-style /new commands without matching /news', () => {
    expect(parseNewChatCommand('/new')).toEqual({ matched: true, rest: '' });
    expect(parseNewChatCommand('  /NEW   check today jira  ')).toEqual({
      matched: true,
      rest: 'check today jira',
    });
    expect(parseNewChatCommand('/news update')).toEqual({ matched: false, rest: '' });
    expect(parseNewChatCommand('hello')).toEqual({ matched: false, rest: '' });
  });
});

describe('personal chat live events', () => {
  const state = (): PersonalAgentStatePayload => ({
    profile: {
      id: 'main',
      name: 'Personal',
      persona: '',
      backendAgentId: 'pi',
      sessionId: 's',
      workspaceCwd: '/repo',
      workspaceKey: '/repo',
      autoApproveProjectDispatch: false,
      autoApproveWorkspaces: [],
      maxAutoTurnsPerTask: 10,
      dispatchCooldownSeconds: 0,
      updatedAt: 1,
    },
    connectionState: 'ready',
    session: { id: 's', title: 'Chat', turns: [], createdAt: 1, updatedAt: 1 },
    sessionConfig: null,
    isStreaming: false,
    tasks: [],
    approvals: [],
    memories: [],
    events: [],
    summaries: [],
  });

  const apply = (prev: PersonalAgentStatePayload, event: DaemonBroadcastEvent) =>
    applyPersonalAgentLiveEvent(prev, {
      type: 'event',
      workspaceKey: '/repo',
      agentId: 'pi',
      event,
    }).next!;

  it('keeps images and references, merges tool updates and text into the same live turn', () => {
    let next = apply(state(), {
      type: 'daemon/userTurnAppended',
      payload: {
        sessionId: 's',
        prompt: 'check [#image1]',
        timestamp: 12,
        images: [
          { token: '[#image1]', mimeType: 'image/png', dataUrl: 'data:image/png;base64,aGVsbG8=' },
        ],
        skillRefs: [{ name: 'review', filePath: '/repo/SKILL.md' }],
      },
    });
    const previous = next;
    next = apply(next, {
      type: 'acp/toolCall',
      payload: {
        sessionId: 's',
        toolCallId: 'read',
        title: 'Read',
        rawInput: { path: 'a.ts' },
        status: 'in_progress',
      },
    });
    next = apply(next, {
      type: 'acp/agentThoughtChunk',
      payload: { sessionId: 's', text: 'Thinking' },
    });
    next = apply(next, {
      type: 'acp/agentMessageChunk',
      payload: { sessionId: 's', text: '**hello' },
    });
    next = apply(next, {
      type: 'acp/toolCall',
      payload: {
        sessionId: 's',
        toolCallId: 'read',
        title: '',
        rawOutput: 'ok',
        status: 'completed',
      },
    });
    next = apply(next, { type: 'acp/agentMessageChunk', payload: { sessionId: 's', text: '**' } });
    expect(previous.session!.turns).toHaveLength(1);
    expect(next.session!.turns).toHaveLength(2);
    expect(next.session!.turns[0]).toMatchObject({
      images: [{ token: '[#image1]' }],
      skillRefs: [{ name: 'review' }],
    });
    expect(next.session!.turns[1]).toMatchObject({
      text: '**hello**',
      thought: 'Thinking',
      toolCalls: [
        { title: 'Read', status: 'completed', rawInput: { path: 'a.ts' }, rawOutput: 'ok' },
      ],
      isStreaming: true,
    });
    next = apply(next, {
      type: 'acp/turnFinished',
      payload: { sessionId: 's', stopReason: 'end_turn' },
    });
    expect(next.isStreaming).toBe(false);
    expect(next.session!.turns[1]).toMatchObject({ isStreaming: false, stopReason: 'end_turn' });
  });

  it('does not add chunks from archived sessions and closes an errored assistant row', () => {
    const initial = apply(state(), {
      type: 'daemon/userTurnAppended',
      payload: { sessionId: 's', prompt: 'test', timestamp: 12 },
    });
    expect(
      apply(initial, {
        type: 'acp/agentMessageChunk',
        payload: { sessionId: 'old', text: 'wrong chat' },
      })
    ).toBe(initial);
    const next = apply(initial, {
      type: 'acp/error',
      payload: { sessionId: 's', message: 'Disconnected' },
    });
    expect(next.isStreaming).toBe(false);
    expect(next.session!.turns.at(-1)).toMatchObject({
      role: 'assistant',
      isStreaming: false,
      error: 'Disconnected',
    });
  });
});
