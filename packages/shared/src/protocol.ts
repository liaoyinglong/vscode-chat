export type WebviewPlacement = 'sidebar' | 'tab';

export type AgentId = 'agy' | 'pi' | 'omp';

export const AGENT_IDS: readonly AgentId[] = ['agy', 'pi', 'omp'];

export function isAgentId(value: unknown): value is AgentId {
  return value === 'agy' || value === 'pi' || value === 'omp';
}

export interface AgentDescriptor {
  id: AgentId;
  name: string;
  shortName: string;
}

export type AcpConnectionState = 'disconnected' | 'connecting' | 'ready' | 'error';

export interface AcpTextChunkPayload {
  sessionId: string;
  text: string;
}

export interface AcpToolCallPayload {
  sessionId: string;
  toolCallId: string;
  title: string;
  kind?: string;
  status?: string;
  rawInput?: unknown;
  rawOutput?: unknown;
  locations?: Array<{ path: string; line?: number | null }>;
  diff?: { path: string; oldText?: string | null; newText: string };
}

export interface AcpTurnFinishedPayload {
  sessionId: string;
  stopReason: string;
}

export interface PersistedTurnImage {
  token: string;
  mimeType: string;
  dataUrl: string;
  name?: string;
}

export interface PersistedTurnSkillRef {
  name: string;
  filePath: string;
}

export interface HistorySessionSummary {
  sessionId: string;
  agentId: AgentId;
  title: string;
  updatedAt: number;
  turnCount: number;
}

export interface HistorySessionRef {
  sessionId: string;
  agentId: AgentId;
  title: string;
}

export const REFERENCED_SKILLS_HEADER =
  'Referenced skills (read the SKILL.md file and follow its instructions):';

export function formatReferencedSkillsBlock(skills: PersistedTurnSkillRef[]): string {
  const lines = skills.filter((s) => Boolean(s.filePath)).map((s) => `- ${s.name}: ${s.filePath}`);
  return `${REFERENCED_SKILLS_HEADER}\n${lines.join('\n')}`;
}

export function splitReferencedSkillsSuffix(text: string): {
  text: string;
  skillRefs: PersistedTurnSkillRef[];
} {
  const marker = `\n\n${REFERENCED_SKILLS_HEADER}\n`;
  let idx = text.indexOf(marker);
  let startOffset = 2;
  if (idx === -1) {
    if (text.startsWith(`${REFERENCED_SKILLS_HEADER}\n`)) {
      idx = 0;
      startOffset = 0;
    } else {
      return { text, skillRefs: [] };
    }
  }
  const blockBody = text.slice(idx + startOffset + REFERENCED_SKILLS_HEADER.length + 1);
  const lines = blockBody.split('\n');
  const refs: PersistedTurnSkillRef[] = [];
  for (const line of lines) {
    const match = /^- (.+?): (.+)$/.exec(line.trim());
    if (!match) {
      return { text, skillRefs: [] };
    }
    refs.push({ name: match[1].trim(), filePath: match[2].trim() });
  }
  if (refs.length === 0) {
    return { text, skillRefs: [] };
  }
  return {
    text: text.slice(0, idx).trimEnd(),
    skillRefs: refs,
  };
}

export interface AgentMessageFrom {
  sessionId: string;
  title?: string;
  hop?: number;
}

export interface PersistedTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  thought?: string;
  toolCalls?: AcpToolCallPayload[];
  images?: PersistedTurnImage[];
  skillRefs?: PersistedTurnSkillRef[];
  historyRefs?: HistorySessionRef[];
  agentMessageFrom?: AgentMessageFrom;
  isStreaming?: boolean;
  stopReason?: string;
  error?: string;
  cacheDrop?: CacheDropInfo;
  createdAt: number;
  completedAt?: number;
}

export interface PersistedSession {
  id: string;
  title: string;
  turns: PersistedTurn[];
  createdAt: number;
  updatedAt: number;
}

export interface ReviewCommentItem {
  id: string;
  path: string;
  relativePath: string;
  startLine: number;
  endLine: number;
  diffSide?: 'before' | 'after';
  codeSnippet: string;
  body: string;
  createdAt: number;
}

export interface WorkspaceFileItem {
  relativePath: string;
  fullPath: string;
}

export type SlashItemKind = 'command' | 'skill';

