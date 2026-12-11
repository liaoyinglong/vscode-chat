import type {
  AcpConnectionState,
  EditorSelectionContext,
  WebviewPlacement,
  WorkspaceFileItem,
} from '../shared/protocol';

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

export interface ChatTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  thought?: string;
  toolCalls?: ToolCallItem[];
  isStreaming?: boolean;
  stopReason?: string;
  error?: string;
  createdAt: number;
}

export interface ChatSessionState {
  id: string;
  title: string;
  turns: ChatTurn[];
  createdAt: number;
  updatedAt: number;
}

export interface ChatRootState {
  placement: WebviewPlacement;
  workspaceName: string | null;
  connectionState: AcpConnectionState;
  connectionError?: string;
  activeSessionId: string | null;
  sessions: Record<string, ChatSessionState>;
  sessionOrder: string[];
  editorSelection: EditorSelectionContext | null;
  workspaceFiles: WorkspaceFileItem[];
}
