import * as fs from 'node:fs';
import * as path from 'node:path';
import type { ContentBlock } from '@agentclientprotocol/sdk';
import type {
  DaemonBroadcastEvent,
  DaemonKnownWorkspacePayload,
  PersonalAgentMilestoneEvent,
  PersonalAgentProfile,
  PersonalAgentStatePayload,
  PersonalApprovalItem,
  PersonalApprovalKind,
  PersonalConversationSummary,
  PersonalMemoryCategory,
  PersonalMemoryItem,
  PersonalPastChatItem,
  PersonalTaskItem,
  PersonalTaskPriority,
  PersonalTaskStatus,
} from '@vscode-chat/shared/daemonProtocol';
import {
  AGENT_IDS,
  isAgentId,
  type AgentId,
  type PersistedSession,
  type PersistedTurn,
  type SessionConfigState,
} from '@vscode-chat/shared/protocol';
import { getDaemonHomeDir, normalizeWorkspacePath } from './config.js';
import { DEFAULT_PERSONAL_AGENT_ID, PersonalAgentStore } from './personalAgentStore.js';
import type { DuneSqliteStore } from './sqliteStore.js';
import { extractPromptImages, type WorkspaceRuntime, type WorkspaceRuntimeManager } from './workspaceRuntime.js';

export const ROLLING_SUMMARY_KEEP_RECENT_TURNS = 12;
export const ROLLING_SUMMARY_CHUNK_SIZE = 10;
export const PERSONAL_PAST_CHATS_MAX = 20;
const MEMORY_FILE_MAX_CHARS = 4000;

export interface PersonalMemoryFileContext {
  userMd: string | null;
  memoryMd: string | null;
  dailyNotes: Array<{ date: string; content: string }>;
}

function readOptionalTrimmedFile(filePath: string, maxChars = MEMORY_FILE_MAX_CHARS): string | null {
  try {
    if (!fs.existsSync(filePath)) {
      return null;
    }
    const raw = fs.readFileSync(filePath, 'utf8').trim();
    if (!raw) {
      return null;
    }
    return raw.length > maxChars ? `${raw.slice(0, maxChars)}\n... (truncated)` : raw;
  } catch {
    return null;
  }
}

function formatLocalDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function readPersonalMemoryFiles(
  workspaceCwd: string,
  now = new Date()
): PersonalMemoryFileContext {
  const userMd = readOptionalTrimmedFile(path.join(workspaceCwd, 'USER.md'));
  const memoryMd = readOptionalTrimmedFile(path.join(workspaceCwd, 'MEMORY.md'));
  const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const dates = [formatLocalDate(yesterday), formatLocalDate(now)];
  const dailyNotes: Array<{ date: string; content: string }> = [];
  for (const date of dates) {
    const content = readOptionalTrimmedFile(path.join(workspaceCwd, 'memory', `${date}.md`), 2500);
    if (content) {
      dailyNotes.push({ date, content });
    }
  }
  return { userMd, memoryMd, dailyNotes };
}

export type ExtractedPersonalAgentAction =
  | {
      type: 'propose_approval';
      kind: PersonalApprovalKind;
      title: string;
      summary?: string;
      payload?: Record<string, unknown>;
    }
  | {
      type: 'create_task';
      title: string;
      description?: string;
      priority?: PersonalTaskPriority;
      workspaceCwd?: string;
    }
  | {
      type: 'save_memory';
      category?: PersonalMemoryCategory;
      content: string;
      pinned?: boolean;
    };

const VALID_APPROVAL_KINDS = new Set<PersonalApprovalKind>([
  'project_session_dispatch',
  'create_task',
  'reply_draft',
  'custom',
]);

const VALID_PRIORITIES = new Set<PersonalTaskPriority>(['low', 'medium', 'high']);

const VALID_MEMORY_CATEGORIES = new Set<PersonalMemoryCategory>([
  'preference',
  'fact',
  'rule',
  'summary',
]);

const EXECUTABLE_REPLY_TARGETS = new Set([
  'jira_comment',
  'jira_transition',
  'confluence_update',
  'confluence_comment',
]);

export function buildApprovedReplyDraftExecutionPrompt(input: {
  target: string;
  issueKey?: string;
  pageId?: string;
  url?: string;
  transitionName?: string;
  draftText: string;
  title: string;
}): string {
  const targetRef = input.issueKey
    ? `Jira issue ${input.issueKey}`
    : input.pageId
      ? `Confluence page ${input.pageId}`
      : input.target;
  const lines = [
    '[Approved External Action — Execute Now]',
    `The user explicitly approved the following "${input.target}" action from the Approval Inbox: ${input.title}.`,
    `Target: ${targetRef}`,
  ];
  if (input.url) {
    lines.push(`URL: ${input.url}`);
  }
  if (input.transitionName) {
    lines.push(`Transition: ${input.transitionName}`);
  }
  lines.push(
    'Instructions:',
    '- Follow the `atlassian-mcp` skill workflow and use the mounted Atlassian MCP tools to execute this action now.',
    '- Use the exact approved content below without rewriting or adding extra fluff.',
    '- Do NOT emit another `personal-agent-action` / `propose_approval` block for this action.',
    '- When finished, reply briefly with the execution status and link.'
  );
  if (input.draftText) {
    lines.push('\n[Approved Content]', input.draftText, '[End Approved Content]');
  }
  return lines.join('\n');
}

/**
 * Extracts structured `personal-agent-action` JSON blocks emitted by the Personal Agent.
 * Malformed or unrecognized blocks are safely ignored.
 */
export function extractPersonalAgentActions(text: string): ExtractedPersonalAgentAction[] {
  const actions: ExtractedPersonalAgentAction[] = [];
  const regex = /```personal-agent-action\s*([\s\S]*?)```/gi;
  let match: RegExpExecArray | null = null;

  while ((match = regex.exec(text)) !== null) {
    const rawJson = match[1]?.trim();
    if (!rawJson) {
      continue;
    }
    try {
      const parsed = JSON.parse(rawJson) as Record<string, unknown>;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        continue;
      }

      if (
        parsed.type === 'propose_approval' &&
        typeof parsed.title === 'string' &&
        parsed.title.trim()
      ) {
        const rawKind =
          typeof parsed.kind === 'string' ? (parsed.kind as PersonalApprovalKind) : 'custom';
        const kind: PersonalApprovalKind = VALID_APPROVAL_KINDS.has(rawKind) ? rawKind : 'custom';
        const payload =
          parsed.payload && typeof parsed.payload === 'object' && !Array.isArray(parsed.payload)
            ? (parsed.payload as Record<string, unknown>)
            : {};
        actions.push({
          type: 'propose_approval',
          kind,
          title: parsed.title.trim(),
          summary: typeof parsed.summary === 'string' ? parsed.summary.trim() : undefined,
          payload,
        });
      } else if (
        parsed.type === 'create_task' &&
        typeof parsed.title === 'string' &&
        parsed.title.trim()
      ) {
        const rawPriority =
          typeof parsed.priority === 'string'
            ? (parsed.priority as PersonalTaskPriority)
            : 'medium';
        actions.push({
          type: 'create_task',
          title: parsed.title.trim(),
          description: typeof parsed.description === 'string' ? parsed.description.trim() : undefined,
          priority: VALID_PRIORITIES.has(rawPriority) ? rawPriority : 'medium',
          workspaceCwd:
            typeof parsed.workspaceCwd === 'string' && parsed.workspaceCwd.trim()
              ? parsed.workspaceCwd.trim()
              : undefined,
        });
      } else if (
        parsed.type === 'save_memory' &&
        typeof parsed.content === 'string' &&
        parsed.content.trim()
      ) {
        const rawCat =
          typeof parsed.category === 'string' ? (parsed.category as PersonalMemoryCategory) : 'fact';
        actions.push({
          type: 'save_memory',
          category: VALID_MEMORY_CATEGORIES.has(rawCat) ? rawCat : 'fact',
          content: parsed.content.trim(),
          pinned: typeof parsed.pinned === 'boolean' ? parsed.pinned : true,
        });
      }
    } catch {
      // Ignore malformed JSON blocks from assistant text.
    }
  }

  return actions;
}

