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
  | { type: 'daemon/focusSession'; payload: { agentId: AgentId; sessionId: string } };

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
  | 'quota/get'
  | 'git/branch'
  | 'slashCommands/get';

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
  'keepalive/togglePause': { cwd: string; paused?: boolean };
  'quota/get': { cwd: string; modelId?: string; force?: boolean };
  'git/branch': { cwd: string };
  'slashCommands/get': { cwd: string; agentId: AgentId };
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
  'quota/get': { quota: UsageQuotaState };
  'git/branch': { branch: string | null };
  'slashCommands/get': { commands: SlashCommandItem[] };
}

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
