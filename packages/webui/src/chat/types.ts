import type {
  AcpConnectionState,
  AgentDescriptor,
  AgentId,
  AgentMessageFrom,
  CacheDropInfo,
  ChatUiSettings,
  ContextUsageState,
  HistorySessionRef,
  HistorySessionSummary,
  ImageAttachment,
  KeepaliveSessionStatus,
  PersistedTurnSkillRef,
  ReviewCommentItem,
  SessionConfigState,
  SlashCommandItem,
  UsageQuotaState,
  WebviewPlacement,
  WorkspaceFileItem,
} from '@vscode-chat/shared/protocol';

export interface ToolCallItem {
  toolCallId: string;
  title: string;
  kind?: string;
  status?: string;
  rawInput?: unknown;
  rawOutput?: unknown;
  locations?: Array<{ path: string; line?: number | null }>;
  diff?: { path: string; oldText?: string | null; newText: string };
}

export interface ChatTurnImage {
  id: string;
  token: string;
  mimeType: string;
  dataUrl: string;
  name?: string;
}

export interface ChatTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  images?: ChatTurnImage[];
  skillRefs?: PersistedTurnSkillRef[];
  historyRefs?: HistorySessionRef[];
  agentMessageFrom?: AgentMessageFrom;
  thought?: string;
  toolCalls?: ToolCallItem[];
  isStreaming?: boolean;
  stopReason?: string;
  error?: string;
  cacheDrop?: CacheDropInfo;
  createdAt: number;
  completedAt?: number;
}

export interface ChatSessionState {
  id: string;
  title: string;
  turns: ChatTurn[];
  createdAt: number;
  updatedAt: number;
}

export interface QueuedPromptItem {
  id: string;
  sessionId: string;
  text: string;
  mentions?: string[];
  reviewCommentIds?: string[];
  historyRefs?: HistorySessionRef[];
  images?: Array<ImageAttachment & { dataUrl: string }>;
  createdAt: number;
}

export interface ChatRootState {
  placement: WebviewPlacement;
  workspaceName: string | null;
  workspaceRoot: string | null;
  agentId: AgentId;
  availableAgents: AgentDescriptor[];
  connectionState: AcpConnectionState;
  connectionError?: string;
  activeSessionId: string | null;
  loadingSessionId: string | null;
  sessions: Record<string, ChatSessionState>;
  sessionOrder: string[];
  reviewComments: ReviewCommentItem[];
  queuedPrompts: QueuedPromptItem[];
  workspaceFiles: WorkspaceFileItem[];
  historySessions: HistorySessionSummary[];
  slashItems: SlashCommandItem[];
  gitBranch: string | null;
  githubRepo: string | null;
  quota: UsageQuotaState | null;
  sessionConfig: SessionConfigState | null;
  contextUsage: ContextUsageState | null;
  keepaliveStatus: KeepaliveSessionStatus | null;
  settings: ChatUiSettings;
}

export interface OpenFilePayload {
  path: string;
  line?: number | null;
  endLine?: number | null;
}

export interface OpenDiffPayload {
  path: string;
  oldText?: string | null;
  newText: string;
  title?: string;
}

export interface ChatHostBridge {
  /** Current workspace name used to hide redundant cwd labels in tool details. */
  workspaceName?: () => string | null;
  /** GitHub `owner/repo` slug derived from the workspace origin remote, when available. */
  githubRepo?: () => string | null;
  /** Open a workspace or local file reference (optional in browser SPA). */
  openFile?: (payload: OpenFilePayload) => void;
  /** Open a file diff view (optional in browser SPA). */
  openDiff?: (payload: OpenDiffPayload) => void;
  /** Search workspace files for @ mentions. */
  searchFiles?: (query: string) => void;
  /** Resolve dropped or pasted file URIs (or file names on macOS) into workspace-relative mention paths. */
  resolveDroppedFiles?: (payload: {
    uris: string[];
    fileNames?: string[];
    source?: 'drag' | 'clipboard';
  }) => void;
  /** Subscribe to resolved dropped file mention paths. */
  onDroppedFilesResolved?: (
    handler: (result: { files: string[]; error?: string }) => void
  ) => () => void;
}
