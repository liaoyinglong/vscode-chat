import type { AcpToolCallPayload, PersistedTurn } from '@vscode-chat/shared/protocol';
import type {
  DaemonBroadcastEvent,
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
  const event = envelope.event;
  if (!event?.type) return { next: prev };
  if (!prev) return { next: prev };

  const profile = prev.profile;
  if (event.type === 'daemon/personalAgentUpdated') {
    if (event.payload?.personalAgentId !== profile.id) return { next: prev };
    return { next: prev, needsFullRefresh: true };
  }
  if (
    envelope.workspaceKey !== profile.workspaceKey ||
    envelope.agentId !== profile.backendAgentId
  ) {
    return { next: prev };
  }

  const payload = event.payload as Record<string, unknown> | undefined;
  const targetSessionId = typeof payload?.sessionId === 'string' ? payload.sessionId : null;
  const activeSessionId = profile.sessionId;
  if (targetSessionId && activeSessionId && targetSessionId !== activeSessionId)
    return { next: prev };

  if (event.type === 'acp/sessionConfig') {
    return {
      next: {
        ...prev,
        sessionConfig: (event.payload as { config: PersonalAgentStatePayload['sessionConfig'] })
          .config,
      },
    };
  }
  if (event.type === 'acp/connectionState') {
    const connection = event.payload as {
      state: PersonalAgentStatePayload['connectionState'];
      error?: string;
    };
    return {
      next: { ...prev, connectionState: connection.state, connectionError: connection.error },
    };
  }
  if (!payload) return { next: prev };

  if (event.type === 'daemon/userTurnAppended') {
    const sessionId = targetSessionId ?? activeSessionId;
    if (!sessionId) return { next: prev, needsFullRefresh: true };
    const user = event.payload as Extract<
      DaemonBroadcastEvent,
      { type: 'daemon/userTurnAppended' }
    >['payload'];
    const baseSession = prev.session ?? {
      id: sessionId,
      title: profile.name,
      createdAt: user.timestamp,
      updatedAt: user.timestamp,
      turns: [],
    };
    const lastUser = [...baseSession.turns].reverse().find((turn) => turn.role === 'user');
    if (
      lastUser?.text === user.prompt &&
      Math.abs(lastUser.createdAt - user.timestamp) < 2000 &&
      prev.isStreaming
    ) {
      return { next: prev };
    }
    return {
      next: {
        ...prev,
        isStreaming: true,
        session: {
          ...baseSession,
          id: sessionId,
          updatedAt: user.timestamp,
          turns: [
            ...baseSession.turns,
            {
              id: `${sessionId}-user-${user.timestamp}`,
              role: 'user',
              text: user.prompt,
              createdAt: user.timestamp,
              images: user.images,
              skillRefs: user.skillRefs,
              historyRefs: user.historyRefs,
              agentMessageFrom: user.agentMessageFrom,
            },
          ],
        },
      },
    };
  }

  if (!prev.session && event.type === 'acp/error') {
    const message = typeof payload.message === 'string' ? payload.message : 'Agent error';
    return { next: { ...prev, isStreaming: false }, error: message };
  }
  if (!prev.session) {
    return event.type.startsWith('acp/') && targetSessionId
      ? { next: prev, needsFullRefresh: true }
      : { next: prev };
  }
  const turns = [...prev.session.turns];
  const now = Date.now();
  const last = turns[turns.length - 1];
  const streamingAssistant = (): PersistedTurn =>
    last?.role === 'assistant' && last.isStreaming
      ? last
      : {
          id: `${prev.session!.id}-asst-${now}`,
          role: 'assistant',
          text: '',
          isStreaming: true,
          createdAt: now,
        };
  const putAssistant = (turn: PersistedTurn) => {
    if (last?.role === 'assistant' && last.isStreaming) turns[turns.length - 1] = turn;
    else turns.push(turn);
  };
  const nextState = (isStreaming: boolean) => ({
    ...prev,
    isStreaming,
    session: { ...prev.session!, turns, updatedAt: now },
  });

  if (event.type === 'acp/agentMessageChunk' || event.type === 'acp/agentThoughtChunk') {
    const current = streamingAssistant();
    const chunk = typeof payload.text === 'string' ? payload.text : '';
    putAssistant(
      event.type === 'acp/agentThoughtChunk'
        ? { ...current, thought: (current.thought ?? '') + chunk }
        : { ...current, text: current.text + chunk }
    );
    return { next: nextState(true) };
  }

  if (event.type === 'acp/toolCall') {
    const incoming = event.payload as AcpToolCallPayload;
    const merge = (existing: AcpToolCallPayload) =>
      ({
        ...existing,
        ...Object.fromEntries(Object.entries(incoming).filter(([, v]) => v !== undefined)),
        title: incoming.title || existing.title,
      }) as AcpToolCallPayload;
    // A late update belongs to the same call, not a newly created assistant bubble.
    for (let i = turns.length - 1; i >= 0; i--) {
      const turn = turns[i];
      const index =
        turn.toolCalls?.findIndex((call) => call.toolCallId === incoming.toolCallId) ?? -1;
      if (index >= 0 && turn.toolCalls) {
        const calls = [...turn.toolCalls];
        calls[index] = merge(calls[index]);
        turns[i] = { ...turn, toolCalls: calls };
        return { next: nextState(prev.isStreaming) };
      }
    }
    const current = streamingAssistant();
    putAssistant({ ...current, toolCalls: [...(current.toolCalls ?? []), incoming] });
    return { next: nextState(true) };
  }

  if (event.type === 'acp/turnFinished') {
    if (last?.role === 'assistant' && last.isStreaming) {
      turns[turns.length - 1] = {
        ...last,
        isStreaming: false,
        completedAt: now,
        stopReason: typeof payload.stopReason === 'string' ? payload.stopReason : undefined,
      };
    }
    return { next: nextState(false), needsFullRefresh: true };
  }

  if (event.type === 'acp/error') {
    const message = typeof payload.message === 'string' ? payload.message : 'Agent error';
    if (prev.isStreaming)
      putAssistant({
        ...streamingAssistant(),
        isStreaming: false,
        error: message,
        completedAt: now,
      });
    return { next: nextState(false), error: message };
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