export interface SlashCommandItem {
  name: string;
  description: string;
  kind: SlashItemKind;
  insertText?: string;
  source?: string;
  filePath?: string;
}

export interface ImageAttachment {
  id: string;
  token: string;
  mimeType: string;
  data: string;
  name?: string;
}

export interface ModelOptionItem {
  value: string;
  name: string;
}

export interface SessionConfigState {
  modelId?: string;
  modelName?: string;
  modelConfigId?: string;
  availableModels?: ModelOptionItem[];
  effortId?: string;
  effortLabel?: string;
  effortConfigId?: string;
  availableEfforts?: ModelOptionItem[];
}

export interface CacheDropInfo {
  prevHitPercent: number;
  hitPercent: number;
  missedTokens: number;
  promptTokens: number;
  severity: 'warn' | 'danger';
}

export const CACHE_DROP_MIN_PROMPT_TOKENS = 20_000;
export const CACHE_DROP_WARN_DELTA = 25;
export const CACHE_DROP_DANGER_DELTA = 50;

export function detectCacheDrop(params: {
  prevHitPercent: number | null | undefined;
  turnInputTokens: number;
  turnCacheReadTokens: number | null;
}): CacheDropInfo | null {
  const { prevHitPercent, turnInputTokens, turnCacheReadTokens } = params;
  if (prevHitPercent === null || prevHitPercent === undefined || turnCacheReadTokens === null) {
    return null;
  }
  const promptTokens = turnInputTokens + turnCacheReadTokens;
  if (promptTokens <= CACHE_DROP_MIN_PROMPT_TOKENS) {
    return null;
  }
  const hitPercent = Math.min(100, Math.round((turnCacheReadTokens / promptTokens) * 100));
  const drop = prevHitPercent - hitPercent;
  if (drop < CACHE_DROP_WARN_DELTA) {
    return null;
  }
  return {
    prevHitPercent,
    hitPercent,
    missedTokens: turnInputTokens,
    promptTokens,
    severity: drop >= CACHE_DROP_DANGER_DELTA ? 'danger' : 'warn',
  };
}

export function isSameCacheDrop(
  a: CacheDropInfo | null | undefined,
  b: CacheDropInfo | null | undefined
): boolean {
  if (!a || !b) return false;
  return (
    a.prevHitPercent === b.prevHitPercent &&
    a.hitPercent === b.hitPercent &&
    a.missedTokens === b.missedTokens &&
    a.promptTokens === b.promptTokens &&
    a.severity === b.severity
  );
}

export interface ContextUsageState {
  usedTokens: number;
  /** False when the current turn has no authoritative context-window measurement. */
  contextTokensFresh?: boolean;
  contextWindow: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number | null;
  lastCacheReadTokens?: number | null;
  lastCacheHitPercent?: number | null;
  avgCacheHitPercent?: number | null;
  lastCacheDrop?: CacheDropInfo | null;
  tokensPerSecond?: number | null;
  lastTurnDurationMs?: number | null;
  costUsd?: number;
}

export interface QuotaWindow {
  id: string;
  label: string;
  usedPercent: number;
  resetsAt?: string;
}

export interface UsageQuotaState {
  groupName?: string;
  windows: QuotaWindow[];
  checkedAt: string;
  error?: string;
}

export type SectionDisplayMode = 'collapsed' | 'expanded' | 'hidden';

export interface ChatUiSettings {
  defaultAgent: AgentId;
  piCommand: string;
  ompCommand: string;
  defaultModel: string;
  defaultEffort: string;
  toolCallsDefaultState: SectionDisplayMode;
  thoughtDefaultState: SectionDisplayMode;
  fontSize: number;
  keepaliveAgents: AgentId[];
  keepaliveIntervalSeconds: number;
  keepaliveMaxDurationMinutes: number;
}

export interface KeepaliveSessionStatus {
  agentId: AgentId;
  sessionId: string;
  enabled: boolean;
  paused: boolean;
  count: number;
  maxCount: number;
  maxDurationMinutes: number;
  capped: boolean;
  nextPingAt: number | null;
  lastPingAt: number | null;
  sending: boolean;
  lastError: string | null;
}

