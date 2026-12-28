import { Schema } from 'effect';
import type {
  AcpConnectionState,
  AcpTextChunkPayload,
  AcpToolCallPayload,
  AcpTurnFinishedPayload,
  AgentId,
  AgentMessageFrom,
  ContextUsageState,
  HistorySessionRef,
  HistorySessionSummary,
  KeepaliveSessionStatus,
  PersistedSession,
  PersistedTurnSkillRef,
  SessionConfigState,
  SlashCommandItem,
  UsageQuotaState,
} from './protocol.js';

export interface PairingTokenRecord {
  id: string;
  label: string;
  token: string;
  createdAt: number;
  lastUsedAt: number | null;
}

export interface PairingTokenSummary {
  id: string;
  label: string;
  createdAt: number;
  lastUsedAt: number | null;
  tokenPrefix: string;
}

export interface DaemonConfigPayload {
  defaultAgent: AgentId;
  agyCommand: string;
  piCommand: string;
  ompCommand: string;
  defaultModel: string;
  defaultEffort: string;
  keepaliveAgents: AgentId[];
  keepaliveIntervalSeconds: number;
  keepaliveMaxDurationMinutes: number;
  lanEnabled?: boolean;
  knownWorkspaces?: string[];
}

export interface DaemonStateFile {
  pid: number;
  host: string;
  port: number;
  token: string;
  startedAt: number;
  version: string;
}

export interface DaemonHealthResponse {
  ok: true;
  pid: number;
  version: string;
  uptimeMs: number;
  workspaces: string[];
  activeClients: number;
  activeSubscriptions: number;
}

export type DaemonBroadcastEvent =
  | { type: 'acp/connectionState'; payload: { agentId?: AgentId; state: AcpConnectionState; error?: string } }
  | { type: 'acp/availableCommands'; payload: { agentId?: AgentId; items: SlashCommandItem[] } }
  | { type: 'acp/sessionCreated'; payload: { agentId?: AgentId; sessionId: string } }
  | { type: 'acp/sessionConfig'; payload: { agentId?: AgentId; sessionId?: string; config: SessionConfigState } }
  | { type: 'acp/usageUpdate'; payload: { agentId?: AgentId; sessionId: string; usage: ContextUsageState } }
  | { type: 'acp/agentMessageChunk'; payload: AcpTextChunkPayload }
  | { type: 'acp/agentThoughtChunk'; payload: AcpTextChunkPayload }
  | { type: 'acp/toolCall'; payload: AcpToolCallPayload }
  | { type: 'acp/turnFinished'; payload: AcpTurnFinishedPayload }
  | { type: 'acp/error'; payload: { agentId?: AgentId; sessionId?: string; message: string } }
  | { type: 'daemon/sessionsUpdated'; payload: { sessions: PersistedSession[] } }
  | {
      type: 'daemon/userTurnAppended';
      payload: {
        sessionId: string;
        prompt: string;
        timestamp: number;
        isKeepalive?: boolean;
        skillRefs?: PersistedTurnSkillRef[];
        historyRefs?: HistorySessionRef[];
        agentMessageFrom?: AgentMessageFrom;
      };
    }
  | { type: 'daemon/keepaliveStatus'; payload: { sessionId: string; status: KeepaliveSessionStatus } }
  | {
      type: 'daemon/keepaliveCapped';
      payload: {
        sessionId: string;
        title: string;
        count: number;
        maxCount: number;
        maxDurationMinutes: number;
      };
    }
  | { type: 'daemon/configUpdated'; payload: { config: DaemonConfigPayload } }
  | { type: 'daemon/quotaUpdated'; payload: { quotas: Partial<Record<'gemini' | 'claude_gpt', UsageQuotaState>> } }
  | { type: 'daemon/focusSession'; payload: { agentId: AgentId; sessionId: string } }
  | {
      type: 'daemon/personalAgentUpdated';
      payload: {
        personalAgentId: string;
        reason: 'profile' | 'tasks' | 'approvals' | 'memories' | 'session';
      };
    };