/**
 * Produces a concise, single-paragraph milestone summary from an assistant turn
 * without dumping raw tool logs into the main Personal Agent thread.
 */
export function summarizeMilestoneTurn(turn: PersistedTurn): string {
  const stripped = (turn.text || '')
    .replace(/```[\s\S]*?```/g, '[代码块]')
    .replace(/\s+/g, ' ')
    .trim();
  const toolCount = turn.toolCalls?.length ?? 0;
  const toolPrefix = toolCount > 0 ? `（调用 ${toolCount} 个工具）` : '';
  const excerpt =
    stripped.length > 220 ? `${stripped.slice(0, 220).trimEnd()}…` : stripped || '本轮执行已完成';
  return `完成本轮执行${toolPrefix}：${excerpt}`;
}

/**
 * Compacts a window of older conversation turns into a concise rolling summary
 * so the continuous thread stays lightweight over long periods.
 */
export function summarizeTurnsWindow(turns: PersistedTurn[]): string {
  const userTopics: string[] = [];
  const assistantHighlights: string[] = [];

  for (const turn of turns) {
    const clean = (turn.text || '')
      .replace(/```[\s\S]*?```/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!clean) {
      continue;
    }
    const clipped = clean.length > 80 ? `${clean.slice(0, 80).trimEnd()}…` : clean;
    if (turn.role === 'user') {
      userTopics.push(clipped);
    } else {
      assistantHighlights.push(clipped);
    }
  }

  const parts: string[] = [];
  if (userTopics.length > 0) {
    parts.push(`用户关注：${userTopics.slice(0, 4).join('；')}`);
  }
  if (assistantHighlights.length > 0) {
    parts.push(`处理结论：${assistantHighlights.slice(-3).join('；')}`);
  }
  return parts.join(' | ') || `归档了 ${turns.length} 轮历史对话`;
}

export function resolveDispatchModel(
  payload: Record<string, unknown>,
  sessionConfig: SessionConfigState | null
): { modelId: string | null; modelLabel: string | null; effortId: string | null } {
  const models = sessionConfig?.availableModels ?? [];
  const efforts = sessionConfig?.availableEfforts ?? [];

  let modelId: string | null =
    typeof payload.modelId === 'string' && payload.modelId.trim() ? payload.modelId.trim() : null;
  let modelLabel: string | null = modelId;

  if (modelId && models.length > 0) {
    const exact = models.find(
      (m) => m.value === modelId || m.name.toLowerCase() === modelId!.toLowerCase()
    );
    if (exact) {
      modelId = exact.value;
      modelLabel = exact.name;
    }
  } else if (!modelId && typeof payload.tier === 'string' && models.length > 0) {
    const tier = payload.tier.toLowerCase();
    const matcher =
      tier === 'fast'
        ? /flash|lite|\blow\b|\bmini\b|haiku|\bfast\b/i
        : tier === 'deep'
          ? /xhigh|\bhigh\b|opus|\bpro\b|\bdeep\b/i
          : /medium|\bmed\b|sonnet|balanced/i;
    const matched = models.find((m) => matcher.test(m.name) || matcher.test(m.value));
    if (matched) {
      modelId = matched.value;
      modelLabel = matched.name;
    }
  }

  let effortId: string | null =
    typeof payload.effortId === 'string' && payload.effortId.trim()
      ? payload.effortId.trim()
      : null;
  if (!effortId && typeof payload.tier === 'string' && efforts.length > 0) {
    const tier = payload.tier.toLowerCase();
    const target = tier === 'fast' ? /low/i : tier === 'deep' ? /high/i : /med/i;
    const matched = efforts.find((e) => target.test(e.value) || target.test(e.name));
    if (matched) {
      effortId = matched.value;
    }
  }

  return { modelId, modelLabel, effortId };
}

export function buildPersonalAgentContextPreamble(input: {
  profile: PersonalAgentProfile;
  workspaces: DaemonKnownWorkspacePayload[];
  tasks: PersonalTaskItem[];
  approvals: PersonalApprovalItem[];
  memories: PersonalMemoryItem[];
  events?: PersonalAgentMilestoneEvent[];
  summaries?: PersonalConversationSummary[];
  sessionConfig?: SessionConfigState | null;
  memoryFiles?: PersonalMemoryFileContext;
}): string {
  const lines: string[] = [];
  lines.push('[Personal Agent System Context]');
  lines.push(`Name: ${input.profile.name}`);
  lines.push(`Persona:\n${input.profile.persona}`);

  if (input.memoryFiles?.userMd) {
    lines.push(`\n[User Profile (USER.md)]\n${input.memoryFiles.userMd}`);
  }
  if (input.memoryFiles?.memoryMd) {
    lines.push(`\n[Long-Term Memory (MEMORY.md)]\n${input.memoryFiles.memoryMd}`);
  }
  if (input.memoryFiles && input.memoryFiles.dailyNotes.length > 0) {
    lines.push('\n[Recent Daily Notes]');
    for (const note of input.memoryFiles.dailyNotes) {
      lines.push(`### ${note.date}\n${note.content}`);
    }
  }

  const pinnedMemories = input.memories.filter((m) => m.pinned).slice(0, 15);
  if (pinnedMemories.length > 0) {
    lines.push('\n[Pinned Personal Memories]');
    for (const m of pinnedMemories) {
      lines.push(`- (${m.category}) ${m.content}`);
    }
  }

  const recentSummaries = (input.summaries ?? []).slice(-6);
  if (recentSummaries.length > 0) {
    lines.push('\n[Conversation History Summaries]');
    for (const s of recentSummaries) {
      lines.push(`- Turns #${s.startTurnIndex + 1}-${s.endTurnIndex + 1}: ${s.summary}`);
    }
  }

  if (input.workspaces.length > 0) {
    lines.push('\n[Known Project Workspaces]');
    for (const ws of input.workspaces.slice(0, 20)) {
      lines.push(`- ${ws.name}: ${ws.cwd}`);
    }
  }

  const activeTasks = input.tasks
    .filter((t) => t.status !== 'done' && t.status !== 'cancelled')
    .slice(0, 15);
  if (activeTasks.length > 0) {
    lines.push('\n[Active Tasks]');
    for (const t of activeTasks) {
      const proj = t.workspaceCwd ? ` | project=${t.workspaceCwd}` : '';
      const sess = t.sessionId ? ` | session=${t.sessionId}` : '';
      const handoff = t.handoffState !== 'agent' ? ` | handoff=${t.handoffState}` : '';
      const milestone = t.lastMilestoneSummary ? ` | last=${t.lastMilestoneSummary}` : '';
      lines.push(`- [${t.status}/${t.priority}] ${t.title}${proj}${sess}${handoff}${milestone}`);
    }
  }

  const pendingApprovals = input.approvals.filter((a) => a.status === 'pending').slice(0, 10);
  if (pendingApprovals.length > 0) {
    lines.push('\n[Pending Approval Inbox]');
    for (const a of pendingApprovals) {
      lines.push(`- (${a.kind}) ${a.title}${a.summary ? `: ${a.summary}` : ''}`);
    }
  }

  const recentEvents = (input.events ?? []).slice(0, 8);
  if (recentEvents.length > 0) {
    lines.push('\n[Recent Project Session Milestones]');
    for (const ev of recentEvents) {
      lines.push(`- [${ev.kind}] ${ev.summary}`);
    }
  }

  const availableModels = input.sessionConfig?.availableModels ?? [];
  if (availableModels.length > 0) {
    lines.push('\n[Available Models for Project Dispatch]');
    for (const m of availableModels.slice(0, 15)) {
      lines.push(`- ${m.name} (modelId="${m.value}")`);
    }
  }

  lines.push(
    '\n[Structured Action Protocol]',
    '当你建议执行需要用户确认的动作（例如派发项目会话、草拟外部回复）时，可在回复末尾附带一个 JSON 代码块（语言标记为 personal-agent-action），系统会自动将其加入用户的 Approval Inbox（若目标项目开启了自动放行且无冲突，则自动执行）：',
    '```personal-agent-action',
    '{"type":"propose_approval","kind":"project_session_dispatch","title":"在项目 X 中实现 XX","summary":"简述计划","payload":{"workspaceCwd":"/path/to/repo","tier":"fast","modelId":"可选，按难度选轻量/中档/高档模型","prompt":"具体给项目会话的指令"}}',
    '```',
    'Jira / Confluence（Atlassian MCP）护栏与草稿格式：',
    '- 读取 Jira Ticket 或 Confluence 页面时，可以直接调用已挂载的 Atlassian MCP 工具（并按需结合对应代码仓库上下文查证）。',
    '- 涉及任何 Jira / Confluence 写操作（发评论、流转状态、更新页面）时，必须先主动调用/遵循 `atlassian-mcp` skill 的评论与格式规范，并产出 `kind:"reply_draft"` 的 Approval 卡片等待用户批准；未收到 `[Approved External Action — Execute Now]` 指令前，不得直接调用 Atlassian MCP 写工具。',
    '```personal-agent-action',
    '{"type":"propose_approval","kind":"reply_draft","title":"回复 Jira XXX-123","summary":"简述回复目的","payload":{"target":"jira_comment","issueKey":"XXX-123","url":"https://...","draftText":"最终要发送的正文"}}',
    '```',
    '支持的 `target`：`jira_comment`、`jira_transition`（可附 `transitionName`）、`confluence_update`（用 `pageId`）、`confluence_comment`（用 `pageId`）。',
    '选型原则：简单的 git 提交、跑测试、查状态、改文案等任务请优先指定 tier="fast" 或列表中的轻量/低档模型；常规功能开发用 tier="balanced"；复杂架构设计或疑难排查再选 tier="deep"。',
    '若只需直接记录一条待办或记住用户偏好，可使用 {"type":"create_task","title":"...","priority":"medium"} 或 {"type":"save_memory","category":"preference","content":"..."}。',
    '[End Personal Agent System Context]'
  );

  return lines.join('\n');
}

