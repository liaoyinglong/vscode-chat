import { Schema } from 'effect';
import {
  BotCommandSchema,
  type BotCommand,
  type BotCommandResult,
  type BotSnapshot,
} from './personalBot.js';
export * from './personalBot.js';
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
  PersistedTurnImage,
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
  keepaliveMaxConcurrent?: number;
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
  | {
      type: 'acp/connectionState';
      payload: { agentId?: AgentId; state: AcpConnectionState; error?: string };
    }
  | { type: 'acp/availableCommands'; payload: { agentId?: AgentId; items: SlashCommandItem[] } }
  | { type: 'acp/sessionCreated'; payload: { agentId?: AgentId; sessionId: string } }
  | {
      type: 'acp/sessionConfig';
      payload: { agentId?: AgentId; sessionId?: string; config: SessionConfigState };
    }
  | {
      type: 'acp/usageUpdate';
      payload: { agentId?: AgentId; sessionId: string; usage: ContextUsageState };
    }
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
        images?: PersistedTurnImage[];
        skillRefs?: PersistedTurnSkillRef[];
        historyRefs?: HistorySessionRef[];
        agentMessageFrom?: AgentMessageFrom;
      };
    }
  | {
      type: 'daemon/keepaliveStatus';
      payload: { sessionId: string; status: KeepaliveSessionStatus };
    }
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
  | {
      type: 'daemon/quotaUpdated';
      payload: { quotas: Partial<Record<'gemini' | 'claude_gpt', UsageQuotaState>> };
    }
  | { type: 'daemon/focusSession'; payload: { agentId: AgentId; sessionId: string } }
  | {
      type: 'daemon/personalAgentUpdated';
      payload: {
        personalAgentId: string;
        reason: 'profile' | 'tasks' | 'approvals' | 'memories' | 'session' | 'bot';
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
  // The agent received the approved instruction; the external side effect is unconfirmed.
  | 'dispatched'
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

export interface PersonalPastChatItem {
  sessionId: string;
  title: string;
  updatedAt: number;
  turnCount: number;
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
  pastChats?: PersonalPastChatItem[];
  bot?: BotSnapshot;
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
  | 'personalAgent/newChat'
  | 'personalAgent/switchChat'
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
  | 'personalAgent/summaries/compact'
  | 'personalAgent/bot';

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
  repoKey?: string;
  repoName?: string;
  branch?: string | null;
  isMainWorktree?: boolean;
  discoveredWorktree?: boolean;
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
    keepaliveMaxConcurrent?: number;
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
  'personalAgent/newChat': { personalAgentId?: string };
  'personalAgent/switchChat': { personalAgentId?: string; sessionId: string };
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
  'personalAgent/bot': BotCommand;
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
    githubRepo?: string | null;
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
      maxConcurrent: number;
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
  'personalAgent/bot': BotCommandResult;
  'personalAgent/updateProfile': { profile: PersonalAgentProfile };
  'personalAgent/send': { ok: true; sessionId: string };
  'personalAgent/cancel': { ok: true };
  'personalAgent/newChat': {
    session: PersistedSession;
    pastChats: PersonalPastChatItem[];
  };
  'personalAgent/switchChat': {
    session: PersistedSession | null;
    pastChats: PersonalPastChatItem[];
  };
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
export const PersonalTaskStatusSchema = Schema.Literals([
  'todo',
  'in_progress',
  'waiting_approval',
  'blocked',
  'done',
  'cancelled',
]);
export const PersonalTaskPrioritySchema = Schema.Literals(['low', 'medium', 'high']);
export const PersonalApprovalKindSchema = Schema.Literals([
  'project_session_dispatch',
  'create_task',
  'reply_draft',
  'custom',
]);
export const PersonalMemoryCategorySchema = Schema.Literals([
  'preference',
  'fact',
  'rule',
  'summary',
]);

const EmptyParamsSchema = Schema.Struct({});
const CwdParamsSchema = Schema.Struct({ cwd: Schema.String });
const CwdAgentParamsSchema = Schema.Struct({ cwd: Schema.String, agentId: AgentIdSchema });
const SessionLocatorParamsSchema = Schema.Struct({
  cwd: Schema.String,
  agentId: AgentIdSchema,
  sessionId: Schema.String,
});
const WorkspaceSessionParamsSchema = Schema.Struct({
  workspaceKey: Schema.String,
  agentId: AgentIdSchema,
  sessionId: Schema.String,
});
const IdParamsSchema = Schema.Struct({ id: Schema.String });
const PersonalAgentIdParamsSchema = Schema.Struct({
  personalAgentId: Schema.optional(Schema.String),
});
const PromptPayloadSchema = Schema.Union([
  Schema.String,
  Schema.mutable(Schema.Array(Schema.Unknown)),
]);
const RecordUnknownSchema = Schema.Record(Schema.String, Schema.Unknown);

export const DaemonRpcRequestSchemas = {
  'workspace/init': Schema.Struct({
    cwd: Schema.String,
    agentId: Schema.optional(AgentIdSchema),
  }),
  'sessions/sync': CwdAgentParamsSchema,
  'sessions/listAll': CwdParamsSchema,
  'sessions/create': CwdAgentParamsSchema,
  'sessions/load': SessionLocatorParamsSchema,
  'sessions/delete': SessionLocatorParamsSchema,
  'prompt/send': Schema.Struct({
    cwd: Schema.String,
    agentId: AgentIdSchema,
    sessionId: Schema.String,
    prompt: PromptPayloadSchema,
    displayPrompt: Schema.String,
    skillRefs: Schema.optional(Schema.mutable(Schema.Array(Schema.Unknown))),
    historyRefs: Schema.optional(Schema.mutable(Schema.Array(Schema.Unknown))),
  }),
  'prompt/cancel': SessionLocatorParamsSchema,
  'config/setOption': Schema.Struct({
    cwd: Schema.String,
    agentId: AgentIdSchema,
    sessionId: Schema.String,
    configId: Schema.String,
    value: Schema.String,
  }),
  'config/update': Schema.Struct({
    patch: RecordUnknownSchema,
  }),
  'keepalive/togglePause': Schema.Struct({
    cwd: Schema.optional(Schema.String),
    paused: Schema.optional(Schema.Boolean),
  }),
  'keepalive/session': Schema.Struct({
    workspaceKey: Schema.String,
    agentId: AgentIdSchema,
    sessionId: Schema.String,
    enabled: Schema.Boolean,
  }),
  'keepalive/bulk': Schema.Struct({ enabled: Schema.Boolean }),
  'quota/get': Schema.Struct({
    cwd: Schema.String,
    modelId: Schema.optional(Schema.String),
    force: Schema.optional(Schema.Boolean),
  }),
  'quotas/refresh': EmptyParamsSchema,
  'git/branch': CwdParamsSchema,
  'slashCommands/get': CwdAgentParamsSchema,
  'dashboard/get': Schema.Struct({
    range: Schema.optional(UsageRangeSchema),
  }),
  'dashboard/focus': WorkspaceSessionParamsSchema,
  'dashboard/updateConfig': Schema.Struct({
    keepaliveAgents: Schema.optional(Schema.mutable(Schema.Array(AgentIdSchema))),
    keepaliveIntervalSeconds: Schema.optional(Schema.Number),
    keepaliveMaxDurationMinutes: Schema.optional(Schema.Number),
    keepaliveMaxConcurrent: Schema.optional(Schema.Number),
  }),
  'workspaces/list': EmptyParamsSchema,
  'workspaces/add': CwdParamsSchema,
  'workspaces/remove': CwdParamsSchema,
  'pairing/get': EmptyParamsSchema,
  'pairing/setLan': Schema.Struct({ enabled: Schema.Boolean }),
  'pairing/createToken': Schema.Struct({ label: Schema.optional(Schema.String) }),
  'pairing/revokeToken': Schema.Struct({ id: Schema.String.check(Schema.isMinLength(1)) }),
  'personalAgent/get': PersonalAgentIdParamsSchema,
  'personalAgent/bot': BotCommandSchema,
  'personalAgent/updateProfile': Schema.Struct({
    personalAgentId: Schema.optional(Schema.String),
    name: Schema.optional(Schema.String),
    persona: Schema.optional(Schema.String),
    backendAgentId: Schema.optional(AgentIdSchema),
    autoApproveProjectDispatch: Schema.optional(Schema.Boolean),
    autoApproveWorkspaces: Schema.optional(Schema.mutable(Schema.Array(Schema.String))),
    maxAutoTurnsPerTask: Schema.optional(Schema.Number),
    dispatchCooldownSeconds: Schema.optional(Schema.Number),
  }),
  'personalAgent/send': Schema.Struct({
    personalAgentId: Schema.optional(Schema.String),
    prompt: PromptPayloadSchema,
    displayPrompt: Schema.String,
  }),
  'personalAgent/cancel': PersonalAgentIdParamsSchema,
  'personalAgent/newChat': PersonalAgentIdParamsSchema,
  'personalAgent/switchChat': Schema.Struct({
    personalAgentId: Schema.optional(Schema.String),
    sessionId: Schema.String.check(Schema.isMinLength(1)),
  }),
  'personalAgent/configSetOption': Schema.Struct({
    personalAgentId: Schema.optional(Schema.String),
    configId: Schema.String,
    value: Schema.String,
  }),
  'personalAgent/tasks/create': Schema.Struct({
    personalAgentId: Schema.optional(Schema.String),
    title: Schema.String,
    description: Schema.optional(Schema.String),
    status: Schema.optional(PersonalTaskStatusSchema),
    priority: Schema.optional(PersonalTaskPrioritySchema),
    workspaceCwd: Schema.optional(Schema.NullOr(Schema.String)),
    dueAt: Schema.optional(Schema.NullOr(Schema.Number)),
  }),
  'personalAgent/tasks/update': Schema.Struct({
    id: Schema.String,
    title: Schema.optional(Schema.String),
    description: Schema.optional(Schema.String),
    status: Schema.optional(PersonalTaskStatusSchema),
    priority: Schema.optional(PersonalTaskPrioritySchema),
    workspaceCwd: Schema.optional(Schema.NullOr(Schema.String)),
    sessionId: Schema.optional(Schema.NullOr(Schema.String)),
    backendAgentId: Schema.optional(Schema.NullOr(AgentIdSchema)),
    dueAt: Schema.optional(Schema.NullOr(Schema.Number)),
  }),
  'personalAgent/tasks/delete': IdParamsSchema,
  'personalAgent/tasks/control': Schema.Struct({
    id: Schema.String,
    action: Schema.Literals(['pause', 'resume', 'takeover', 'stop']),
  }),
  'personalAgent/tasks/getReceipt': IdParamsSchema,
  'personalAgent/approvals/create': Schema.Struct({
    personalAgentId: Schema.optional(Schema.String),
    kind: PersonalApprovalKindSchema,
    title: Schema.String,
    summary: Schema.optional(Schema.String),
    payload: Schema.optional(RecordUnknownSchema),
  }),
  'personalAgent/approvals/decide': Schema.Struct({
    id: Schema.String,
    decision: Schema.Literals(['approve', 'reject']),
    decisionNote: Schema.optional(Schema.String),
    editedPayload: Schema.optional(RecordUnknownSchema),
    force: Schema.optional(Schema.Boolean),
  }),
  'personalAgent/memories/create': Schema.Struct({
    personalAgentId: Schema.optional(Schema.String),
    category: Schema.optional(PersonalMemoryCategorySchema),
    content: Schema.String,
    pinned: Schema.optional(Schema.Boolean),
  }),
  'personalAgent/memories/delete': IdParamsSchema,
  'personalAgent/summaries/compact': PersonalAgentIdParamsSchema,
} as const satisfies Record<DaemonRpcMethod, Schema.Top>;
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
  'personalAgent/bot',
  'personalAgent/updateProfile',
  'personalAgent/send',
  'personalAgent/cancel',
  'personalAgent/newChat',
  'personalAgent/switchChat',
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
