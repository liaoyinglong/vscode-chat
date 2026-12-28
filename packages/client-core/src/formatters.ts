import type {
  PersonalAgentStatePayload,
  PersonalApprovalItem,
} from '@vscode-chat/shared/daemonProtocol';
import type {
  DaemonWsEventEnvelope,
  DashboardPayload,
  DashboardSession,
  PersonalAgentSummary,
  ReplyDraftDetails,
  TokenUsage,
} from './types.js';

export function totalTokens(usage: TokenUsage | null | undefined): number {
  if (!usage) {
    return 0;
  }
  return (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0) + (usage.cacheReadTokens ?? 0);
}

export function formatCompactTokens(value: number): string {
  if (!Number.isFinite(value) || value <= 0) {
    return '0';
  }
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(2)}M`;
  }
  if (value >= 1_000) {
    return `${(value / 1_000).toFixed(1)}K`;
  }
  return String(Math.round(value));
}

export function formatUsd(cost: number | null | undefined): string {
  if (cost === null || cost === undefined || !Number.isFinite(cost)) {
    return '—';
  }
  if (cost < 0.01 && cost > 0) {
    return `$${cost.toFixed(4)}`;
  }
  return `$${cost.toFixed(2)}`;
}

export function formatUptime(uptimeMs: number): string {
  if (!Number.isFinite(uptimeMs) || uptimeMs < 0) {
    return '0m';
  }
  const totalMinutes = Math.floor(uptimeMs / 60_000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) {
    return `${days}d ${hours}h`;
  }
  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  return `${minutes}m`;
}

function asNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

const DRAFT_BODY_KEYS = ['draftBody', 'body', 'comment', 'replyText', 'message', 'text'] as const;

export function extractReplyDraft(approval: PersonalApprovalItem): ReplyDraftDetails | null {
  if (approval.kind !== 'reply_draft') {
    return null;
  }
  const payload = approval.payload ?? {};
  const target =
    asNonEmptyString(payload.target) ??
    asNonEmptyString(payload.platform) ??
    asNonEmptyString(payload.channel) ??
    'external';
  const targetId =
    asNonEmptyString(payload.issueKey) ??
    asNonEmptyString(payload.pageId) ??
    asNonEmptyString(payload.targetId) ??
    asNonEmptyString(payload.recipient) ??
    null;
  const url = asNonEmptyString(payload.url) ?? asNonEmptyString(payload.targetUrl) ?? null;

  let bodyKey: string = 'draftBody';
  let body = '';
  for (const key of DRAFT_BODY_KEYS) {
    const candidate = payload[key];
    if (typeof candidate === 'string') {
      bodyKey = key;
      body = candidate;
      break;
    }
  }

  return { target, targetId, url, bodyKey, body };
}

export function summarizePersonalAgent(
  state: PersonalAgentStatePayload | null | undefined,
  maxRecentTurns = 20
): PersonalAgentSummary {
  if (!state) {
    return { pendingApprovals: [], resolvedApprovals: [], recentTurns: [] };
  }
  const pendingApprovals = state.approvals.filter((a) => a.status === 'pending');
  const resolvedApprovals = state.approvals.filter((a) => a.status !== 'pending');
  const turns = state.session?.turns ?? [];
  const recentTurns = maxRecentTurns > 0 ? turns.slice(-maxRecentTurns) : turns;
  return { pendingApprovals, resolvedApprovals, recentTurns };
}

/**
 * Parses Alma-style `/new` or `/new <initial prompt>` commands without matching `/news`.
 */
export function parseNewChatCommand(text: string): { matched: boolean; rest: string } {
  const trimmed = text.trim();
  if (trimmed.length < 4 || trimmed.slice(0, 4).toLowerCase() !== '/new') {
    return { matched: false, rest: '' };
  }
  const rest = trimmed.slice(4);
  if (rest.length === 0) {
    return { matched: true, rest: '' };
  }
  if (/^\s/.test(rest)) {
    return { matched: true, rest: rest.trim() };
  }
  return { matched: false, rest: '' };
}

export function applyPersonalAgentLiveEvent(
  prev: PersonalAgentStatePayload | null,
  envelope: DaemonWsEventEnvelope
): { next: PersonalAgentStatePayload | null; error?: string; needsFullRefresh?: boolean } {
  const event = envelope.event as { type?: string; payload?: Record<string, unknown> };
  if (!event?.type) {
    return { next: prev };
  }

  if (event.type === 'daemon/personalAgentUpdated') {
    return { next: prev, needsFullRefresh: true };
  }

  if (!prev) {
    return { next: prev };
  }

  const profile = prev.profile;
  if (
    envelope.workspaceKey !== profile.workspaceKey ||
    envelope.agentId !== profile.backendAgentId
  ) {
    return { next: prev };
  }

  const payload = event.payload ?? {};
  const targetSessionId = typeof payload.sessionId === 'string' ? payload.sessionId : null;
  const activeSessionId = prev.session?.id ?? profile.sessionId;
  if (targetSessionId && activeSessionId && targetSessionId !== activeSessionId) {
    return { next: prev };
  }

  if (event.type === 'acp/turnStarted' || event.type === 'daemon/userTurnAppended') {
    const prompt = typeof payload.prompt === 'string' ? payload.prompt : '';
    const timestamp = typeof payload.timestamp === 'number' ? payload.timestamp : Date.now();
    const sessionId = targetSessionId ?? activeSessionId ?? 'personal';
    const baseSession = prev.session ?? {
      id: sessionId,
      title: profile.name,
      createdAt: timestamp,
      updatedAt: timestamp,
      turns: [],
    };
    return {
      next: {
        ...prev,
        isStreaming: true,
        session: {
          ...baseSession,
          updatedAt: timestamp,
          turns: [
            ...baseSession.turns,
            {
              id: `${sessionId}-user-${timestamp}`,
              role: 'user',
              text: prompt,
              createdAt: timestamp,
            },
          ],
        },
      },
    };
  }

  if (event.type === 'acp/agentMessageChunk' || event.type === 'acp/agentThoughtChunk') {
    if (!prev.session) {
      return { next: prev, needsFullRefresh: true };
    }
    const textChunk = typeof payload.text === 'string' ? payload.text : '';
    const isThought = event.type === 'acp/agentThoughtChunk';
    const nextTurns = [...prev.session.turns];
    const last = nextTurns[nextTurns.length - 1];
    if (last && last.role === 'assistant' && last.isStreaming) {
      nextTurns[nextTurns.length - 1] = {
        ...last,
        text: isThought ? last.text : `${last.text}${textChunk}`,
        thought: isThought ? `${last.thought ?? ''}${textChunk}` : last.thought,
      };
    } else {
      nextTurns.push({
        id: `${prev.session.id}-asst-${Date.now()}`,
        role: 'assistant',
        text: isThought ? '' : textChunk,
        thought: isThought ? textChunk : undefined,
        isStreaming: true,
        createdAt: Date.now(),
      });
    }
    return {
      next: {
        ...prev,
        isStreaming: true,
        session: { ...prev.session, turns: nextTurns, updatedAt: Date.now() },
      },
    };
  }

  if (event.type === 'acp/toolCall') {
    if (!prev.session) {
      return { next: prev, needsFullRefresh: true };
    }
    const toolCallId =
      typeof payload.toolCallId === 'string'
        ? payload.toolCallId
        : `tc-${Date.now()}`;
    const title = typeof payload.title === 'string' ? payload.title : 'Tool call';
    const status = typeof payload.status === 'string' ? payload.status : 'in_progress';
    const kind = typeof payload.kind === 'string' ? payload.kind : undefined;

    const nextTurns = [...prev.session.turns];
    let last = nextTurns[nextTurns.length - 1];
    if (!last || last.role !== 'assistant' || !last.isStreaming) {
      last = {
        id: `${prev.session.id}-asst-${Date.now()}`,
        role: 'assistant',
        text: '',
        toolCalls: [],
        isStreaming: true,
        createdAt: Date.now(),
      };
      nextTurns.push(last);
    }
    const existing = [...(last.toolCalls ?? [])];
    const idx = existing.findIndex((c) => c.toolCallId === toolCallId);
    const updatedCall = {
      ...(idx >= 0 ? existing[idx]! : {}),
      toolCallId,
      title,
      status,
      ...(kind ? { kind } : {}),
    };
    if (idx >= 0) {
      existing[idx] = updatedCall as (typeof existing)[number];
    } else {
      existing.push(updatedCall as (typeof existing)[number]);
    }
    nextTurns[nextTurns.length - 1] = {
      ...last,
      toolCalls: existing,
    };
    return {
      next: {
        ...prev,
        isStreaming: true,
        session: { ...prev.session, turns: nextTurns, updatedAt: Date.now() },
      },
    };
  }

  if (event.type === 'acp/turnFinished') {
    if (!prev.session) {
      return { next: { ...prev, isStreaming: false }, needsFullRefresh: true };
    }
    const nextTurns = [...prev.session.turns];
    const last = nextTurns[nextTurns.length - 1];
    if (last && last.role === 'assistant') {
      nextTurns[nextTurns.length - 1] = {
        ...last,
        isStreaming: false,
        completedAt: Date.now(),
      };
    }
    return {
      next: {
        ...prev,
        isStreaming: false,
        session: { ...prev.session, turns: nextTurns, updatedAt: Date.now() },
      },
      needsFullRefresh: true,
    };
  }

  if (event.type === 'acp/error') {
    const message = typeof payload.message === 'string' ? payload.message : 'Agent error';
    return {
      next: { ...prev, isStreaming: false },
      error: message,
    };
  }

  return { next: prev };
}

export function sortDashboardSessions(sessions: readonly DashboardSession[]): DashboardSession[] {
  return [...sessions].sort((a, b) => {
    const aPriority = a.needsAttention ? 3 : a.replyState !== 'idle' ? 2 : a.isOpen ? 1 : 0;
    const bPriority = b.needsAttention ? 3 : b.replyState !== 'idle' ? 2 : b.isOpen ? 1 : 0;
    if (aPriority !== bPriority) {
      return bPriority - aPriority;
    }
    return totalTokens(b.todayUsage) - totalTokens(a.todayUsage);
  });
}

export function summarizeDashboard(payload: DashboardPayload | null | undefined): {
  todayTotalTokens: number;
  periodTotalTokens: number;
  activeSessionCount: number;
  attentionSessionCount: number;
  sortedSessions: DashboardSession[];
} {
  if (!payload) {
    return {
      todayTotalTokens: 0,
      periodTotalTokens: 0,
      activeSessionCount: 0,
      attentionSessionCount: 0,
      sortedSessions: [],
    };
  }
  const sortedSessions = sortDashboardSessions(payload.sessions ?? []);
  return {
    todayTotalTokens: totalTokens(payload.todayUsage),
    periodTotalTokens: totalTokens(payload.periodUsage),
    activeSessionCount: sortedSessions.filter((s) => s.replyState !== 'idle' || s.sending).length,
    attentionSessionCount: sortedSessions.filter((s) => s.needsAttention).length,
    sortedSessions,
  };
}