function prependContextToPrompt(
  prompt: string | ContentBlock[],
  contextPreamble: string
): string | ContentBlock[] {
  if (typeof prompt === 'string') {
    return `${contextPreamble}\n\n[User Message]\n${prompt}`;
  }
  return [{ type: 'text', text: `${contextPreamble}\n\n[User Message]\n` }, ...prompt];
}

export interface PersonalAgentServiceOptions {
  homeDir?: string;
  sqliteStore: DuneSqliteStore;
  workspaceManager: WorkspaceRuntimeManager;
  getDefaultAgent: () => AgentId;
  listKnownWorkspaces: () => DaemonKnownWorkspacePayload[];
  broadcastToAll: (agentId: AgentId, event: DaemonBroadcastEvent) => void;
  broadcastToWorkspace: (workspaceKey: string, agentId: AgentId, event: DaemonBroadcastEvent) => void;
  log?: (msg: string) => void;
}

export class PersonalAgentService {
  private readonly homeDir?: string;
  private readonly store: PersonalAgentStore;
  private readonly workspaceManager: WorkspaceRuntimeManager;
  private readonly getDefaultAgent: () => AgentId;
  private readonly listKnownWorkspaces: () => DaemonKnownWorkspacePayload[];
  private readonly broadcastToAll: (agentId: AgentId, event: DaemonBroadcastEvent) => void;
  private readonly broadcastToWorkspace: (
    workspaceKey: string,
    agentId: AgentId,
    event: DaemonBroadcastEvent
  ) => void;
  private readonly log: (msg: string) => void;
  private readonly lastProcessedTurnCount = new Map<string, number>();

  constructor(options: PersonalAgentServiceOptions) {
    this.homeDir = options.homeDir;
    this.store = new PersonalAgentStore(options.sqliteStore.getDatabase());
    this.workspaceManager = options.workspaceManager;
    this.getDefaultAgent = options.getDefaultAgent;
    this.listKnownWorkspaces = options.listKnownWorkspaces;
    this.broadcastToAll = options.broadcastToAll;
    this.broadcastToWorkspace = options.broadcastToWorkspace;
    this.log = options.log ?? (() => {});
  }

  public getDefaultWorkspaceCwd(): string {
    const dir = path.join(getDaemonHomeDir(this.homeDir), 'personal');
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    return dir;
  }

  public getProfile(personalAgentId = DEFAULT_PERSONAL_AGENT_ID): PersonalAgentProfile {
    return this.store.getOrCreateProfile({
      id: personalAgentId,
      defaultWorkspaceCwd: this.getDefaultWorkspaceCwd(),
      defaultBackendAgentId: this.getDefaultAgent(),
    });
  }

  private ensureWorkspaceRuntime(profile: PersonalAgentProfile): WorkspaceRuntime {
    if (!fs.existsSync(profile.workspaceCwd)) {
      fs.mkdirSync(profile.workspaceCwd, { recursive: true });
    }
    return this.workspaceManager.getOrCreate(profile.workspaceCwd);
  }

  public async getState(
    personalAgentId = DEFAULT_PERSONAL_AGENT_ID
  ): Promise<PersonalAgentStatePayload> {
    const profile = this.getProfile(personalAgentId);
    const ws = this.ensureWorkspaceRuntime(profile);
    const rt = ws.getRuntime(profile.backendAgentId);

    let session = null;
    if (profile.sessionId) {
      try {
        session = await ws.ensureSessionLoaded(profile.backendAgentId, profile.sessionId);
      } catch (err) {
        this.log(
          `[personal-agent] failed to load continuous session ${profile.sessionId}: ${
            err instanceof Error ? err.message : String(err)
          }`
        );
        session = rt.store.getSessions().find((s) => s.id === profile.sessionId) ?? null;
      }
    }

    const replyState = profile.sessionId
      ? ws.getSessionReplyState(profile.backendAgentId, profile.sessionId)
      : { state: 'idle' as const };

    return {
      profile,
      connectionState: rt.backend.connectionState,
      connectionError: rt.backend.connectionError,
      session,
      sessionConfig:
        ws.getSessionConfig(profile.backendAgentId, profile.sessionId) ??
        ws.getInitialSessionConfig(profile.backendAgentId),
      isStreaming: replyState.state === 'responding' || replyState.state === 'running_tool',
      tasks: this.store.listTasks(profile.id),
      approvals: this.store.listApprovals(profile.id),
      memories: this.store.listMemories(profile.id),
      events: this.store.listEvents(profile.id, 30),
      summaries: this.store.listSummaries(profile.id, profile.sessionId),
      pastChats: this.listPastChats(profile, ws),
    };
  }

  private listPastChats(
    profile: PersonalAgentProfile,
    ws: WorkspaceRuntime
  ): PersonalPastChatItem[] {
    const rt = ws.getRuntime(profile.backendAgentId);
    return rt.store
      .getSessions()
      .filter((s) => s.id !== profile.sessionId && (s.turns.length > 0 || s.title.trim().length > 0))
      .sort((a, b) => (b.updatedAt ?? b.createdAt ?? 0) - (a.updatedAt ?? a.createdAt ?? 0))
      .slice(0, PERSONAL_PAST_CHATS_MAX)
      .map((s) => {
        const firstUserTurn = s.turns.find((t) => t.role === 'user')?.text?.trim();
        const fallbackTitle = firstUserTurn
          ? firstUserTurn.slice(0, 60)
          : s.title?.trim() || 'Untitled chat';
        return {
          sessionId: s.id,
          title: s.title?.trim() && s.title !== 'New Chat' ? s.title.trim() : fallbackTitle,
          updatedAt: s.updatedAt ?? s.createdAt ?? 0,
          turnCount: s.turns.length,
        };
      });
  }

