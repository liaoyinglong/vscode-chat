import { describe, expect, it } from 'vitest';
import type { PersonalApprovalItem } from '@vscode-chat/shared/daemonProtocol';
import {
  extractReplyDraft,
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
      base({ sessionId: 'idle-big', todayUsage: { inputTokens: 9000, outputTokens: 0, cacheReadTokens: 0 } }),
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
