import type {
  DaemonBroadcastEvent,
  PersonalApprovalItem,
  PersonalAgentStatePayload,
} from '@vscode-chat/shared/daemonProtocol';
import type { AgentId, PersistedTurn } from '@vscode-chat/shared/protocol';

export type UsageRange = 'day' | 'week' | 'month';
export type ReplyState = 'idle' | 'responding' | 'running_tool' | 'error';

export interface DaemonHealth {
  ok: boolean;
  version: string;
  pid: number;
  port: number;
  uptimeMs: number;
  activeClients: number;
  activeSubscriptions: number;
  workspaces: string[];
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
}

export interface DailyUsagePoint extends TokenUsage {
  date: string;
  costUsd?: number | null;
  costSource?: 'reported' | 'estimated' | null;
}

export interface ContextUsage {
  usedTokens: number;
  contextWindow: number;
  usedPercent: number;
  avgCacheHitPercent: number | null;
  lastCacheHitPercent: number | null;
  tokensPerSecond: number | null;
  costUsd: number | null;
}

export interface DashboardSession {
  workspaceKey: string;
  agentId: AgentId;
  sessionId: string;
  title: string;
  modelId: string | null;
  modelName: string | null;
  effortId: string | null;
  effortLabel: string | null;
  contextUsage: ContextUsage | null;
  costUsd: number | null;
  costSource: 'reported' | 'estimated' | null;
  estimatedCacheSavedUsd: number | null;
  isOpen: boolean;
  hasActivity: boolean;
  count: number;
  maxCount: number;
  capped: boolean;
  paused: boolean;
  globalPaused: boolean;
  keepaliveEnabled: boolean;
  createdAt: number | null;
  idleSince: number | null;
  lastPingAt: number | null;
  nextPingAt: number | null;
  sending: boolean;
  lastError: string | null;
  replyState: ReplyState;
  activeTool: string | null;
  lastTurnError: string | null;
  unreadCount: number;
  needsAttention: boolean;
  todayUsage: TokenUsage;
  periodUsage: TokenUsage;
}

export interface QuotaWindow {
  id?: string;
  label?: string;
  usedPercent: number;
  resetAt?: number | string | null;
  resetsAt?: number | string | null;
  resetTime?: string | null;
}

export interface QuotaProviderState {
  groupName?: string;
  windows?: QuotaWindow[];
  checkedAt?: number | string | null;
  error?: string | null;
}

export interface DashboardDaemonMeta {
  pid: number;
  port: number;
  uptimeMs: number;
  activeClients: number;
  workspaceCount: number;
  globalKeepalivePaused: boolean;
}

export interface DashboardPayload {
  daemon: DashboardDaemonMeta;
  range: UsageRange;
  todayUsage: DailyUsagePoint;
  usageHistory: DailyUsagePoint[];
  periodUsage: TokenUsage & {
    startDate: string;
    endDate: string;
    costUsd?: number | null;
    costSource?: 'reported' | 'estimated' | null;
  };
  periodSeries: DailyUsagePoint[];
  previousPeriodTotal: number;
  previousPeriodLabel: string;
  quotas: Record<string, QuotaProviderState | undefined>;
  pricingUpdatedAt: number | null;
  sessions: DashboardSession[];
}

export interface DaemonWsEventEnvelope {
  type: 'event';
  workspaceKey: string;
  agentId: AgentId;
  event: DaemonBroadcastEvent | { type: string; payload?: Record<string, unknown> };
}

export interface ReplyDraftDetails {
  target: string;
  targetId: string | null;
  url: string | null;
  bodyKey: string;
  body: string;
}

export interface PersonalAgentSummary {
  pendingApprovals: PersonalApprovalItem[];
  resolvedApprovals: PersonalApprovalItem[];
  recentTurns: PersistedTurn[];
}

export type { PersonalAgentStatePayload, PersonalApprovalItem };