  public async newChat(
    personalAgentId = DEFAULT_PERSONAL_AGENT_ID
  ): Promise<{ session: PersistedSession; pastChats: PersonalPastChatItem[] }> {
    let profile = this.getProfile(personalAgentId);
    const ws = this.ensureWorkspaceRuntime(profile);
    const created = await ws.createSession(profile.backendAgentId);
    const updated = this.store.updateProfile(profile.id, { sessionId: created.id });
    if (updated) {
      profile = updated;
    }
    this.notifyUpdated(profile, 'session');
    return {
      session: created,
      pastChats: this.listPastChats(profile, ws),
    };
  }

  public async switchChat(
    sessionId: string,
    personalAgentId = DEFAULT_PERSONAL_AGENT_ID
  ): Promise<{ session: PersistedSession | null; pastChats: PersonalPastChatItem[] }> {
    let profile = this.getProfile(personalAgentId);
    const ws = this.ensureWorkspaceRuntime(profile);
    const loaded = await ws.ensureSessionLoaded(profile.backendAgentId, sessionId);
    const updated = this.store.updateProfile(profile.id, { sessionId });
    if (updated) {
      profile = updated;
    }
    this.notifyUpdated(profile, 'session');
    return {
      session: loaded,
      pastChats: this.listPastChats(profile, ws),
    };
  }

  public updateProfile(input: {
    personalAgentId?: string;
    name?: string;
    persona?: string;
    backendAgentId?: AgentId;
    autoApproveProjectDispatch?: boolean;
    autoApproveWorkspaces?: string[];
    maxAutoTurnsPerTask?: number;
    dispatchCooldownSeconds?: number;
  }): PersonalAgentProfile {
    const current = this.getProfile(input.personalAgentId);
    const updated = this.store.updateProfile(current.id, {
      name: input.name,
      persona: input.persona,
      backendAgentId: input.backendAgentId,
      autoApproveProjectDispatch: input.autoApproveProjectDispatch,
      autoApproveWorkspaces: input.autoApproveWorkspaces,
      maxAutoTurnsPerTask: input.maxAutoTurnsPerTask,
      dispatchCooldownSeconds: input.dispatchCooldownSeconds,
    });
    if (!updated) {
      throw new Error('Personal Agent profile not found');
    }
    this.notifyUpdated(updated, 'profile');
    return updated;
  }

  public async sendMessage(input: {
    personalAgentId?: string;
    prompt: string | ContentBlock[];
    displayPrompt: string;
  }): Promise<{ ok: true; sessionId: string }> {
    let profile = this.getProfile(input.personalAgentId);
    const ws = this.ensureWorkspaceRuntime(profile);

    let sessionId = profile.sessionId;
    if (!sessionId) {
      const created = await ws.createSession(profile.backendAgentId);
      sessionId = created.id;
      const updated = this.store.updateProfile(profile.id, { sessionId });
      if (updated) {
        profile = updated;
      }
      this.notifyUpdated(profile, 'session');
    }

    const preamble = buildPersonalAgentContextPreamble({
      profile,
      workspaces: this.listKnownWorkspaces().filter(
        (w) => w.workspaceKey !== profile.workspaceKey
      ),
      tasks: this.store.listTasks(profile.id),
      approvals: this.store.listApprovals(profile.id),
      memories: this.store.listMemories(profile.id),
      events: this.store.listEvents(profile.id, 8),
      summaries: this.store.listSummaries(profile.id, sessionId),
      sessionConfig:
        ws.getSessionConfig(profile.backendAgentId, sessionId) ??
        ws.getInitialSessionConfig(profile.backendAgentId),
      memoryFiles: readPersonalMemoryFiles(profile.workspaceCwd),
    });

    const finalPrompt = prependContextToPrompt(input.prompt, preamble);

    this.broadcastToWorkspace(ws.workspaceKey, profile.backendAgentId, {
      type: 'daemon/userTurnAppended',
      payload: {
        sessionId,
        prompt: input.displayPrompt,
        timestamp: Date.now(),
        images: extractPromptImages(input.prompt, input.displayPrompt).map(({ token, mimeType, data }) => ({
          token, mimeType, dataUrl: `data:${mimeType};base64,${data}`,
        })),
      },
    });

    await ws.sendPrompt(profile.backendAgentId, sessionId, finalPrompt, input.displayPrompt);
    return { ok: true, sessionId };
  }

  public async cancelTurn(personalAgentId = DEFAULT_PERSONAL_AGENT_ID): Promise<{ ok: true }> {
    const profile = this.getProfile(personalAgentId);
    if (!profile.sessionId) {
      return { ok: true };
    }
    const ws = this.ensureWorkspaceRuntime(profile);
    await ws.cancelTurn(profile.backendAgentId, profile.sessionId);
    return { ok: true };
  }

  public async setConfigOption(input: {
    personalAgentId?: string;
    configId: string;
    value: string;
  }): Promise<SessionConfigState | null> {
    const profile = this.getProfile(input.personalAgentId);
    const ws = this.ensureWorkspaceRuntime(profile);
    let sessionId = profile.sessionId;
    if (!sessionId) {
      const created = await ws.createSession(profile.backendAgentId);
      sessionId = created.id;
      this.store.updateProfile(profile.id, { sessionId });
    }
    return ws.setConfigOption(profile.backendAgentId, sessionId, input.configId, input.value);
  }

  /**
   * Checks whether dispatching to `workspaceCwd` conflicts with another active
   * managed task or a currently streaming session in the same repository.
   */
  public detectWorkspaceConflict(
    personalAgentId: string,
    workspaceCwd: string,
    targetSessionId?: string | null
  ): string | null {
    const targetKey = normalizeWorkspacePath(workspaceCwd);
    const activeTasks = this.store
      .listTasks(personalAgentId)
      .filter(
        (t) =>
          t.status === 'in_progress' &&
          t.workspaceCwd &&
          normalizeWorkspacePath(t.workspaceCwd) === targetKey &&
          (!targetSessionId || t.sessionId !== targetSessionId)
      );

    if (activeTasks.length > 0) {
      const first = activeTasks[0]!;
      return `同仓库已有进行中的托管任务「${first.title}」，为避免并发修改冲突已拦截`;
    }

    const ws = this.workspaceManager.get(workspaceCwd);
    if (ws) {
      for (const agentId of AGENT_IDS) {
        for (const sess of ws.getRuntime(agentId).store.getSessions()) {
          if (targetSessionId && sess.id === targetSessionId) {
            continue;
          }
          const reply = ws.getSessionReplyState(agentId, sess.id);
          if (reply.state === 'responding' || reply.state === 'running_tool') {
            return `同仓库有另一个活跃会话（${sess.title || sess.id}）正在执行中`;
          }
        }
      }
    }

    return null;
  }

  private isAutoApproveAllowed(profile: PersonalAgentProfile, workspaceCwd: string): boolean {
    if (profile.autoApproveProjectDispatch) {
      return true;
    }
    const key = normalizeWorkspacePath(workspaceCwd);
    return profile.autoApproveWorkspaces.includes(key);
  }