export interface HostInitPayload {
  placement: WebviewPlacement;
  workspaceName: string | null;
  workspaceRoot?: string | null;
  agentId: AgentId;
  availableAgents: AgentDescriptor[];
  connectionState: AcpConnectionState;
  activeSessionId: string | null;
  sessions: PersistedSession[];
  reviewComments: ReviewCommentItem[];
  gitBranch?: string | null;
  githubRepo?: string | null;
  quota?: UsageQuotaState | null;
  sessionConfig?: SessionConfigState | null;
  contextUsage?: ContextUsageState | null;
  keepaliveStatus?: KeepaliveSessionStatus | null;
  slashItems?: SlashCommandItem[];
  historySessions?: HistorySessionSummary[];
  settings?: ChatUiSettings;
}

export type ExtensionToWebviewMessage =
  | { type: 'host/init'; payload: HostInitPayload }
  | { type: 'host/pong'; payload: { timestamp: number } }
  | {
      type: 'host/sessionsUpdated';
      payload: { activeSessionId?: string | null; sessions: PersistedSession[] };
    }
  | { type: 'host/historySessionsUpdated'; payload: { sessions: HistorySessionSummary[] } }
  | {
      type: 'host/activeSessionChanged';
      payload: {
        agentId?: AgentId;
        sessionId: string | null;
        loadingSessionId?: string | null;
        connectionState?: AcpConnectionState;
        connectionError?: string;
        config?: SessionConfigState | null;
        usage?: ContextUsageState | null;
        keepaliveStatus?: KeepaliveSessionStatus | null;
        slashItems?: SlashCommandItem[];
      };
    }
  | { type: 'host/reviewCommentsUpdated'; payload: { comments: ReviewCommentItem[] } }
  | { type: 'host/workspaceFiles'; payload: { query: string; files: WorkspaceFileItem[] } }
  | { type: 'host/droppedFilesResolved'; payload: { files: string[]; error?: string } }
  | {
      type: 'host/telemetry';
      payload: {
        gitBranch?: string | null;
        githubRepo?: string | null;
        quota?: UsageQuotaState | null;
      };
    }
  | { type: 'host/keepaliveStatus'; payload: { status: KeepaliveSessionStatus | null } }
  | { type: 'host/slashItemsUpdated'; payload: { agentId?: AgentId; items: SlashCommandItem[] } }
  | { type: 'host/settingsUpdated'; payload: { settings: ChatUiSettings } }
  | { type: 'host/focusComposer' }
  | {
      type: 'acp/connectionState';
      payload: { agentId?: AgentId; state: AcpConnectionState; error?: string };
    }
  | { type: 'acp/availableCommands'; payload: { agentId?: AgentId; items: SlashCommandItem[] } }
  | { type: 'acp/sessionCreated'; payload: { sessionId: string } }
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
  | { type: 'acp/error'; payload: { sessionId?: string; message: string } };

export type WebviewToExtensionMessage =
  | { type: 'webview/ready' }
  | { type: 'webview/ping' }
  | { type: 'webview/openTab' }
  | { type: 'webview/openSettings' }
  | {
      type: 'webview/openDiff';
      payload: { path: string; oldText?: string | null; newText: string; title?: string };
    }
  | {
      type: 'webview/openFile';
      payload: { path: string; line?: number | null; endLine?: number | null };
    }
  | { type: 'webview/searchFiles'; payload: { query: string } }
  | {
      type: 'webview/resolveDroppedFiles';
      payload: { uris: string[]; fileNames?: string[]; source?: 'drag' | 'clipboard' };
    }
  | { type: 'webview/removeReviewComment'; payload: { id: string } }
  | { type: 'webview/clearReviewComments' }
  | { type: 'webview/revealReviewComment'; payload: { id: string } }
  | { type: 'webview/refreshTelemetry' }
  | { type: 'keepalive/togglePause' }
  | { type: 'acp/switchAgent'; payload: { agentId: AgentId; ensureConfig?: boolean } }
  | { type: 'acp/newSession' }
  | { type: 'acp/switchSession'; payload: { sessionId: string; agentId?: AgentId } }
  | { type: 'acp/deleteSession'; payload: { sessionId: string; agentId?: AgentId } }
  | {
      type: 'acp/setConfigOption';
      payload: { sessionId?: string; configId: string; value: string };
    }
  | {
      type: 'acp/sendPrompt';
      payload: {
        sessionId?: string;
        text: string;
        mentions?: string[];
        reviewCommentIds?: string[];
        images?: ImageAttachment[];
        historyRefs?: HistorySessionRef[];
      };
    }
  | { type: 'acp/cancelTurn'; payload: { sessionId: string } };