export type PersonalTaskStatus =
  | 'todo'
  | 'in_progress'
  | 'waiting_approval'
  | 'blocked'
  | 'done'
  | 'cancelled';

export type PersonalTaskPriority = 'low' | 'medium' | 'high';

export type PersonalApprovalKind =
  | 'project_session_dispatch'
  | 'create_task'
  | 'reply_draft'
  | 'custom';

export type PersonalApprovalStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'executed'
  | 'failed';

export type PersonalMemoryCategory = 'preference' | 'fact' | 'rule' | 'summary';

export type PersonalTaskHandoffState = 'agent' | 'user' | 'paused';

export type PersonalAgentEventKind =
  | 'dispatched'
  | 'milestone_completed'
  | 'milestone_error'
  | 'handoff_user'
  | 'paused'
  | 'resumed'
  | 'stopped'
  | 'conflict_blocked';

export interface PersonalAgentProfile {
  id: string;
  name: string;
  persona: string;
  backendAgentId: AgentId;
  sessionId: string | null;
  workspaceCwd: string;
  workspaceKey: string;
  autoApproveProjectDispatch: boolean;
  autoApproveWorkspaces: string[];
  maxAutoTurnsPerTask: number;
  dispatchCooldownSeconds: number;
  updatedAt: number;
}