  /**
   * Called by DaemonServer when any workspace emits `acp/turnFinished`.
   * 1) If it is the Personal Agent's continuous thread: extracts actions (auto-executing
   *    allowed project dispatches if policy & guardrails pass) and compacts old turns.
   * 2) If it is a managed Project Session: records a concise milestone summary on the task.
   */
  public handleWorkspaceTurnFinished(
    workspaceKey: string,
    agentId: AgentId,
    sessionId: string
  ): void {
    const profile = this.getProfile(DEFAULT_PERSONAL_AGENT_ID);

    if (
      profile.workspaceKey === workspaceKey &&
      profile.backendAgentId === agentId &&
      profile.sessionId === sessionId
    ) {
      this.handlePersonalAgentOwnTurnFinished(profile, agentId, sessionId);
      return;
    }

    // Check if this belongs to any managed Project Session task
    const linkedTasks = this.store
      .findTasksBySession(sessionId, agentId)
      .filter((t) => t.status !== 'done' && t.status !== 'cancelled');
    if (linkedTasks.length === 0) {
      return;
    }

    const ws = this.workspaceManager.list().find((w) => w.workspaceKey === workspaceKey);
    const session = ws?.getRuntime(agentId).store.getSessions().find((s) => s.id === sessionId);
    const lastTurn =
      session && session.turns.length > 0 ? session.turns[session.turns.length - 1] : null;
    const summary =
      lastTurn && lastTurn.role === 'assistant'
        ? summarizeMilestoneTurn(lastTurn)
        : '项目会话已完成本轮执行';
    const fullReceiptText =
      lastTurn && lastTurn.role === 'assistant' && lastTurn.text
        ? lastTurn.text.slice(0, 8000)
        : summary;
    const now = Date.now();

    for (const task of linkedTasks) {
      this.store.updateTask(task.id, {
        lastMilestoneSummary: summary,
        lastReceiptText: fullReceiptText,
        lastMilestoneAt: now,
      });
      this.store.recordEvent({
        personalAgentId: task.personalAgentId,
        taskId: task.id,
        workspaceCwd: task.workspaceCwd,
        sessionId,
        backendAgentId: agentId,
        kind: 'milestone_completed',
        summary: `[${task.title}] ${summary}`,
      });
    }

    this.notifyUpdated(profile, 'tasks');
  }

  public handleWorkspaceTurnError(
    workspaceKey: string,
    agentId: AgentId,
    sessionId: string,
    errorMessage: string
  ): void {
    const profile = this.getProfile(DEFAULT_PERSONAL_AGENT_ID);
    if (
      profile.workspaceKey === workspaceKey &&
      profile.backendAgentId === agentId &&
      profile.sessionId === sessionId
    ) {
      return;
    }

    const linkedTasks = this.store
      .findTasksBySession(sessionId, agentId)
      .filter((t) => t.status !== 'done' && t.status !== 'cancelled');
    if (linkedTasks.length === 0) {
      return;
    }

    const summary = `执行出错：${errorMessage.slice(0, 200)}`;
    const now = Date.now();
    for (const task of linkedTasks) {
      this.store.updateTask(task.id, {
        status: 'blocked',
        lastMilestoneSummary: summary,
        lastMilestoneAt: now,
      });
      this.store.recordEvent({
        personalAgentId: task.personalAgentId,
        taskId: task.id,
        workspaceCwd: task.workspaceCwd,
        sessionId,
        backendAgentId: agentId,
        kind: 'milestone_error',
        summary: `[${task.title}] ${summary}`,
      });
    }
    this.notifyUpdated(profile, 'tasks');
  }

  /**
   * Called by DaemonServer when a user manually sends `prompt/send` to a workspace session.
   * If that session is currently managed by the Personal Agent (`handoffState === 'agent'`),
   * switches it to `'user'` so the Personal Agent pauses automated follow-ups.
   */
  public handleUserManualPrompt(
    workspaceKey: string,
    agentId: AgentId,
    sessionId: string
  ): void {
    const profile = this.getProfile(DEFAULT_PERSONAL_AGENT_ID);
    if (
      profile.workspaceKey === workspaceKey &&
      profile.backendAgentId === agentId &&
      profile.sessionId === sessionId
    ) {
      return;
    }

    const linkedTasks = this.store
      .findTasksBySession(sessionId, agentId)
      .filter(
        (t) =>
          t.status !== 'done' &&
          t.status !== 'cancelled' &&
          t.handoffState === 'agent'
      );
    if (linkedTasks.length === 0) {
      return;
    }

    for (const task of linkedTasks) {
      this.store.updateTask(task.id, { handoffState: 'user' });
      this.store.recordEvent({
        personalAgentId: task.personalAgentId,
        taskId: task.id,
        workspaceCwd: task.workspaceCwd,
        sessionId,
        backendAgentId: agentId,
        kind: 'handoff_user',
        summary: `[${task.title}] 检测到你已手动接管该会话，Personal Agent 已暂停自动跟进`,
      });
    }
    this.notifyUpdated(profile, 'tasks');
  }

  private handlePersonalAgentOwnTurnFinished(
    profile: PersonalAgentProfile,
    agentId: AgentId,
    sessionId: string
  ): void {
    const ws = this.workspaceManager.get(profile.workspaceCwd);
    if (!ws) {
      return;
    }
    const session = ws.getRuntime(agentId).store.getSessions().find((s) => s.id === sessionId);
    if (!session || session.turns.length === 0) {
      return;
    }

    // Automatically compact older turns beyond the recent sliding window
    this.compactSessionSummariesInternal(profile, sessionId, session.turns);

    const turnKey = `${profile.id}:${sessionId}`;
    const prevCount = this.lastProcessedTurnCount.get(turnKey) ?? 0;
    if (session.turns.length <= prevCount) {
      return;
    }
    this.lastProcessedTurnCount.set(turnKey, session.turns.length);

    const lastTurn = session.turns[session.turns.length - 1];
    if (!lastTurn || lastTurn.role !== 'assistant' || !lastTurn.text) {
      return;
    }

    const actions = extractPersonalAgentActions(lastTurn.text);
    if (actions.length === 0) {
      return;
    }

    let createdApproval = false;
    let createdTask = false;
    let createdMemory = false;

    for (const action of actions) {
      if (action.type === 'propose_approval') {
        const payload = action.payload ?? {};
        const workspaceCwd =
          typeof payload.workspaceCwd === 'string' ? payload.workspaceCwd.trim() : '';
        const targetSessionId =
          typeof payload.sessionId === 'string' ? payload.sessionId.trim() : null;
        const conflict =
          action.kind === 'project_session_dispatch' && workspaceCwd
            ? this.detectWorkspaceConflict(profile.id, workspaceCwd, targetSessionId)
            : null;

        const enrichedPayload = conflict ? { ...payload, conflictWarning: conflict } : payload;
        const enrichedSummary = conflict
          ? `${action.summary ? `${action.summary}\n` : ''}⚠️ ${conflict}`
          : action.summary;

        const approval = this.store.createApproval({
          personalAgentId: profile.id,
          kind: action.kind,
          title: action.title,
          summary: enrichedSummary,
          payload: enrichedPayload,
        });
        createdApproval = true;

        if (
          action.kind === 'project_session_dispatch' &&
          workspaceCwd &&
          !conflict &&
          this.isAutoApproveAllowed(profile, workspaceCwd)
        ) {
          void this.decideApproval({
            id: approval.id,
            decision: 'approve',
            decisionNote: '按项目策略自动批准执行',
          }).catch((err) => {
            this.log(
              `[personal-agent] auto-approve failed for ${approval.id}: ${
                err instanceof Error ? err.message : String(err)
              }`
            );
          });
        } else if (conflict && workspaceCwd && this.isAutoApproveAllowed(profile, workspaceCwd)) {
          this.store.recordEvent({
            personalAgentId: profile.id,
            workspaceCwd,
            kind: 'conflict_blocked',
            summary: `[${action.title}] ${conflict}，已降级为人工审批`,
          });
        }
      } else if (action.type === 'create_task') {
        this.store.createTask({
          personalAgentId: profile.id,
          title: action.title,
          description: action.description,
          priority: action.priority,
          workspaceCwd: action.workspaceCwd ?? null,
          source: 'agent',
        });
        createdTask = true;
      } else if (action.type === 'save_memory') {
        this.store.createMemory({
          personalAgentId: profile.id,
          category: action.category,
          content: action.content,
          pinned: action.pinned,
        });
        createdMemory = true;
      }
    }

    if (createdApproval) {
      this.notifyUpdated(profile, 'approvals');
    }
    if (createdTask) {
      this.notifyUpdated(profile, 'tasks');
    }
    if (createdMemory) {
      this.notifyUpdated(profile, 'memories');
    }
  }