export function formatPersonalAgentTurnText(text: string, isStreaming?: boolean): string {
  if (!text) return '';
  let formatted = text.replace(/```personal-agent-action\s*([\s\S]*?)```/gi, (_match, rawJson) => {
    const trimmed = String(rawJson ?? '').trim();
    if (!trimmed) return '';
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      if (parsed.type === 'propose_approval' && typeof parsed.title === 'string') {
        return `\n> **已提交至审批收件箱**：${parsed.title}\n`;
      }
      if (parsed.type === 'create_task' && typeof parsed.title === 'string') {
        return `\n> **已加入活跃事项**：${parsed.title}\n`;
      }
      if (parsed.type === 'save_memory' && typeof parsed.content === 'string') {
        return `\n> **已写入长期记忆**：${parsed.content}\n`;
      }
    } catch {
      // Ignore malformed JSON blocks in display formatting
    }
    return '';
  });

  if (isStreaming) {
    formatted = formatted.replace(
      /```personal-agent-action[\s\S]*$/i,
      '\n> 正在生成待确认动作…'
    );
  }

  return formatted.trim();
}

/** Derived display-only receipts. They are not sent back as model messages. */
export function botReceiptTurns(
  snapshot: import('./personalBot.js').BotSnapshot | undefined
): PersistedTurn[] {
  if (!snapshot) return [];
  const dividers = snapshot.conversation.segments
    .slice(1)
    .filter((s) => s.startedAt)
    .map((s) => ({
      id: 'bot-divider:' + s.agentId + ':' + s.sessionId,
      role: 'assistant' as const,
      createdAt: s.startedAt!,
      completedAt: s.startedAt!,
      text: `Context renewed · ${s.agentId.toUpperCase()} · History retained`,
    }));
  const receipts = snapshot.runs
    .filter((r) => r.conversationId === snapshot.conversation.id)
    .flatMap((r) => {
      const entries =
        r.receipts ??
        (r.finishedAt !== null && r.status !== 'running' && r.status !== 'queued'
          ? [{ at: r.finishedAt, status: r.status, result: r.result, error: r.error }]
          : []);
      return entries
        .filter((e) => e.result?.trim() !== '(no update)')
        .map((e, i) => ({
          id: `bot-receipt:${r.id}:${i}`,
          role: 'assistant' as const,
          createdAt: e.at,
          completedAt: e.at,
          text: `**Background · ${r.title}** · ${e.status}\n\n${e.result ?? e.error ?? 'Run ended.'}`,
        }));
    });
  return [...dividers, ...receipts];
}

/** Shared selection feedback semantics for the VS Code and native chat clients. */
export interface QuickQuoteAction {
  key: string;
  label: string;
  emoji: string;
  color: string;
  prompt: string;
}

export const QUICK_QUOTE_ACTIONS: readonly QuickQuoteAction[] = [
  { key: '1', label: 'Clarify this', emoji: '❓', color: '#d97706', prompt: '请解释清楚这段内容。' },
  { key: '2', label: 'Missing overview', emoji: '🗺️', color: '#9333ea', prompt: '这里缺少整体概览，请补充说明。' },
  { key: '3', label: 'Verify this', emoji: '🔍', color: '#ea580c', prompt: '请核实这个结论是否正确。' },
  { key: '4', label: 'Give me an example', emoji: '🔬', color: '#0891b2', prompt: '请给一个具体例子说明。' },
  { key: '5', label: 'Match existing patterns', emoji: '🧬', color: '#0d9488', prompt: '请确保符合项目现有模式与规范。' },
  { key: '6', label: 'Consider alternatives', emoji: '🔄', color: '#db2777', prompt: '有没有其他替代方案及取舍？' },
  { key: '7', label: 'Ensure no regression', emoji: '📉', color: '#b45309', prompt: '请确认这里不会引入回归问题。' },
  { key: '8', label: 'Out of scope', emoji: '🚫', color: '#dc2626', prompt: '这部分不在当前范围内，先忽略。' },
  { key: '9', label: 'Needs tests', emoji: '🧪', color: '#2563eb', prompt: '这里需要补充测试。' },
  { key: '0', label: 'Looks good', emoji: '👍', color: '#16a34a', prompt: 'Looks good.' },
];