export interface PersonalTaskItem {
  id: string;
  personalAgentId: string;
  title: string;
  description: string;
  status: PersonalTaskStatus;
  priority: PersonalTaskPriority;
  workspaceCwd: string | null;
  sessionId: string | null;
  backendAgentId: AgentId | null;
  modelId: string | null;
  effortId: string | null;
  source: 'user' | 'agent' | 'approval';
  handoffState: PersonalTaskHandoffState;
  autoTurnsUsed: number;
  lastMilestoneSummary: string | null;
  lastReceiptText: string | null;
  lastMilestoneAt: number | null;
  lastDispatchedAt: number | null;
  dueAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface PersonalAgentMilestoneEvent {
  id: string;
  personalAgentId: string;
  taskId: string | null;
  workspaceCwd: string | null;
  sessionId: string | null;
  backendAgentId: AgentId | null;
  kind: PersonalAgentEventKind;
  summary: string;
  createdAt: number;
}

export interface PersonalConversationSummary {
  id: string;
  personalAgentId: string;
  sessionId: string;
  startTurnIndex: number;
  endTurnIndex: number;
  summary: string;
  createdAt: number;
}

export interface PersonalApprovalItem {
  id: string;
  personalAgentId: string;
  kind: PersonalApprovalKind;
  title: string;
  summary: string;
  payload: Record<string, unknown>;
  status: PersonalApprovalStatus;
  decisionNote: string | null;
  result: Record<string, unknown> | null;
  createdAt: number;
  decidedAt: number | null;
}

export interface PersonalMemoryItem {
  id: string;
  personalAgentId: string;
  category: PersonalMemoryCategory;
  content: string;
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface PersonalAgentStatePayload {
  profile: PersonalAgentProfile;
  connectionState: AcpConnectionState;
  connectionError?: string;
  session: PersistedSession | null;
  sessionConfig: SessionConfigState | null;
  isStreaming: boolean;
  tasks: PersonalTaskItem[];
  approvals: PersonalApprovalItem[];
  memories: PersonalMemoryItem[];
  events: PersonalAgentMilestoneEvent[];
  summaries: PersonalConversationSummary[];
}

export type DaemonRpcMethod =
  | 'workspace/init'
  | 'sessions/sync'
  | 'sessions/listAll'
  | 'sessions/create'
  | 'sessions/load'
  | 'sessions/delete'
  | 'prompt/send'
  | 'prompt/cancel'
  | 'config/setOption'
  | 'config/update'
  | 'keepalive/togglePause'
  | 'keepalive/session'
  | 'keepalive/bulk'
  | 'quota/get'
  | 'quotas/refresh'
  | 'git/branch'
  | 'slashCommands/get'
  | 'dashboard/get'
  | 'dashboard/focus'
  | 'dashboard/updateConfig'
  | 'workspaces/list'
  | 'workspaces/add'
  | 'workspaces/remove'
  | 'pairing/get'
  | 'pairing/setLan'
  | 'pairing/createToken'
  | 'pairing/revokeToken'
  | 'personalAgent/get'
  | 'personalAgent/updateProfile'
  | 'personalAgent/send'
  | 'personalAgent/cancel'
  | 'personalAgent/configSetOption'
  | 'personalAgent/tasks/create'
  | 'personalAgent/tasks/update'
  | 'personalAgent/tasks/delete'
  | 'personalAgent/tasks/control'
  | 'personalAgent/tasks/getReceipt'
  | 'personalAgent/approvals/create'
  | 'personalAgent/approvals/decide'
  | 'personalAgent/memories/create'
  | 'personalAgent/memories/delete'
  | 'personalAgent/summaries/compact';

export interface DaemonLanInfoPayload {
  lanEnabled: boolean;
  bindHost: string;
  port: number;
  addresses: string[];
  urls: string[];
}

export interface DaemonKnownWorkspacePayload {
  cwd: string;
  workspaceKey: string;
  name: string;
  isActive: boolean;
  sessionCount: number;
}

export interface DaemonRpcRequestMap {
  'workspace/init': { cwd: string; agentId?: AgentId };
  'sessions/sync': { cwd: string; agentId: AgentId };
  'sessions/listAll': { cwd: string };
  'sessions/create': { cwd: string; agentId: AgentId };
  'sessions/load': { cwd: string; agentId: AgentId; sessionId: string };
  'sessions/delete': { cwd: string; agentId: AgentId; sessionId: string };
  'prompt/send': {
    cwd: string;
    agentId: AgentId;
    sessionId: string;
    prompt: string | unknown[];
    displayPrompt: string;
    skillRefs?: PersistedTurnSkillRef[];
    historyRefs?: HistorySessionRef[];
  };
  'prompt/cancel': { cwd: string; agentId: AgentId; sessionId: string };
  'config/setOption': {
    cwd: string;
    agentId: AgentId;
    sessionId: string;
    configId: string;
    value: string;
  };
  'config/update': { patch: Partial<DaemonConfigPayload> };
  'keepalive/togglePause': { cwd?: string; paused?: boolean };
  'keepalive/session': {
    workspaceKey: string;
    agentId: AgentId;
    sessionId: string;
    enabled: boolean;
  };
  'keepalive/bulk': { enabled: boolean };
  'quota/get': { cwd: string; modelId?: string; force?: boolean };
  'quotas/refresh': Record<string, never>;
  'git/branch': { cwd: string };
  'slashCommands/get': { cwd: string; agentId: AgentId };
  'dashboard/get': { range?: 'day' | 'week' | 'month' };
  'dashboard/focus': { workspaceKey: string; agentId: AgentId; sessionId: string };
  'dashboard/updateConfig': {
    keepaliveAgents?: AgentId[];
    keepaliveIntervalSeconds?: number;
    keepaliveMaxDurationMinutes?: number;
  };
  'workspaces/list': Record<string, never>;
  'workspaces/add': { cwd: string };
  'workspaces/remove': { cwd: string };
  'pairing/get': Record<string, never>;
  'pairing/setLan': { enabled: boolean };
  'pairing/createToken': { label?: string };
  'pairing/revokeToken': { id: string };
  'personalAgent/get': { personalAgentId?: string };
  'personalAgent/updateProfile': {
    personalAgentId?: string;
    name?: string;
    persona?: string;
    backendAgentId?: AgentId;
    autoApproveProjectDispatch?: boolean;
    autoApproveWorkspaces?: string[];
    maxAutoTurnsPerTask?: number;
    dispatchCooldownSeconds?: number;
  };
  'personalAgent/send': {
    personalAgentId?: string;
    prompt: string | unknown[];
    displayPrompt: string;
  };
  'personalAgent/cancel': { personalAgentId?: string };
  'personalAgent/configSetOption': {
    personalAgentId?: string;
    configId: string;
    value: string;
  };
  'personalAgent/tasks/create': {
    personalAgentId?: string;
    title: string;
    description?: string;
    status?: PersonalTaskStatus;
    priority?: PersonalTaskPriority;
    workspaceCwd?: string | null;
    dueAt?: number | null;
  };
  'personalAgent/tasks/update': {
    id: string;
    title?: string;
    description?: string;
    status?: PersonalTaskStatus;
    priority?: PersonalTaskPriority;
    workspaceCwd?: string | null;
    sessionId?: string | null;
    backendAgentId?: AgentId | null;
    dueAt?: number | null;
  };
  'personalAgent/tasks/delete': { id: string };
  'personalAgent/tasks/control': {
    id: string;
    action: 'pause' | 'resume' | 'takeover' | 'stop';
  };
  'personalAgent/tasks/getReceipt': { id: string };
  'personalAgent/approvals/create': {
    personalAgentId?: string;
    kind: PersonalApprovalKind;
    title: string;
    summary?: string;
    payload?: Record<string, unknown>;
  };
  'personalAgent/approvals/decide': {
    id: string;
    decision: 'approve' | 'reject';
    decisionNote?: string;
    editedPayload?: Record<string, unknown>;
    force?: boolean;
  };
  'personalAgent/memories/create': {
    personalAgentId?: string;
    category?: PersonalMemoryCategory;
    content: string;
    pinned?: boolean;
  };
  'personalAgent/memories/delete': { id: string };
  'personalAgent/summaries/compact': { personalAgentId?: string };
}

export interface DaemonRpcResponseMap {
  'workspace/init': {
    workspaceKey: string;
    config: DaemonConfigPayload;
    agentId: AgentId;
    connectionState: AcpConnectionState;
    connectionError?: string;
    sessions: PersistedSession[];
    sessionConfig: SessionConfigState | null;
    slashCommands: SlashCommandItem[];
    gitBranch: string | null;
    keepalivePaused: boolean;
  };
  'sessions/sync': { sessions: PersistedSession[] };
  'sessions/listAll': { sessions: HistorySessionSummary[] };
  'sessions/create': {
    session: PersistedSession;
    sessionConfig: SessionConfigState | null;
    slashCommands: SlashCommandItem[];
  };
  'sessions/load': {
    session: PersistedSession | null;
    sessionConfig: SessionConfigState | null;
    usage: ContextUsageState | null;
    slashCommands: SlashCommandItem[];
    keepaliveStatus: KeepaliveSessionStatus | null;
  };
  'sessions/delete': { sessions: PersistedSession[] };
  'prompt/send': { ok: true };
  'prompt/cancel': { ok: true };
  'config/setOption': { sessionConfig: SessionConfigState | null };
  'config/update': { config: DaemonConfigPayload };
  'keepalive/togglePause': { paused: boolean };
  'keepalive/session': { ok: true; enabled: boolean };
  'keepalive/bulk': { ok: true; enabled: boolean; updatedCount: number };
  'quota/get': { quota: UsageQuotaState };
  'quotas/refresh': { ok: true; quotas: unknown };
  'git/branch': { branch: string | null };
  'slashCommands/get': { commands: SlashCommandItem[] };
  'dashboard/get': unknown;
  'dashboard/focus': { ok: true; delivered: number };
  'dashboard/updateConfig': {
    ok: true;
    keepaliveConfig: {
      enabledAgents: AgentId[];
      intervalSeconds: number;
      maxDurationMinutes: number;
    };
  };
  'workspaces/list': { workspaces: DaemonKnownWorkspacePayload[] };
  'workspaces/add': { ok: true; workspace: { cwd: string; workspaceKey: string; name: string } };
  'workspaces/remove': { ok: true; removed: boolean };
  'pairing/get': { lan: DaemonLanInfoPayload; tokens: PairingTokenSummary[] };
  'pairing/setLan': { ok: true; lan: DaemonLanInfoPayload };
  'pairing/createToken': {
    ok: true;
    token: PairingTokenRecord;
    summary: PairingTokenSummary;
    pairingUrls: string[];
    localhostUrl: string;
  };
  'pairing/revokeToken': { ok: true; id: string };
  'personalAgent/get': PersonalAgentStatePayload;
  'personalAgent/updateProfile': { profile: PersonalAgentProfile };
  'personalAgent/send': { ok: true; sessionId: string };
  'personalAgent/cancel': { ok: true };
  'personalAgent/configSetOption': { sessionConfig: SessionConfigState | null };
  'personalAgent/tasks/create': { task: PersonalTaskItem };
  'personalAgent/tasks/update': { task: PersonalTaskItem };
  'personalAgent/tasks/delete': { ok: true; id: string };
  'personalAgent/tasks/control': { task: PersonalTaskItem };
  'personalAgent/tasks/getReceipt': {
    task: PersonalTaskItem;
    events: PersonalAgentMilestoneEvent[];
    session: PersistedSession | null;
  };
  'personalAgent/approvals/create': { approval: PersonalApprovalItem };
  'personalAgent/approvals/decide': {
    approval: PersonalApprovalItem;
    createdTask?: PersonalTaskItem;
    dispatchedSessionId?: string;
    conflictWarning?: string;
  };
  'personalAgent/memories/create': { memory: PersonalMemoryItem };
  'personalAgent/memories/delete': { ok: true; id: string };
  'personalAgent/summaries/compact': {
    created: PersonalConversationSummary[];
    summaries: PersonalConversationSummary[];
  };
}

/**
 * Shared platform-independent `effect/Schema` definitions for WS RPC envelopes
 * consumed across `packages/daemon`, `packages/webui`, and `apps/vscode`.
 */
export const AgentIdSchema = Schema.Literals(['agy', 'pi', 'omp']);
export const UsageRangeSchema = Schema.Literals(['day', 'week', 'month']);
export const DaemonRpcMethodSchema = Schema.Literals([
  'workspace/init',
  'sessions/sync',
  'sessions/listAll',
  'sessions/create',
  'sessions/load',
  'sessions/delete',
  'prompt/send',
  'prompt/cancel',
  'config/setOption',
  'config/update',
  'keepalive/togglePause',
  'keepalive/session',
  'keepalive/bulk',
  'quota/get',
  'quotas/refresh',
  'git/branch',
  'slashCommands/get',
  'dashboard/get',
  'dashboard/focus',
  'dashboard/updateConfig',
  'workspaces/list',
  'workspaces/add',
  'workspaces/remove',
  'pairing/get',
  'pairing/setLan',
  'pairing/createToken',
  'pairing/revokeToken',
  'personalAgent/get',
  'personalAgent/updateProfile',
  'personalAgent/send',
  'personalAgent/cancel',
  'personalAgent/configSetOption',
  'personalAgent/tasks/create',
  'personalAgent/tasks/update',
  'personalAgent/tasks/delete',
  'personalAgent/tasks/control',
  'personalAgent/tasks/getReceipt',
  'personalAgent/approvals/create',
  'personalAgent/approvals/decide',
  'personalAgent/memories/create',
  'personalAgent/memories/delete',
  'personalAgent/summaries/compact',
]);

export const DaemonWsReqMessageSchema = Schema.Struct({
  type: Schema.Literal('req'),
  id: Schema.String,
  method: DaemonRpcMethodSchema,
  params: Schema.Unknown,
});

export type DaemonClientMessage =
  | {
      type: 'req';
      id: string;
      method: DaemonRpcMethod;
      params: unknown;
    }
  | {
      type: 'subscribe';
      clientPanelId: string;
      cwd: string;
      agentId: AgentId;
      sessionId: string | null;
      unreadCount?: number;
    }
  | {
      type: 'unsubscribe';
      clientPanelId: string;
    };

export type DaemonServerMessage =
  | {
      type: 'res';
      id: string;
      ok: true;
      data: unknown;
    }
  | {
      type: 'res';
      id: string;
      ok: false;
      error: string;
    }
  | {
      type: 'event';
      workspaceKey: string;
      agentId: AgentId;
      event: DaemonBroadcastEvent;
    };