  private compactSessionSummariesInternal(
    profile: PersonalAgentProfile,
    sessionId: string,
    turns: PersistedTurn[]
  ): PersonalConversationSummary[] {
    if (turns.length <= ROLLING_SUMMARY_KEEP_RECENT_TURNS) {
      return [];
    }
    const existing = this.store.listSummaries(profile.id, sessionId);
    let nextStart =
      existing.length > 0 ? existing[existing.length - 1]!.endTurnIndex + 1 : 0;
    const compactableLimit = turns.length - ROLLING_SUMMARY_KEEP_RECENT_TURNS;
    const created: PersonalConversationSummary[] = [];

    while (compactableLimit - nextStart >= ROLLING_SUMMARY_CHUNK_SIZE) {
      const endIndex = nextStart + ROLLING_SUMMARY_CHUNK_SIZE - 1;
      const slice = turns.slice(nextStart, endIndex + 1);
      const summaryText = summarizeTurnsWindow(slice);
      created.push(
        this.store.createSummary({
          personalAgentId: profile.id,
          sessionId,
          startTurnIndex: nextStart,
          endTurnIndex: endIndex,
          summary: summaryText,
        })
      );
      nextStart = endIndex + 1;
    }

    return created;
  }

  public async compactSummaries(
    personalAgentId = DEFAULT_PERSONAL_AGENT_ID
  ): Promise<{ created: PersonalConversationSummary[]; summaries: PersonalConversationSummary[] }> {
    const profile = this.getProfile(personalAgentId);
    if (!profile.sessionId) {
      return { created: [], summaries: this.store.listSummaries(profile.id) };
    }
    const ws = this.ensureWorkspaceRuntime(profile);
    const session = await ws.ensureSessionLoaded(profile.backendAgentId, profile.sessionId);
    const created = session
      ? this.compactSessionSummariesInternal(profile, profile.sessionId, session.turns)
      : [];
    const summaries = this.store.listSummaries(profile.id, profile.sessionId);
    if (created.length > 0) {
      this.notifyUpdated(profile, 'memories');
    }
    return { created, summaries };
  }

  public createTask(input: {
    personalAgentId?: string;
    title: string;
    description?: string;
    status?: PersonalTaskStatus;
    priority?: PersonalTaskPriority;
    workspaceCwd?: string | null;
    dueAt?: number | null;
  }): PersonalTaskItem {
    const profile = this.getProfile(input.personalAgentId);
    const task = this.store.createTask({
      ...input,
      personalAgentId: profile.id,
      source: 'user',
    });
    this.notifyUpdated(profile, 'tasks');
    return task;
  }

  public updateTask(
    id: string,
    patch: {
      title?: string;
      description?: string;
      status?: PersonalTaskStatus;
      priority?: PersonalTaskPriority;
      workspaceCwd?: string | null;
      sessionId?: string | null;
      backendAgentId?: AgentId | null;
      dueAt?: number | null;
    }
  ): PersonalTaskItem {
    const updated = this.store.updateTask(id, patch);
    if (!updated) {
      throw new Error('Task not found');
    }
    const profile = this.getProfile(updated.personalAgentId);
    this.notifyUpdated(profile, 'tasks');
    return updated;
  }

  public async controlTask(
    id: string,
    action: 'pause' | 'resume' | 'takeover' | 'stop'
  ): Promise<PersonalTaskItem> {
    const existing = this.store.getTask(id);
    if (!existing) {
      throw new Error('Task not found');
    }
    const profile = this.getProfile(existing.personalAgentId);

    if (action === 'pause') {
      const updated = this.store.updateTask(id, { handoffState: 'paused' })!;
      this.store.recordEvent({
        personalAgentId: profile.id,
        taskId: id,
        workspaceCwd: existing.workspaceCwd,
        sessionId: existing.sessionId,
        backendAgentId: existing.backendAgentId,
        kind: 'paused',
        summary: `[${existing.title}] 已暂停 Personal Agent 跟进`,
      });
      this.notifyUpdated(profile, 'tasks');
      return updated;
    }

    if (action === 'takeover') {
      const updated = this.store.updateTask(id, { handoffState: 'user' })!;
      this.store.recordEvent({
        personalAgentId: profile.id,
        taskId: id,
        workspaceCwd: existing.workspaceCwd,
        sessionId: existing.sessionId,
        backendAgentId: existing.backendAgentId,
        kind: 'handoff_user',
        summary: `[${existing.title}] 已切换为人工接管模式`,
      });
      this.notifyUpdated(profile, 'tasks');
      return updated;
    }

    if (action === 'resume') {
      const updated = this.store.updateTask(id, { handoffState: 'agent' })!;
      this.store.recordEvent({
        personalAgentId: profile.id,
        taskId: id,
        workspaceCwd: existing.workspaceCwd,
        sessionId: existing.sessionId,
        backendAgentId: existing.backendAgentId,
        kind: 'resumed',
        summary: `[${existing.title}] 已交回 Personal Agent 继续跟进`,
      });
      this.notifyUpdated(profile, 'tasks');
      return updated;
    }

    // action === 'stop'
    if (existing.workspaceCwd && existing.sessionId) {
      const ws = this.workspaceManager.get(existing.workspaceCwd);
      if (ws) {
        try {
          await ws.cancelTurn(existing.backendAgentId ?? profile.backendAgentId, existing.sessionId);
        } catch {
          // Ignore cancel errors if session is already idle
        }
      }
    }
    const stopped = this.store.updateTask(id, {
      status: 'cancelled',
      handoffState: 'paused',
    })!;
    this.store.recordEvent({
      personalAgentId: profile.id,
      taskId: id,
      workspaceCwd: existing.workspaceCwd,
      sessionId: existing.sessionId,
      backendAgentId: existing.backendAgentId,
      kind: 'stopped',
      summary: `[${existing.title}] 已终止托管任务并尝试停止关联会话`,
    });
    this.notifyUpdated(profile, 'tasks');
    return stopped;
  }

  public deleteTask(id: string): boolean {
    const removed = this.store.deleteTask(id);
    if (removed) {
      this.notifyUpdated(this.getProfile(DEFAULT_PERSONAL_AGENT_ID), 'tasks');
    }
    return removed;
  }

  public async getTaskReceipt(id: string): Promise<{
    task: PersonalTaskItem;
    events: PersonalAgentMilestoneEvent[];
    session: import('@vscode-chat/shared/protocol').PersistedSession | null;
  }> {
    const task = this.store.getTask(id);
    if (!task) {
      throw new Error('Task not found');
    }
    const events = this.store.listEventsForTask(id, 30);
    let session: import('@vscode-chat/shared/protocol').PersistedSession | null = null;
    if (task.workspaceCwd && task.sessionId) {
      try {
        const ws = this.workspaceManager.getOrCreate(task.workspaceCwd);
        session = await ws.ensureSessionLoaded(task.backendAgentId ?? 'agy', task.sessionId);
      } catch {
        const ws = this.workspaceManager.get(task.workspaceCwd);
        session =
          ws
            ?.getRuntime(task.backendAgentId ?? 'agy')
            .store.getSessions()
            .find((s) => s.id === task.sessionId) ?? null;
      }
    }
    return { task, events, session };
  }

  public createApproval(input: {
    personalAgentId?: string;
    kind: PersonalApprovalKind;
    title: string;
    summary?: string;
    payload?: Record<string, unknown>;
  }): PersonalApprovalItem {
    const profile = this.getProfile(input.personalAgentId);
    const approval = this.store.createApproval({
      ...input,
      personalAgentId: profile.id,
    });
    this.notifyUpdated(profile, 'approvals');
    return approval;
  }

  public async decideApproval(input: {
    id: string;
    decision: 'approve' | 'reject';
    decisionNote?: string;
    editedPayload?: Record<string, unknown>;
    force?: boolean;
  }): Promise<{
    approval: PersonalApprovalItem;
    createdTask?: PersonalTaskItem;
    dispatchedSessionId?: string;
    conflictWarning?: string;
  }> {
    const existing = this.store.getApproval(input.id);
    if (!existing) {
      throw new Error('Approval item not found');
    }
    if (existing.status !== 'pending') {
      throw new Error(`Approval item is already ${existing.status}`);
    }

    const profile = this.getProfile(existing.personalAgentId);

    if (input.decision === 'reject') {
      const rejected = this.store.updateApprovalDecision(existing.id, {
        status: 'rejected',
        decisionNote: input.decisionNote ?? null,
      })!;
      this.notifyUpdated(profile, 'approvals');
      return { approval: rejected };
    }

    const mergedPayload: Record<string, unknown> = {
      ...existing.payload,
      ...(input.editedPayload ?? {}),
    };

    if (existing.kind === 'create_task') {
      const taskTitle =
        typeof mergedPayload.taskTitle === 'string' && mergedPayload.taskTitle.trim()
          ? mergedPayload.taskTitle.trim()
          : existing.title;
      const taskDescription =
        typeof mergedPayload.description === 'string'
          ? mergedPayload.description.trim()
          : existing.summary;
      const workspaceCwd =
        typeof mergedPayload.workspaceCwd === 'string' && mergedPayload.workspaceCwd.trim()
          ? mergedPayload.workspaceCwd.trim()
          : null;
      const createdTask = this.store.createTask({
        personalAgentId: profile.id,
        title: taskTitle,
        description: taskDescription,
        status: 'todo',
        priority: 'medium',
        workspaceCwd,
        source: 'approval',
      });
      const executed = this.store.updateApprovalDecision(existing.id, {
        status: 'executed',
        payload: mergedPayload,
        decisionNote: input.decisionNote ?? null,
        result: { taskId: createdTask.id },
      })!;
      this.notifyUpdated(profile, 'approvals');
      this.notifyUpdated(profile, 'tasks');
      return { approval: executed, createdTask };
    }

    if (existing.kind === 'project_session_dispatch') {
      const workspaceCwd =
        typeof mergedPayload.workspaceCwd === 'string' ? mergedPayload.workspaceCwd.trim() : '';
      const promptText =
        typeof mergedPayload.prompt === 'string' ? mergedPayload.prompt.trim() : '';
      const targetAgentId: AgentId =
        isAgentId(mergedPayload.backendAgentId) ? mergedPayload.backendAgentId : profile.backendAgentId;
      const existingSessionId =
        typeof mergedPayload.sessionId === 'string' && mergedPayload.sessionId.trim()
          ? mergedPayload.sessionId.trim()
          : null;

      if (!workspaceCwd || !promptText) {
        const failed = this.store.updateApprovalDecision(existing.id, {
          status: 'failed',
          payload: mergedPayload,
          decisionNote: input.decisionNote ?? null,
          result: { error: 'workspaceCwd and prompt are required to dispatch a project session' },
        })!;
        this.notifyUpdated(profile, 'approvals');
        return { approval: failed };
      }

      // Guardrail 1: Check workspace concurrency conflict unless force === true
      const conflictWarning = this.detectWorkspaceConflict(
        profile.id,
        workspaceCwd,
        existingSessionId
      );
      if (conflictWarning && !input.force) {
        return {
          approval: existing,
          conflictWarning,
        };
      }

      // Guardrail 2: Check existing linked task handoff, max auto turns, and cooldown
      const existingLinkedTask = existingSessionId
        ? this.store
            .findTasksBySession(existingSessionId, targetAgentId)
            .find((t) => t.status !== 'done' && t.status !== 'cancelled')
        : null;
      if (existingLinkedTask && !input.force) {
        if (existingLinkedTask.handoffState !== 'agent') {
          const failed = this.store.updateApprovalDecision(existing.id, {
            status: 'failed',
            payload: mergedPayload,
            decisionNote: input.decisionNote ?? null,
            result: {
              error: `关联任务当前处于 ${existingLinkedTask.handoffState} 状态，已阻止自动派发`,
            },
          })!;
          this.notifyUpdated(profile, 'approvals');
          return { approval: failed };
        }
        if (existingLinkedTask.autoTurnsUsed >= profile.maxAutoTurnsPerTask) {
          const failed = this.store.updateApprovalDecision(existing.id, {
            status: 'failed',
            payload: mergedPayload,
            decisionNote: input.decisionNote ?? null,
            result: {
              error: `已达到单任务最大自动轮次上限（${profile.maxAutoTurnsPerTask}）`,
            },
          })!;
          this.notifyUpdated(profile, 'approvals');
          return { approval: failed };
        }
        if (
          existingLinkedTask.lastDispatchedAt &&
          profile.dispatchCooldownSeconds > 0 &&
          Date.now() - existingLinkedTask.lastDispatchedAt < profile.dispatchCooldownSeconds * 1000
        ) {
          const failed = this.store.updateApprovalDecision(existing.id, {
            status: 'failed',
            payload: mergedPayload,
            decisionNote: input.decisionNote ?? null,
            result: {
              error: `派发频率受限，请等待 ${profile.dispatchCooldownSeconds}s 冷却时间`,
            },
          })!;
          this.notifyUpdated(profile, 'approvals');
          return { approval: failed };
        }
      }

      try {
        const ws = this.workspaceManager.getOrCreate(workspaceCwd);
        let targetSessionId = existingSessionId;
        if (!targetSessionId) {
          const createdSession = await ws.createSession(targetAgentId);
          targetSessionId = createdSession.id;
          this.broadcastToWorkspace(ws.workspaceKey, targetAgentId, {
            type: 'daemon/sessionsUpdated',
            payload: { sessions: ws.getRuntime(targetAgentId).store.getSessions() },
          });
        }

        const targetSessionConfig =
          ws.getSessionConfig(targetAgentId, targetSessionId) ??
          ws.getInitialSessionConfig(targetAgentId) ??
          this.ensureWorkspaceRuntime(profile).getInitialSessionConfig(targetAgentId);
        const resolvedModel = resolveDispatchModel(mergedPayload, targetSessionConfig);

        if (resolvedModel.modelId) {
          try {
            await ws.setConfigOption(
              targetAgentId,
              targetSessionId,
              targetSessionConfig?.modelConfigId ?? 'model',
              resolvedModel.modelId
            );
          } catch (cfgErr) {
            this.log(
              `[personal-agent] failed to set dispatch model ${resolvedModel.modelId}: ${
                cfgErr instanceof Error ? cfgErr.message : String(cfgErr)
              }`
            );
          }
        }
        if (resolvedModel.effortId) {
          try {
            await ws.setConfigOption(
              targetAgentId,
              targetSessionId,
              targetSessionConfig?.effortConfigId ?? 'reasoning_effort',
              resolvedModel.effortId
            );
          } catch {
            // Effort option may not be supported by every model/backend
          }
        }

        const now = Date.now();
        const linkedTask = existingLinkedTask
          ? this.store.updateTask(existingLinkedTask.id, {
              status: 'in_progress',
              modelId: resolvedModel.modelLabel ?? existingLinkedTask.modelId,
              effortId: resolvedModel.effortId ?? existingLinkedTask.effortId,
              autoTurnsUsed: existingLinkedTask.autoTurnsUsed + 1,
              lastDispatchedAt: now,
            })!
          : this.store.createTask({
              personalAgentId: profile.id,
              title: existing.title,
              description: existing.summary || promptText,
              status: 'in_progress',
              priority: 'high',
              workspaceCwd,
              sessionId: targetSessionId,
              backendAgentId: targetAgentId,
              modelId: resolvedModel.modelLabel,
              effortId: resolvedModel.effortId,
              source: 'approval',
              handoffState: 'agent',
              autoTurnsUsed: 1,
              lastDispatchedAt: now,
            });

        const modelSuffix = resolvedModel.modelLabel ? `（模型：${resolvedModel.modelLabel}）` : '';
        this.store.recordEvent({
          personalAgentId: profile.id,
          taskId: linkedTask.id,
          workspaceCwd,
          sessionId: targetSessionId,
          backendAgentId: targetAgentId,
          kind: 'dispatched',
          summary: `[${linkedTask.title}] 已派发到 ${path.basename(workspaceCwd) || workspaceCwd}${modelSuffix}`,
        });

        const executed = this.store.updateApprovalDecision(existing.id, {
          status: 'executed',
          payload: {
            ...mergedPayload,
            ...(resolvedModel.modelId ? { modelId: resolvedModel.modelId } : {}),
            ...(resolvedModel.modelLabel ? { modelLabel: resolvedModel.modelLabel } : {}),
          },
          decisionNote: input.decisionNote ?? null,
          result: {
            workspaceCwd,
            backendAgentId: targetAgentId,
            sessionId: targetSessionId,
            taskId: linkedTask.id,
            ...(resolvedModel.modelLabel ? { modelLabel: resolvedModel.modelLabel } : {}),
          },
        })!;

        this.notifyUpdated(profile, 'approvals');
        this.notifyUpdated(profile, 'tasks');

        // Dispatch prompt asynchronously so approval returns immediately without blocking the UI
        this.broadcastToWorkspace(ws.workspaceKey, targetAgentId, {
          type: 'daemon/userTurnAppended',
          payload: {
            sessionId: targetSessionId,
            prompt: promptText,
            timestamp: Date.now(),
          },
        });
        void ws
          .sendPrompt(targetAgentId, targetSessionId, promptText, promptText)
          .catch((sendErr) => {
            this.handleWorkspaceTurnError(
              ws.workspaceKey,
              targetAgentId,
              targetSessionId,
              sendErr instanceof Error ? sendErr.message : String(sendErr)
            );
          });

        return {
          approval: executed,
          createdTask: linkedTask,
          dispatchedSessionId: targetSessionId,
        };
      } catch (err) {
        const errorMessage = err instanceof Error ? err.message : String(err);
        const failed = this.store.updateApprovalDecision(existing.id, {
          status: 'failed',
          payload: mergedPayload,
          decisionNote: input.decisionNote ?? null,
          result: { error: errorMessage },
        })!;
        this.notifyUpdated(profile, 'approvals');
        return { approval: failed };
      }
    }

    if (existing.kind === 'reply_draft') {
      const target =
        typeof mergedPayload.target === 'string' ? mergedPayload.target.trim() : '';
      if (EXECUTABLE_REPLY_TARGETS.has(target)) {
        const issueKey =
          typeof mergedPayload.issueKey === 'string' ? mergedPayload.issueKey.trim() : '';
        const pageId =
          typeof mergedPayload.pageId === 'string' ? mergedPayload.pageId.trim() : '';
        const url = typeof mergedPayload.url === 'string' ? mergedPayload.url.trim() : '';
        const transitionName =
          typeof mergedPayload.transitionName === 'string'
            ? mergedPayload.transitionName.trim()
            : '';
        const draftText =
          typeof mergedPayload.draftText === 'string' ? mergedPayload.draftText.trim() : '';

        if ((target === 'jira_comment' || target === 'jira_transition') && !issueKey) {
          const failed = this.store.updateApprovalDecision(existing.id, {
            status: 'failed',
            payload: mergedPayload,
            decisionNote: input.decisionNote ?? null,
            result: { error: `issueKey is required for ${target}` },
          })!;
          this.notifyUpdated(profile, 'approvals');
          return { approval: failed };
        }
        if ((target === 'confluence_update' || target === 'confluence_comment') && !pageId) {
          const failed = this.store.updateApprovalDecision(existing.id, {
            status: 'failed',
            payload: mergedPayload,
            decisionNote: input.decisionNote ?? null,
            result: { error: `pageId is required for ${target}` },
          })!;
          this.notifyUpdated(profile, 'approvals');
          return { approval: failed };
        }
        if (!draftText && !(target === 'jira_transition' && transitionName)) {
          const failed = this.store.updateApprovalDecision(existing.id, {
            status: 'failed',
            payload: mergedPayload,
            decisionNote: input.decisionNote ?? null,
            result: { error: `draftText is required for ${target}` },
          })!;
          this.notifyUpdated(profile, 'approvals');
          return { approval: failed };
        }

        const refLabel = issueKey || pageId || target;
        const executionPrompt = buildApprovedReplyDraftExecutionPrompt({
          target,
          issueKey: issueKey || undefined,
          pageId: pageId || undefined,
          url: url || undefined,
          transitionName: transitionName || undefined,
          draftText,
          title: existing.title,
        });
        const displayPrompt = `已批准执行 ${target}（${refLabel}）：${existing.title}`;

        // Persist the user's decision before asynchronous dispatch so the same approval
        // cannot be approved twice. Dispatch is not evidence of an external write.
        const result = {
          target,
          ...(issueKey ? { issueKey } : {}),
          ...(pageId ? { pageId } : {}),
          ...(url ? { url } : {}),
        };
        const approved = this.store.updateApprovalDecision(existing.id, {
          status: 'approved',
          payload: mergedPayload,
          decisionNote: input.decisionNote ?? null,
          result,
        })!;

        this.notifyUpdated(profile, 'approvals');
        void this.sendMessage({
          personalAgentId: profile.id,
          prompt: executionPrompt,
          displayPrompt,
        }).then(
          ({ sessionId }) => {
            this.store.updateApprovalDecision(existing.id, {
              status: 'dispatched',
              result: { ...result, sessionId, dispatchedVia: 'personal_agent_session' },
            });
            this.store.recordEvent({
              personalAgentId: profile.id,
              workspaceCwd: profile.workspaceCwd,
              sessionId,
              backendAgentId: profile.backendAgentId,
              kind: 'dispatched',
              summary: `[${existing.title}] 已派发 ${target}（${refLabel}），外部结果未确认`,
            });
            this.notifyUpdated(profile, 'approvals');
          },
          (sendErr: unknown) => {
            const errorMessage = sendErr instanceof Error ? sendErr.message : String(sendErr);
            this.log(
              `[personal-agent] failed to dispatch approved reply_draft ${existing.id}: ${errorMessage}`
            );
            this.store.updateApprovalDecision(existing.id, {
              status: 'failed',
              result: { ...result, error: errorMessage },
            });
            this.store.recordEvent({
              personalAgentId: profile.id,
              workspaceCwd: profile.workspaceCwd,
              sessionId: profile.sessionId,
              backendAgentId: profile.backendAgentId,
              kind: 'milestone_error',
              summary: `[${existing.title}] 派发 ${target} 失败：${errorMessage}`,
            });
            this.notifyUpdated(profile, 'approvals');
            this.notifyUpdated(profile, 'tasks');
          }
        );

        return { approval: approved };
      }
    }

    const approved = this.store.updateApprovalDecision(existing.id, {
      status: 'approved',
      payload: mergedPayload,
      decisionNote: input.decisionNote ?? null,
    })!;
    this.notifyUpdated(profile, 'approvals');
    return { approval: approved };
  }

  public createMemory(input: {
    personalAgentId?: string;
    category?: PersonalMemoryCategory;
    content: string;
    pinned?: boolean;
  }): PersonalMemoryItem {
    const profile = this.getProfile(input.personalAgentId);
    const memory = this.store.createMemory({
      ...input,
      personalAgentId: profile.id,
    });
    this.notifyUpdated(profile, 'memories');
    return memory;
  }

  public deleteMemory(id: string): boolean {
    const removed = this.store.deleteMemory(id);
    if (removed) {
      this.notifyUpdated(this.getProfile(DEFAULT_PERSONAL_AGENT_ID), 'memories');
    }
    return removed;
  }

  private notifyUpdated(
    profile: PersonalAgentProfile,
    reason: 'profile' | 'tasks' | 'approvals' | 'memories' | 'session'
  ): void {
    this.broadcastToAll(profile.backendAgentId, {
      type: 'daemon/personalAgentUpdated',
      payload: {
        personalAgentId: profile.id,
        reason,
      },
    });
  }
}
