import * as stylex from '@stylexjs/stylex';
import { createEffect, createMemo, createSignal, For, onSettled, Show } from 'solid-js';
import type {
  DaemonBroadcastEvent,
  PersonalAgentMilestoneEvent,
  PersonalAgentProfile,
  PersonalAgentStatePayload,
  PersonalApprovalItem,
  PersonalApprovalKind,
  PersonalConversationSummary,
  PersonalMemoryCategory,
  PersonalMemoryItem,
  PersonalTaskHandoffState,
  PersonalTaskItem,
  PersonalTaskPriority,
  PersonalTaskStatus,
} from '@vscode-chat/shared/daemonProtocol';
import {
  formatPersonalAgentTurnText,
  botReceiptTurns,
  isAgentId,
  type AgentId,
  type PersistedSession,
  type PersistedTurn,
  type SessionConfigState as SharedSessionConfigState,
} from '@vscode-chat/shared/protocol';
import { rpcCall } from '../api';
import { PersonalBotHome } from './PersonalBotHome';
import {
  ActiveStepsBar,
  ChatHostProvider,
  ChatTimeline,
  Composer,
  MarkdownRenderer,
  type ChatTurn,
} from '../chat';

interface SendOptions {
  images?: Array<{ mimeType: string; dataUrl: string }>;
}

interface PendingQuoteState {
  seq: number;
  text: string;
  prompt?: string;
}

interface PendingDraftState {
  seq: number;
  text: string;
  mode?: 'insert' | 'replace';
}
import type { KnownWorkspaceItem } from '../types';
import { wsClient } from '../wsClient';

export interface PersonalAgentViewProps {
  workspaces: KnownWorkspaceItem[];
  onOpenProjectSession: (workspaceCwd: string, agentId: AgentId, sessionId: string) => void;
  onNotify: (text: string, isError?: boolean) => void;
}

type SideTab = 'bot' | 'approvals' | 'tasks' | 'memories';

const STATUS_LABELS: Record<PersonalTaskStatus, string> = {
  todo: '待办',
  in_progress: '进行中',
  waiting_approval: '待审批',
  blocked: '卡住',
  done: '已完成',
  cancelled: '已取消',
};

const PRIORITY_LABELS: Record<PersonalTaskPriority, string> = {
  high: '高',
  medium: '中',
  low: '低',
};

const APPROVAL_KIND_LABELS: Record<PersonalApprovalKind, string> = {
  project_session_dispatch: '派发项目会话',
  create_task: '新建任务',
  reply_draft: '回复草稿',
  custom: '自定义动作',
};

const APPROVAL_STATUS_LABELS: Record<PersonalApprovalItem['status'], string> = {
  pending: '待确认',
  approved: '已批准',
  rejected: '已拒绝',
  dispatched: '已派发',
  executed: '已执行',
  failed: '执行失败',
};

const MEMORY_CATEGORY_LABELS: Record<PersonalMemoryCategory, string> = {
  preference: '偏好',
  fact: '事实',
  rule: '规则',
  summary: '摘要',
};

const HANDOFF_LABELS: Record<PersonalTaskHandoffState, string> = {
  agent: 'Agent 托管',
  user: '人工已接管',
  paused: '已暂停',
};

const JIRA_TRIAGE_PROMPT =
  '请使用 atlassian-mcp skill 查询指派给我以及近期有新评论或更新的 Jira Ticket，同时查看相关需要我跟进的 Confluence 页面。过滤掉噪音，只总结需要我行动的条目；如需回复或更新，请按 skill 规范草拟并用 reply_draft 放入 Approval Inbox 等待我确认（不要直接执行写操作）。';

const STARTER_PROMPTS = [
  JIRA_TRIAGE_PROMPT,
  '帮我梳理一下今天需要推进的事项，并整理成清晰的待办。',
  '看一下我当前的项目列表，帮我规划一个新功能并提议到审批收件箱。',
];

const styles = stylex.create({
  layout: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr) 380px',
    height: 'calc(var(--vv-height, 100dvh) - var(--mobile-topbar-offset, 49px))',
    overflow: 'hidden',
    backgroundColor: 'var(--bg)',
    '@media (max-width: 960px)': {
      gridTemplateColumns: 'minmax(0, 1fr)',
      height:
        'calc(var(--vv-height, 100dvh) - var(--mobile-topbar-offset, 49px) - var(--mobile-nav-offset, 0px))',
    },
  },
  chatCol: {
    display: 'flex',
    flexDirection: 'column',
    minWidth: 0,
    minHeight: 0,
    borderRightWidth: 1,
    borderRightStyle: 'solid',
    borderRightColor: 'var(--line)',
    '@media (max-width: 960px)': {
      borderRightWidth: 0,
    },
  },
  hiddenMobile: {
    '@media (max-width: 960px)': {
      display: 'none',
    },
  },
  chatHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingBlock: 10,
    paddingInline: 16,
    borderBottomWidth: 1,
    borderBottomStyle: 'solid',
    borderBottomColor: 'var(--line)',
    backgroundColor: 'var(--surface)',
    flexShrink: 0,
  },
  headerLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    minWidth: 0,
  },
  agentTitle: {
    fontSize: 14,
    fontWeight: 600,
    color: 'var(--text)',
    margin: 0,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  badge: {
    display: 'inline-flex',
    alignItems: 'center',
    height: 20,
    paddingInline: 7,
    borderRadius: 999,
    fontSize: 11,
    fontWeight: 500,
    backgroundColor: 'var(--surface-sunken)',
    color: 'var(--muted)',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    whiteSpace: 'nowrap',
  },
  badgeAccent: {
    backgroundColor: 'color-mix(in srgb, var(--accent) 14%, transparent)',
    borderColor: 'color-mix(in srgb, var(--accent) 35%, var(--line))',
    color: 'var(--accent)',
  },
  badgeWarn: {
    backgroundColor: 'color-mix(in srgb, var(--warn) 14%, transparent)',
    borderColor: 'color-mix(in srgb, var(--warn) 35%, var(--line))',
    color: 'var(--warn)',
  },
  badgeDanger: {
    backgroundColor: 'color-mix(in srgb, var(--danger) 14%, transparent)',
    borderColor: 'color-mix(in srgb, var(--danger) 35%, var(--line))',
    color: 'var(--danger)',
  },
  headerActions: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  smallBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    height: 28,
    paddingInline: 10,
    borderRadius: 6,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    backgroundColor: 'var(--surface)',
    color: 'var(--text)',
    fontSize: 12,
    fontWeight: 500,
    cursor: 'pointer',
    ':hover': {
      backgroundColor: 'var(--hover)',
    },
  },
  primaryBtn: {
    backgroundColor: 'var(--accent)',
    borderColor: 'var(--accent)',
    color: '#fff',
    ':hover': {
      opacity: 0.92,
      backgroundColor: 'var(--accent)',
    },
  },
  dangerBtn: {
    borderColor: 'color-mix(in srgb, var(--danger) 40%, var(--line))',
    color: 'var(--danger)',
    ':hover': {
      backgroundColor: 'color-mix(in srgb, var(--danger) 10%, transparent)',
    },
  },
  mobileSwitchBtn: {
    display: 'none',
    '@media (max-width: 960px)': {
      display: 'inline-flex',
    },
  },
  profilePanel: {
    paddingBlock: 12,
    paddingInline: 16,
    borderBottomWidth: 1,
    borderBottomStyle: 'solid',
    borderBottomColor: 'var(--line)',
    backgroundColor: 'var(--surface-sunken)',
    display: 'flex',
    flexDirection: 'column',
    gap: 10,
    flexShrink: 0,
  },
  formRow: {
    display: 'flex',
    gap: 8,
    alignItems: 'center',
    flexWrap: 'wrap',
  },
  fieldLabel: {
    fontSize: 11,
    fontWeight: 600,
    color: 'var(--muted)',
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
    flex: 1,
    minWidth: 160,
  },
  input: {
    height: 30,
    paddingInline: 8,
    borderRadius: 6,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line-strong)',
    backgroundColor: 'var(--surface)',
    color: 'var(--text)',
    fontSize: 12,
    fontFamily: 'inherit',
  },
  textarea: {
    minHeight: 68,
    padding: 8,
    borderRadius: 6,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line-strong)',
    backgroundColor: 'var(--surface)',
    color: 'var(--text)',
    fontSize: 12,
    fontFamily: 'inherit',
    resize: 'vertical',
  },
  timelineWrap: {
    flex: 1,
    minHeight: 0,
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
  },
  emptyState: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    textAlign: 'center',
    gap: 12,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: 600,
    color: 'var(--text)',
    margin: 0,
  },
  emptyDesc: {
    fontSize: 13,
    color: 'var(--muted)',
    maxWidth: 440,
    lineHeight: 1.5,
    margin: 0,
  },
  starterList: {
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
    width: '100%',
    maxWidth: 460,
    marginTop: 6,
  },
  starterBtn: {
    textAlign: 'left',
    paddingBlock: 10,
    paddingInline: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    backgroundColor: 'var(--surface)',
    color: 'var(--text)',
    fontSize: 12,
    lineHeight: 1.45,
    cursor: 'pointer',
    ':hover': {
      borderColor: 'var(--accent)',
      backgroundColor: 'var(--hover)',
    },
  },
  sideCol: {
    display: 'flex',
    flexDirection: 'column',
    minWidth: 0,
    minHeight: 0,
    backgroundColor: 'var(--surface)',
  },
  sideTabs: {
    display: 'grid',
    gridTemplateColumns: 'repeat(3, 1fr)',
    gap: 4,
    padding: 8,
    borderBottomWidth: 1,
    borderBottomStyle: 'solid',
    borderBottomColor: 'var(--line)',
    flexShrink: 0,
  },
  sideTabBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 30,
    borderRadius: 6,
    borderWidth: 0,
    backgroundColor: 'transparent',
    color: 'var(--muted)',
    fontSize: 12,
    fontWeight: 500,
    cursor: 'pointer',
    ':hover': {
      backgroundColor: 'var(--hover)',
      color: 'var(--text)',
    },
  },
  sideTabBtnActive: {
    backgroundColor: 'var(--active)',
    color: 'var(--text)',
    fontWeight: 600,
  },
  tabCount: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 18,
    height: 18,
    paddingInline: 5,
    borderRadius: 999,
    fontSize: 11,
    backgroundColor: 'var(--surface-sunken)',
    color: 'var(--muted)',
  },
  tabCountWarn: {
    backgroundColor: 'color-mix(in srgb, var(--warn) 18%, transparent)',
    color: 'var(--warn)',
    fontWeight: 600,
  },
  sideBody: {
    flex: 1,
    minHeight: 0,
    overflowY: 'auto',
    padding: 12,
    display: 'flex',
    flexDirection: 'column',
    gap: 10,
  },
  quickAddBox: {
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    backgroundColor: 'var(--surface-sunken)',
  },
  card: {
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
    padding: 11,
    borderRadius: 8,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    backgroundColor: 'var(--bg)',
  },
  cardPending: {
    borderColor: 'color-mix(in srgb, var(--warn) 45%, var(--line))',
  },
  cardHeader: {
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardTitle: {
    fontSize: 13,
    fontWeight: 600,
    color: 'var(--text)',
    lineHeight: 1.35,
    wordBreak: 'break-word',
  },
  cardMeta: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
    fontSize: 11,
    color: 'var(--muted)',
  },
  cardSummary: {
    fontSize: 12,
    color: 'var(--muted)',
    lineHeight: 1.45,
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
  },
  payloadPre: {
    margin: 0,
    padding: 8,
    borderRadius: 6,
    backgroundColor: 'var(--surface-sunken)',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    fontSize: 11,
    fontFamily: 'var(--font-mono)',
    color: 'var(--text)',
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
    maxHeight: 140,
    overflowY: 'auto',
  },
  payloadBox: {
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
    padding: 9,
    borderRadius: 6,
    backgroundColor: 'var(--surface-sunken)',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    fontSize: 12,
    color: 'var(--text)',
  },
  payloadRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
    fontSize: 11,
    color: 'var(--muted)',
  },
  payloadPrompt: {
    fontSize: 12,
    lineHeight: 1.5,
    color: 'var(--text)',
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
    maxHeight: 160,
    overflowY: 'auto',
  },
  cardActions: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  sectionHeading: {
    fontSize: 11,
    fontWeight: 600,
    color: 'var(--muted)',
    textTransform: 'uppercase',
    letterSpacing: '0.04em',
    marginTop: 6,
  },
  emptySide: {
    paddingBlock: 24,
    paddingInline: 12,
    textAlign: 'center',
    fontSize: 12,
    color: 'var(--muted)',
    lineHeight: 1.5,
  },
  select: {
    height: 26,
    paddingInline: 6,
    borderRadius: 6,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line-strong)',
    backgroundColor: 'var(--surface)',
    color: 'var(--text)',
    fontSize: 11,
  },
  linkBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 4,
    height: 24,
    paddingInline: 8,
    borderRadius: 5,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--accent) 40%, var(--line))',
    backgroundColor: 'color-mix(in srgb, var(--accent) 10%, transparent)',
    color: 'var(--accent)',
    fontSize: 11,
    fontWeight: 500,
    cursor: 'pointer',
  },
  milestoneBox: {
    paddingBlock: 6,
    paddingInline: 8,
    borderRadius: 6,
    backgroundColor: 'var(--surface-sunken)',
    borderLeftWidth: 2,
    borderLeftStyle: 'solid',
    borderLeftColor: 'var(--accent)',
    fontSize: 11,
    color: 'var(--text)',
    lineHeight: 1.45,
    wordBreak: 'break-word',
  },
  conflictBox: {
    paddingBlock: 6,
    paddingInline: 8,
    borderRadius: 6,
    backgroundColor: 'color-mix(in srgb, var(--warn) 12%, transparent)',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--warn) 40%, var(--line))',
    fontSize: 11,
    color: 'var(--warn)',
    lineHeight: 1.45,
  },
  checkboxRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    fontSize: 12,
    color: 'var(--text)',
    cursor: 'pointer',
  },
  workspaceCheckList: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: 8,
  },
  drawerBackdrop: {
    position: 'fixed',
    inset: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.35)',
    zIndex: 60,
    display: 'flex',
    justifyContent: 'flex-end',
  },
  drawerPanel: {
    width: 'min(640px, 95vw)',
    height: '100%',
    backgroundColor: 'var(--bg)',
    borderLeftWidth: 1,
    borderLeftStyle: 'solid',
    borderLeftColor: 'var(--line)',
    display: 'flex',
    flexDirection: 'column',
    boxShadow: '-8px 0 32px rgba(0, 0, 0, 0.2)',
  },
  drawerHeader: {
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
    padding: 16,
    borderBottomWidth: 1,
    borderBottomStyle: 'solid',
    borderBottomColor: 'var(--line)',
    backgroundColor: 'var(--surface)',
  },
  drawerBody: {
    flex: 1,
    minHeight: 0,
    overflowY: 'auto',
    padding: 16,
    display: 'flex',
    flexDirection: 'column',
    gap: 14,
  },
  receiptSection: {
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
    padding: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    backgroundColor: 'var(--surface)',
  },
  receiptTurnCard: {
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
    padding: 10,
    borderRadius: 6,
    backgroundColor: 'var(--bg)',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    fontSize: 12,
  },
  clickableTitle: {
    cursor: 'pointer',
    ':hover': {
      color: 'var(--accent)',
    },
  },
});

function mapPersistedTurns(
  session: PersistedSession | null,
  events: PersonalAgentMilestoneEvent[] = []
): ChatTurn[] {
  const baseTurns: ChatTurn[] = session
    ? session.turns.map((turn: PersistedTurn, idx: number) => ({
        id: turn.id || `${session.id}-${idx}-${turn.createdAt}`,
        role: turn.role,
        text:
          turn.role === 'assistant'
            ? formatPersonalAgentTurnText(turn.text, turn.isStreaming)
            : turn.text,
        thought: turn.thought,
        toolCalls: turn.toolCalls,
        images: turn.images?.map((img, imgIdx) => ({
          id: `${turn.id || idx}-img-${imgIdx}`,
          token: img.token,
          mimeType: img.mimeType,
          dataUrl: img.dataUrl,
        })),
        skillRefs: turn.skillRefs,
        historyRefs: turn.historyRefs,
        agentMessageFrom: turn.agentMessageFrom,
        isStreaming: turn.isStreaming,
        stopReason: turn.stopReason,
        error: turn.error,
        cacheDrop: turn.cacheDrop,
        createdAt: turn.createdAt,
        completedAt: turn.completedAt,
      }))
    : [];

  const receiptTurns: ChatTurn[] = events
    .filter(
      (ev) =>
        ev.kind === 'dispatched' ||
        ev.kind === 'milestone_completed' ||
        ev.kind === 'milestone_error'
    )
    .map((ev) => {
      const text =
        ev.kind === 'dispatched'
          ? `> **已派发项目任务**：${ev.summary}`
          : ev.kind === 'milestone_completed'
            ? `**项目任务执行完成**\n\n${ev.summary}\n\n> 可在右侧「事项」中点击任务查看完整执行回执或跳转会话。`
            : `**项目任务执行出错**\n\n${ev.summary}`;
      return {
        id: `pa-event-${ev.id}`,
        role: 'assistant' as const,
        text,
        createdAt: ev.createdAt,
        completedAt: ev.createdAt,
      };
    });

  return [...baseTurns, ...receiptTurns].sort((a, b) => a.createdAt - b.createdAt);
}

function getWorkspaceLabel(cwd: string | null | undefined): string {
  if (!cwd) return '';
  const normalized = cwd.replace(/\\/g, '/').replace(/\/+$/, '');
  const parts = normalized.split('/');
  return parts[parts.length - 1] || cwd;
}

export function PersonalAgentView(props: PersonalAgentViewProps) {
  const [state, setState] = createSignal<PersonalAgentStatePayload | null>(null);
  const [loading, setLoading] = createSignal(true);
  const [wsConnected, setWsConnected] = createSignal(false);
  const [sideTab, setSideTab] = createSignal<SideTab>('bot');
  const [mobileView, setMobileView] = createSignal<'chat' | 'panel'>('chat');
  const [profileOpen, setProfileOpen] = createSignal(false);

  // Profile editor signals
  const [editName, setEditName] = createSignal('');
  const [editPersona, setEditPersona] = createSignal('');
  const [editBackend, setEditBackend] = createSignal<AgentId>('agy');
  const [editAutoApproveAll, setEditAutoApproveAll] = createSignal(false);
  const [editAutoApproveWorkspaces, setEditAutoApproveWorkspaces] = createSignal<string[]>([]);
  const [editMaxAutoTurns, setEditMaxAutoTurns] = createSignal(5);
  const [editCooldownSec, setEditCooldownSec] = createSignal(15);

  // Composer helpers
  const [pendingQuote, setPendingQuote] = createSignal<PendingQuoteState | null>(null);
  const [pendingDraft, setPendingDraft] = createSignal<PendingDraftState | null>(null);
  let quoteSeq = 0;
  let draftSeq = 0;

  // Quick-add Task signals
  const [newTaskTitle, setNewTaskTitle] = createSignal('');
  const [newTaskPriority, setNewTaskPriority] = createSignal<PersonalTaskPriority>('medium');
  const [newTaskWorkspace, setNewTaskWorkspace] = createSignal('');

  // Quick-add Memory signals
  const [newMemoryContent, setNewMemoryContent] = createSignal('');
  const [newMemoryCategory, setNewMemoryCategory] = createSignal<PersonalMemoryCategory>('preference');

  // Approval notes, editable reply drafts, model overrides & live conflict warnings per item id
  const [decisionNotes, setDecisionNotes] = createSignal<Record<string, string>>({});
  const [replyDraftEdits, setReplyDraftEdits] = createSignal<Record<string, string>>({});
  const [approvalModelOverrides, setApprovalModelOverrides] = createSignal<Record<string, string>>(
    {}
  );
  const [conflictWarnings, setConflictWarnings] = createSignal<Record<string, string>>({});
  const [busyApprovalId, setBusyApprovalId] = createSignal<string | null>(null);

  // Task Execution Receipt Drawer
  const [receiptOpenId, setReceiptOpenId] = createSignal<string | null>(null);
  const [receiptLoading, setReceiptLoading] = createSignal(false);
  const [receiptData, setReceiptData] = createSignal<{
    task: PersonalTaskItem;
    events: PersonalAgentMilestoneEvent[];
    session: PersistedSession | null;
  } | null>(null);

  const profile = createMemo<PersonalAgentProfile | null>(() => state()?.profile ?? null);
  const availableModels = createMemo(() => state()?.sessionConfig?.availableModels ?? []);
  const events = createMemo<PersonalAgentMilestoneEvent[]>(() => state()?.events ?? []);
  const turns = createMemo<ChatTurn[]>(() => {
    const current = state();
    const receipts = botReceiptTurns(current?.bot);
    const session =
      current?.session ??
      (receipts.length
        ? { id: current!.bot!.conversation.id, title: 'Bot', createdAt: 0, updatedAt: 0, turns: [] }
        : null);
    return mapPersistedTurns(
      session
        ? {
            ...session,
            turns: [...session.turns, ...receipts].sort((a, b) => a.createdAt - b.createdAt),
          }
        : null,
      events()
    );
  });
  const streaming = createMemo<boolean>(() => Boolean(state()?.isStreaming));

  const pendingApprovals = createMemo(() =>
    (state()?.approvals ?? []).filter((a) => a.status === 'pending')
  );
  const decidedApprovals = createMemo(() =>
    (state()?.approvals ?? []).filter((a) => a.status !== 'pending')
  );
  const activeTasks = createMemo(() =>
    (state()?.tasks ?? []).filter((t) => t.status !== 'done' && t.status !== 'cancelled')
  );
  const closedTasks = createMemo(() =>
    (state()?.tasks ?? []).filter((t) => t.status === 'done' || t.status === 'cancelled')
  );
  const memories = createMemo(() => state()?.memories ?? []);
  const summaries = createMemo<PersonalConversationSummary[]>(() => state()?.summaries ?? []);

  const syncProfileForm = (p: PersonalAgentProfile) => {
    setEditName(p.name);
    setEditPersona(p.persona);
    setEditBackend(p.backendAgentId);
    setEditAutoApproveAll(p.autoApproveProjectDispatch);
    setEditAutoApproveWorkspaces(p.autoApproveWorkspaces ?? []);
    setEditMaxAutoTurns(p.maxAutoTurnsPerTask ?? 5);
    setEditCooldownSec(p.dispatchCooldownSeconds ?? 15);
  };

  const refreshState = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const next = await rpcCall('personalAgent/get', {});
      setState(next);
      syncProfileForm(next.profile);
      wsClient.subscribe(
        next.profile.workspaceCwd,
        next.profile.backendAgentId,
        next.profile.sessionId
      );
    } catch (err) {
      props.onNotify(
        `加载 Personal Agent 失败: ${err instanceof Error ? err.message : String(err)}`,
        true
      );
    } finally {
      setLoading(false);
    }
  };

  const applyLiveEvent = (event: DaemonBroadcastEvent) => {
    const current = state();
    if (!current) return;
    const sessionId = current.profile.sessionId;

    if (event.type === 'daemon/personalAgentUpdated') {
      void refreshState(true);
      return;
    }

    if (event.type === 'acp/sessionConfig') {
      if (!sessionId || !event.payload.sessionId || event.payload.sessionId === sessionId) {
        setState((prev) => (prev ? { ...prev, sessionConfig: event.payload.config } : prev));
      }
      return;
    }

    if (event.type === 'acp/connectionState') {
      setState((prev) =>
        prev
          ? {
              ...prev,
              connectionState: event.payload.state,
              connectionError: event.payload.error,
            }
          : prev
      );
      return;
    }

    if (!sessionId) return;

    if (event.type === 'daemon/userTurnAppended' && event.payload.sessionId === sessionId) {
      setState((prev) => {
        if (!prev) return prev;
        const baseSession: PersistedSession = prev.session ?? {
          id: sessionId,
          title: prev.profile.name,
          createdAt: event.payload.timestamp,
          updatedAt: event.payload.timestamp,
          turns: [],
        };
        const last = baseSession.turns[baseSession.turns.length - 1];
        if (
          last &&
          last.role === 'user' &&
          last.text === event.payload.prompt &&
          Math.abs(last.createdAt - event.payload.timestamp) < 2000
        ) {
          return prev;
        }
        return {
          ...prev,
          isStreaming: true,
          session: {
            ...baseSession,
            updatedAt: event.payload.timestamp,
            turns: [
              ...baseSession.turns,
              {
                id: `${sessionId}-user-${event.payload.timestamp}`,
                role: 'user',
                text: event.payload.prompt,
                images: event.payload.images,
                createdAt: event.payload.timestamp,
              },
            ],
          },
        };
      });
      return;
    }

    if (
      (event.type === 'acp/agentMessageChunk' || event.type === 'acp/agentThoughtChunk') &&
      event.payload.sessionId === sessionId
    ) {
      const isThought = event.type === 'acp/agentThoughtChunk';
      setState((prev) => {
        if (!prev || !prev.session) return prev;
        const nextTurns = [...prev.session.turns];
        const last = nextTurns[nextTurns.length - 1];
        if (last && last.role === 'assistant' && last.isStreaming) {
          nextTurns[nextTurns.length - 1] = {
            ...last,
            text: isThought ? last.text : `${last.text}${event.payload.text}`,
            thought: isThought ? `${last.thought ?? ''}${event.payload.text}` : last.thought,
          };
        } else {
          nextTurns.push({
            id: `${sessionId}-asst-${Date.now()}`,
            role: 'assistant',
            text: isThought ? '' : event.payload.text,
            thought: isThought ? event.payload.text : undefined,
            isStreaming: true,
            createdAt: Date.now(),
          });
        }
        return {
          ...prev,
          isStreaming: true,
          session: { ...prev.session, turns: nextTurns, updatedAt: Date.now() },
        };
      });
      return;
    }

    if (event.type === 'acp/toolCall' && event.payload.sessionId === sessionId) {
      setState((prev) => {
        if (!prev || !prev.session) return prev;
        const nextTurns = [...prev.session.turns];
        let last = nextTurns[nextTurns.length - 1];
        if (!last || last.role !== 'assistant' || !last.isStreaming) {
          last = {
            id: `${sessionId}-asst-${Date.now()}`,
            role: 'assistant',
            text: '',
            toolCalls: [],
            isStreaming: true,
            createdAt: Date.now(),
          };
          nextTurns.push(last);
        }
        const existingCalls = [...(last.toolCalls ?? [])];
        const idx = existingCalls.findIndex((c) => c.toolCallId === event.payload.toolCallId);
        if (idx >= 0) {
          existingCalls[idx] = { ...existingCalls[idx], ...event.payload };
        } else {
          existingCalls.push(event.payload);
        }
        nextTurns[nextTurns.length - 1] = { ...last, toolCalls: existingCalls };
        return {
          ...prev,
          isStreaming: true,
          session: { ...prev.session, turns: nextTurns, updatedAt: Date.now() },
        };
      });
      return;
    }

    if (event.type === 'acp/turnFinished' && event.payload.sessionId === sessionId) {
      setState((prev) => {
        if (!prev || !prev.session) return prev;
        const nextTurns = [...prev.session.turns];
        const last = nextTurns[nextTurns.length - 1];
        if (last && last.role === 'assistant') {
          nextTurns[nextTurns.length - 1] = {
            ...last,
            isStreaming: false,
            stopReason: event.payload.stopReason,
            completedAt: Date.now(),
          };
        }
        return {
          ...prev,
          isStreaming: false,
          session: { ...prev.session, turns: nextTurns, updatedAt: Date.now() },
        };
      });
      return;
    }

    if (event.type === 'acp/error' && (!event.payload.sessionId || event.payload.sessionId === sessionId)) {
      setState((prev) => (prev ? { ...prev, isStreaming: false } : prev));
      props.onNotify(event.payload.message, true);
    }
  };

  onSettled(() => {
    void refreshState();

    const offStatus = wsClient.onStatus((connected) => {
      setWsConnected(connected);
    });
    const offReconnect = wsClient.onReconnect(() => {
      void refreshState(true);
    });
    const offEvent = wsClient.onEvent((env) => {
      const p = profile();
      const typedEvent = env.event as unknown as DaemonBroadcastEvent;
      if (typedEvent.type === 'daemon/personalAgentUpdated') {
        applyLiveEvent(typedEvent);
        return;
      }
      if (p && env.workspaceKey === p.workspaceKey && env.agentId === p.backendAgentId) {
        applyLiveEvent(typedEvent);
      }
    });

    return () => {
      offStatus();
      offReconnect();
      offEvent();
      wsClient.unsubscribe();
    };
  });

  createEffect(
    () => profile(),
    (p) => {
      if (p) {
        wsClient.subscribe(p.workspaceCwd, p.backendAgentId, p.sessionId);
      }
    }
  );

  const sendPrompt = async (text: string, options?: SendOptions) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    try {
      const contentBlocks: unknown[] = [];
      if (options?.images && options.images.length > 0) {
        contentBlocks.push({ type: 'text', text: trimmed });
        for (const img of options.images) {
          const commaIdx = img.dataUrl.indexOf(',');
          const base64 = commaIdx >= 0 ? img.dataUrl.slice(commaIdx + 1) : img.dataUrl;
          contentBlocks.push({
            type: 'image',
            mimeType: img.mimeType,
            data: base64,
          });
        }
      }
      const res = await rpcCall('personalAgent/send', {
        prompt: contentBlocks.length > 0 ? contentBlocks : trimmed,
        displayPrompt: trimmed,
      });
      const currentProfile = profile();
      if (currentProfile && currentProfile.sessionId !== res.sessionId) {
        await refreshState(true);
      }
    } catch (err) {
      props.onNotify(
        `发送失败: ${err instanceof Error ? err.message : String(err)}`,
        true
      );
    }
  };

  const cancelTurn = async () => {
    try {
      await rpcCall('personalAgent/cancel', {});
    } catch (err) {
      props.onNotify(
        `取消失败: ${err instanceof Error ? err.message : String(err)}`,
        true
      );
    }
  };

  const handleSetConfigOption = async (configId: string, value: string) => {
    try {
      const res = await rpcCall('personalAgent/configSetOption', { configId, value });
      setState((prev) => (prev ? { ...prev, sessionConfig: res.sessionConfig } : prev));
    } catch (err) {
      props.onNotify(
        `更新模型配置失败: ${err instanceof Error ? err.message : String(err)}`,
        true
      );
    }
  };

  const saveProfile = async (patch?: {
    name?: string;
    persona?: string;
    backendAgentId?: AgentId;
  }) => {
    try {
      const res = await rpcCall('personalAgent/updateProfile', {
        name: patch?.name ?? editName(),
        persona: patch?.persona ?? editPersona(),
        backendAgentId: patch?.backendAgentId ?? editBackend(),
        autoApproveProjectDispatch: editAutoApproveAll(),
        autoApproveWorkspaces: editAutoApproveWorkspaces(),
        maxAutoTurnsPerTask: editMaxAutoTurns(),
        dispatchCooldownSeconds: editCooldownSec(),
      });
      setState((prev) => (prev ? { ...prev, profile: res.profile } : prev));
      setProfileOpen(false);
      props.onNotify('Personal Agent 配置已保存');
      await refreshState(true);
    } catch (err) {
      props.onNotify(
        `保存失败: ${err instanceof Error ? err.message : String(err)}`,
        true
      );
    }
  };

  const handleControlTask = async (
    task: PersonalTaskItem,
    action: 'pause' | 'resume' | 'takeover' | 'stop'
  ) => {
    try {
      await rpcCall('personalAgent/tasks/control', { id: task.id, action });
      const msgMap = {
        pause: '已暂停 Agent 跟进',
        resume: '已交回 Personal Agent 继续跟进',
        takeover: '已切换为人工接管',
        stop: '已终止托管任务',
      };
      props.onNotify(msgMap[action]);
      await refreshState(true);
    } catch (err) {
      props.onNotify(
        `操作失败: ${err instanceof Error ? err.message : String(err)}`,
        true
      );
    }
  };

  const handleCompactSummaries = async () => {
    try {
      const res = await rpcCall('personalAgent/summaries/compact', {});
      if (res.created.length > 0) {
        props.onNotify(`已归档 ${res.created.length} 段历史对话摘要`);
      } else {
        props.onNotify('当前对话较短，暂无需压缩归档');
      }
      await refreshState(true);
    } catch (err) {
      props.onNotify(
        `压缩失败: ${err instanceof Error ? err.message : String(err)}`,
        true
      );
    }
  };

  const handleCreateTask = async (ev: Event) => {
    ev.preventDefault();
    const title = newTaskTitle().trim();
    if (!title) return;
    try {
      await rpcCall('personalAgent/tasks/create', {
        title,
        priority: newTaskPriority(),
        workspaceCwd: newTaskWorkspace() || null,
      });
      setNewTaskTitle('');
      setNewTaskWorkspace('');
      await refreshState(true);
    } catch (err) {
      props.onNotify(
        `创建事项失败: ${err instanceof Error ? err.message : String(err)}`,
        true
      );
    }
  };

  const handleUpdateTaskStatus = async (task: PersonalTaskItem, status: PersonalTaskStatus) => {
    try {
      await rpcCall('personalAgent/tasks/update', { id: task.id, status });
      await refreshState(true);
    } catch (err) {
      props.onNotify(
        `更新状态失败: ${err instanceof Error ? err.message : String(err)}`,
        true
      );
    }
  };

  const handleDeleteTask = async (id: string) => {
    try {
      await rpcCall('personalAgent/tasks/delete', { id });
      await refreshState(true);
    } catch (err) {
      props.onNotify(
        `删除失败: ${err instanceof Error ? err.message : String(err)}`,
        true
      );
    }
  };

  const openTaskReceipt = async (taskId: string) => {
    setReceiptOpenId(taskId);
    setReceiptLoading(true);
    try {
      const data = await rpcCall('personalAgent/tasks/getReceipt', { id: taskId });
      setReceiptData(data);
    } catch (err) {
      props.onNotify(
        `加载执行回执失败: ${err instanceof Error ? err.message : String(err)}`,
        true
      );
    } finally {
      setReceiptLoading(false);
    }
  };

  const getRecommendedModelId = (item: PersonalApprovalItem): string => {
    const override = approvalModelOverrides()[item.id];
    if (override !== undefined) return override;
    const models = availableModels();
    const rawModelId = typeof item.payload.modelId === 'string' ? item.payload.modelId.trim() : '';
    if (rawModelId) {
      const found = models.find(
        (m) => m.value === rawModelId || m.name.toLowerCase() === rawModelId.toLowerCase()
      );
      if (found) return found.value;
    }
    const tier = typeof item.payload.tier === 'string' ? item.payload.tier.toLowerCase() : '';
    if (tier && models.length > 0) {
      const matcher =
        tier === 'fast'
          ? /flash|lite|\blow\b|\bmini\b|haiku|\bfast\b/i
          : tier === 'deep'
            ? /xhigh|\bhigh\b|opus|\bpro\b|\bdeep\b/i
            : /medium|\bmed\b|sonnet|balanced/i;
      const found = models.find((m) => matcher.test(m.name) || matcher.test(m.value));
      if (found) return found.value;
    }
    return '';
  };

  const handleDecideApproval = async (
    item: PersonalApprovalItem,
    decision: 'approve' | 'reject',
    force = false
  ) => {
    setBusyApprovalId(item.id);
    try {
      const note = decisionNotes()[item.id]?.trim() || undefined;
      const chosenModelId =
        item.kind === 'project_session_dispatch' ? getRecommendedModelId(item) : '';
      const editedDraftText =
        item.kind === 'reply_draft' ? replyDraftEdits()[item.id] : undefined;
      const editedPayload =
        decision === 'approve'
          ? chosenModelId
            ? { modelId: chosenModelId }
            : editedDraftText !== undefined
              ? { draftText: editedDraftText }
              : undefined
          : undefined;
      const res = await rpcCall('personalAgent/approvals/decide', {
        id: item.id,
        decision,
        decisionNote: note,
        editedPayload,
        force,
      });
      if (res.conflictWarning) {
        setConflictWarnings((prev) => ({ ...prev, [item.id]: res.conflictWarning! }));
        props.onNotify(`检测到并发冲突：${res.conflictWarning}`, true);
        return;
      }
      setConflictWarnings((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      setReplyDraftEdits((prev) => {
        if (!(item.id in prev)) {
          return prev;
        }
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      if (decision === 'approve') {
        if (res.approval.status === 'failed') {
          props.onNotify(`执行失败: ${String(res.approval.result?.error ?? '未知错误')}`, true);
        } else if (item.kind === 'reply_draft' && typeof res.approval.result?.target === 'string') {
          props.onNotify('已批准，交由 Personal Agent 执行（外部结果未确认）');
        } else if (res.dispatchedSessionId) {
          props.onNotify('已批准并派发项目会话');
        } else if (res.createdTask) {
          props.onNotify('已批准并加入活跃事项');
        } else {
          props.onNotify('已批准');
        }
      } else {
        props.onNotify('已拒绝该审批请求');
      }
      await refreshState(true);
    } catch (err) {
      props.onNotify(
        `审批操作失败: ${err instanceof Error ? err.message : String(err)}`,
        true
      );
    } finally {
      setBusyApprovalId(null);
    }
  };

  const handleCreateMemory = async (ev: Event) => {
    ev.preventDefault();
    const content = newMemoryContent().trim();
    if (!content) return;
    try {
      await rpcCall('personalAgent/memories/create', {
        category: newMemoryCategory(),
        content,
        pinned: true,
      });
      setNewMemoryContent('');
      await refreshState(true);
    } catch (err) {
      props.onNotify(
        `添加记忆失败: ${err instanceof Error ? err.message : String(err)}`,
        true
      );
    }
  };

  const handleDeleteMemory = async (id: string) => {
    try {
      await rpcCall('personalAgent/memories/delete', { id });
      await refreshState(true);
    } catch (err) {
      props.onNotify(
        `删除记忆失败: ${err instanceof Error ? err.message : String(err)}`,
        true
      );
    }
  };

  return (
    <div {...stylex.attrs(styles.layout)}>
      {/* Main Continuous Thread Column */}
      <section
        {...stylex.attrs(styles.chatCol, mobileView() === 'panel' && styles.hiddenMobile)}
        aria-label="Personal Agent conversation"
      >
        <div {...stylex.attrs(styles.chatHeader)}>
          <div {...stylex.attrs(styles.headerLeft)}>
            <h2 {...stylex.attrs(styles.agentTitle)}>{profile()?.name ?? 'Personal Agent'}</h2>
            <span {...stylex.attrs(styles.badge, styles.badgeAccent)}>
              {profile()?.backendAgentId ?? 'agy'}
            </span>
            <span {...stylex.attrs(styles.badge)}>
              {streaming() ? '思考中…' : wsConnected() ? '在线' : '重连中'}
            </span>
          </div>

          <div {...stylex.attrs(styles.headerActions)}>
            <button
              {...stylex.attrs(
                styles.smallBtn,
                styles.mobileSwitchBtn,
                pendingApprovals().length > 0 && styles.badgeWarn
              )}
              type="button"
              onClick={() => setMobileView('panel')}
            >
              工作台 ({pendingApprovals().length})
            </button>
            <button
              {...stylex.attrs(styles.smallBtn)}
              type="button"
              onClick={() => void sendPrompt(JIRA_TRIAGE_PROMPT)}
            >
              整理 Jira / Confluence
            </button>
            <button
              {...stylex.attrs(styles.smallBtn)}
              type="button"
              onClick={() => setProfileOpen((v) => !v)}
            >
              {profileOpen() ? '收起设定' : '设定'}
            </button>
          </div>
        </div>

        <Show when={profileOpen()}>
          <div {...stylex.attrs(styles.profilePanel)}>
            <div {...stylex.attrs(styles.formRow)}>
              <label {...stylex.attrs(styles.fieldLabel)}>
                名称
                <input
                  {...stylex.attrs(styles.input)}
                  value={editName()}
                  onInput={(ev) => setEditName(ev.currentTarget.value)}
                />
              </label>
              <label {...stylex.attrs(styles.fieldLabel)}>
                默认后端
                <select
                  {...stylex.attrs(styles.input)}
                  value={editBackend()}
                  onChange={(ev) => setEditBackend(isAgentId(ev.currentTarget.value) ? ev.currentTarget.value : 'agy')}
                >
                  <option value="agy">Antigravity (agy)</option>
                  <option value="pi">Pi (pi)</option>
                  <option value="omp">OMP (omp)</option>
                </select>
              </label>
            </div>
            <label {...stylex.attrs(styles.fieldLabel)}>
              角色与工作规则（Persona）
              <textarea
                {...stylex.attrs(styles.textarea)}
                value={editPersona()}
                onInput={(ev) => setEditPersona(ev.currentTarget.value)}
              />
            </label>
            <div {...stylex.attrs(styles.formRow)}>
              <label {...stylex.attrs(styles.checkboxRow)}>
                <input
                  type="checkbox"
                  checked={editAutoApproveAll()}
                  onChange={(ev) => setEditAutoApproveAll(ev.currentTarget.checked)}
                />
                <span>全局允许自动派发项目会话（跳过审批，仍保留并发冲突拦截）</span>
              </label>
            </div>
            <Show when={props.workspaces.length > 0 && !editAutoApproveAll()}>
              <div {...stylex.attrs(styles.fieldLabel)}>
                <span>按项目开启自动派发白名单</span>
                <div {...stylex.attrs(styles.workspaceCheckList)}>
                  <For each={props.workspaces}>
                    {(ws) => {
                      const checked = () => editAutoApproveWorkspaces().includes(ws.workspaceKey);
                      return (
                        <label {...stylex.attrs(styles.checkboxRow)}>
                          <input
                            type="checkbox"
                            checked={checked()}
                            onChange={(ev) => {
                              const nextChecked = ev.currentTarget.checked;
                              setEditAutoApproveWorkspaces((prev) =>
                                nextChecked
                                  ? Array.from(new Set([...prev, ws.workspaceKey]))
                                  : prev.filter((k) => k !== ws.workspaceKey)
                              );
                            }}
                          />
                          <span>{ws.name}</span>
                        </label>
                      );
                    }}
                  </For>
                </div>
              </div>
            </Show>
            <div {...stylex.attrs(styles.formRow)}>
              <label {...stylex.attrs(styles.fieldLabel)}>
                单任务最大自动轮次
                <input
                  {...stylex.attrs(styles.input)}
                  type="number"
                  min="1"
                  max="50"
                  value={editMaxAutoTurns()}
                  onInput={(ev) => setEditMaxAutoTurns(Number(ev.currentTarget.value) || 5)}
                />
              </label>
              <label {...stylex.attrs(styles.fieldLabel)}>
                派发冷却时间（秒）
                <input
                  {...stylex.attrs(styles.input)}
                  type="number"
                  min="0"
                  max="3600"
                  value={editCooldownSec()}
                  onInput={(ev) => setEditCooldownSec(Number(ev.currentTarget.value) || 0)}
                />
              </label>
            </div>
            <div {...stylex.attrs(styles.formRow)}>
              <button
                {...stylex.attrs(styles.smallBtn, styles.primaryBtn)}
                type="button"
                onClick={() => void saveProfile()}
              >
                保存设定
              </button>
              <button
                {...stylex.attrs(styles.smallBtn)}
                type="button"
                onClick={() => void handleCompactSummaries()}
              >
                压缩历史摘要 ({summaries().length})
              </button>
              <button
                {...stylex.attrs(styles.smallBtn)}
                type="button"
                onClick={() => setProfileOpen(false)}
              >
                取消
              </button>
            </div>
          </div>
        </Show>

        <div {...stylex.attrs(styles.timelineWrap)}>
          <Show
            when={turns().length > 0}
            fallback={
              <div {...stylex.attrs(styles.emptyState)}>
                <h3 {...stylex.attrs(styles.emptyTitle)}>你的长期 Personal Agent</h3>
                <p {...stylex.attrs(styles.emptyDesc)}>
                  {loading()
                    ? '正在加载 Personal Agent 状态…'
                    : '在这里持续对话：记待办、整理信息、跨项目规划任务。需要你拍板的动作会自动汇总到右侧「审批」收件箱。'}
                </p>
                <div {...stylex.attrs(styles.starterList)}>
                  <For each={STARTER_PROMPTS}>
                    {(prompt) => (
                      <button
                        {...stylex.attrs(styles.starterBtn)}
                        type="button"
                        onClick={() => void sendPrompt(prompt)}
                      >
                        {prompt}
                      </button>
                    )}
                  </For>
                </div>
              </div>
            }
          >
            <ChatHostProvider host={{ workspaceName: () => profile()?.name ?? 'Personal Agent' }}>
              <ChatTimeline
                turns={turns()}
                isStreaming={streaming()}
                workspaceRoot={profile()?.workspaceCwd ?? null}
                slashItems={[]}
                toolCallsDefaultState="collapsed"
                thoughtDefaultState="collapsed"
                onQuote={(quoteText, prompt) => {
                  const trimmed = quoteText.trim();
                  if (!trimmed) return;
                  setPendingQuote({
                    seq: ++quoteSeq,
                    text: trimmed,
                    prompt: prompt?.trim() || undefined,
                  });
                }}
                onEditPrompt={(nextDraft) => {
                  const trimmed = nextDraft.trim();
                  if (!trimmed) return;
                  setPendingDraft({ seq: ++draftSeq, text: trimmed, mode: 'replace' });
                }}
                onRetryPrompt={(promptText) => {
                  void sendPrompt(promptText);
                }}
                onAnswerQuestion={(answerText) => {
                  void sendPrompt(answerText);
                }}
              />
            </ChatHostProvider>
          </Show>
        </div>

        <ActiveStepsBar turns={turns()} />

        <ChatHostProvider host={{ workspaceName: () => profile()?.name ?? 'Personal Agent' }}>
          <Composer
            isStreaming={streaming()}
            agentId={profile()?.backendAgentId ?? 'agy'}
            availableAgents={[
              { id: 'agy', name: 'Antigravity', shortName: 'agy' },
              { id: 'pi', name: 'Pi', shortName: 'pi' },
            ]}
            connectionState={wsConnected() ? 'ready' : 'connecting'}
            sessionConfig={(state()?.sessionConfig ?? null) as SharedSessionConfigState | null}
            contextUsage={null}
            quota={null}
            keepaliveStatus={null}
            showTelemetry={false}
            reviewComments={[]}
            queuedPrompts={[]}
            pendingQuote={pendingQuote()}
            onPendingQuoteHandled={() => setPendingQuote(null)}
            pendingDraft={pendingDraft()}
            onPendingDraftHandled={() => setPendingDraft(null)}
            workspaceFiles={[]}
            historySessions={[]}
            slashItems={[]}
            onSend={(text, options) => {
              void sendPrompt(text, options);
            }}
            onQueue={(text, options) => {
              void sendPrompt(text, options);
            }}
            onInterruptAndSend={(text, options) => {
              void cancelTurn().then(() => sendPrompt(text, options));
            }}
            onRemoveQueued={() => {}}
            onSteerQueued={() => {}}
            onCancel={() => {
              void cancelTurn();
            }}
            onNewSession={() => {
              props.onNotify('Personal Agent 采用单一长久主对话，无需新建会话');
            }}
            onSwitchAgent={(nextAgent) => {
              void saveProfile({ backendAgentId: nextAgent });
            }}
            onSetConfigOption={(configId, value) => {
              void handleSetConfigOption(configId, value);
            }}
            onBootstrapConfig={() => {
              void refreshState(true);
            }}
            onToggleKeepalivePause={() => {}}
            onRemoveReviewComment={() => {}}
            onClearReviewComments={() => {}}
            onRevealReviewComment={() => {}}
          />
        </ChatHostProvider>
      </section>

      {/* Right Structured State Panel: Approval Inbox + Active Tasks + Memories */}
      <aside
        {...stylex.attrs(styles.sideCol, mobileView() === 'chat' && styles.hiddenMobile)}
        aria-label="Approval inbox and active tasks"
      >
        <div {...stylex.attrs(styles.chatHeader, styles.mobileSwitchBtn)}>
          <h3 {...stylex.attrs(styles.agentTitle)}>工作台</h3>
          <button
            {...stylex.attrs(styles.smallBtn)}
            type="button"
            onClick={() => setMobileView('chat')}
          >
            返回对话
          </button>
        </div>

        <div {...stylex.attrs(styles.sideTabs)} role="tablist">
          <button
            {...stylex.attrs(styles.sideTabBtn, sideTab() === 'bot' && styles.sideTabBtnActive)}
            type="button"
            role="tab"
            aria-selected={sideTab() === 'bot' ? 'true' : 'false'}
            onClick={() => setSideTab('bot')}
          >
            工作
          </button>
          <button
            {...stylex.attrs(
              styles.sideTabBtn,
              sideTab() === 'approvals' && styles.sideTabBtnActive
            )}
            type="button"
            role="tab"
            aria-selected={sideTab() === 'approvals' ? 'true' : 'false'}
            onClick={() => setSideTab('approvals')}
          >
            <span>审批</span>
            <span
              {...stylex.attrs(
                styles.tabCount,
                pendingApprovals().length > 0 && styles.tabCountWarn
              )}
            >
              {pendingApprovals().length}
            </span>
          </button>
          <button
            {...stylex.attrs(styles.sideTabBtn, sideTab() === 'tasks' && styles.sideTabBtnActive)}
            type="button"
            role="tab"
            aria-selected={sideTab() === 'tasks' ? 'true' : 'false'}
            onClick={() => setSideTab('tasks')}
          >
            <span>事项</span>
            <span {...stylex.attrs(styles.tabCount)}>{activeTasks().length}</span>
          </button>
          <button
            {...stylex.attrs(styles.sideTabBtn, sideTab() === 'memories' && styles.sideTabBtnActive)}
            type="button"
            role="tab"
            aria-selected={sideTab() === 'memories' ? 'true' : 'false'}
            onClick={() => setSideTab('memories')}
          >
            <span>记忆</span>
            <span {...stylex.attrs(styles.tabCount)}>{memories().length}</span>
          </button>
        </div>

        <div {...stylex.attrs(styles.sideBody)}>
          <Show when={sideTab() === 'bot'}>
            <PersonalBotHome
              state={state}
              update={(r) => setState((prev) => (prev ? { ...prev, bot: r.bot } : prev))}
              onQuote={(text) => {
                setPendingQuote({ seq: ++quoteSeq, text });
                setMobileView('chat');
              }}
            />
          </Show>
          {/* Approvals Tab */}
          <Show when={sideTab() === 'approvals'}>
            <Show
              when={pendingApprovals().length > 0}
              fallback={
                <div {...stylex.attrs(styles.emptySide)}>
                  暂无待审批动作。当 Personal Agent 建议派发项目会话或执行需确认操作时，会出现在这里。
                </div>
              }
            >
              <For each={pendingApprovals()}>
                {(item) => {
                  const activeConflict = () =>
                    conflictWarnings()[item.id] ??
                    (typeof item.payload.conflictWarning === 'string'
                      ? item.payload.conflictWarning
                      : '');
                  return (
                    <div {...stylex.attrs(styles.card, styles.cardPending)}>
                      <div {...stylex.attrs(styles.cardHeader)}>
                        <div {...stylex.attrs(styles.cardTitle)}>{item.title}</div>
                        <span {...stylex.attrs(styles.badge, styles.badgeWarn)}>
                          {APPROVAL_KIND_LABELS[item.kind]}
                        </span>
                      </div>
                      <Show when={item.summary}>
                        <div {...stylex.attrs(styles.cardSummary)}>{item.summary}</div>
                      </Show>
                      <Show when={activeConflict()}>
                        <div {...stylex.attrs(styles.conflictBox)}>⚠️ {activeConflict()}</div>
                      </Show>
                      <Show
                        when={
                          item.kind === 'project_session_dispatch' &&
                          (typeof item.payload.workspaceCwd === 'string' ||
                            typeof item.payload.prompt === 'string')
                        }
                        fallback={
                          <Show
                            when={
                              item.kind === 'reply_draft' &&
                              (typeof item.payload.draftText === 'string' ||
                                typeof item.payload.target === 'string')
                            }
                            fallback={
                              <Show when={Object.keys(item.payload).length > 0}>
                                <pre {...stylex.attrs(styles.payloadPre)}>
                                  {JSON.stringify(item.payload, null, 2)}
                                </pre>
                              </Show>
                            }
                          >
                            <div {...stylex.attrs(styles.payloadBox)}>
                              <Show when={typeof item.payload.target === 'string'}>
                                <div {...stylex.attrs(styles.payloadRow)}>
                                  <span {...stylex.attrs(styles.badge, styles.badgeAccent)}>
                                    {String(item.payload.target)}
                                  </span>
                                  <Show when={typeof item.payload.issueKey === 'string'}>
                                    <span {...stylex.attrs(styles.badge)}>
                                      {String(item.payload.issueKey)}
                                    </span>
                                  </Show>
                                  <Show when={typeof item.payload.pageId === 'string'}>
                                    <span {...stylex.attrs(styles.badge)}>
                                      Page {String(item.payload.pageId)}
                                    </span>
                                  </Show>
                                  <Show when={typeof item.payload.url === 'string'}>
                                    <a
                                      href={String(item.payload.url)}
                                      target="_blank"
                                      rel="noreferrer"
                                    >
                                      打开链接 ↗
                                    </a>
                                  </Show>
                                </div>
                              </Show>
                              <div {...stylex.attrs(styles.payloadRow)}>草稿内容（可直接编辑）</div>
                              <textarea
                                {...stylex.attrs(styles.textarea)}
                                value={
                                  replyDraftEdits()[item.id] ??
                                  String(item.payload.draftText ?? '')
                                }
                                onInput={(ev) =>
                                  setReplyDraftEdits((prev) => ({
                                    ...prev,
                                    [item.id]: ev.currentTarget.value,
                                  }))
                                }
                              />
                            </div>
                          </Show>
                        }
                      >
                        <div {...stylex.attrs(styles.payloadBox)}>
                          <Show when={typeof item.payload.workspaceCwd === 'string'}>
                            <div {...stylex.attrs(styles.payloadRow)}>
                              <span>目标项目：</span>
                              <span
                                {...stylex.attrs(styles.badge)}
                                title={String(item.payload.workspaceCwd)}
                              >
                                {getWorkspaceLabel(String(item.payload.workspaceCwd))}
                              </span>
                              <Show when={typeof item.payload.tier === 'string'}>
                                <span {...stylex.attrs(styles.badge, styles.badgeAccent)}>
                                  推荐档位：{String(item.payload.tier)}
                                </span>
                              </Show>
                            </div>
                          </Show>
                          <Show when={availableModels().length > 0}>
                            <div {...stylex.attrs(styles.payloadRow)}>
                              <span>执行模型：</span>
                              <select
                                {...stylex.attrs(styles.select)}
                                value={getRecommendedModelId(item)}
                                onChange={(ev) =>
                                  setApprovalModelOverrides((prev) => ({
                                    ...prev,
                                    [item.id]: ev.currentTarget.value,
                                  }))
                                }
                              >
                                <option value="">跟随工作区默认模型</option>
                                <For each={availableModels()}>
                                  {(m) => <option value={m.value}>{m.name}</option>}
                                </For>
                              </select>
                            </div>
                          </Show>
                          <Show when={typeof item.payload.prompt === 'string'}>
                            <div {...stylex.attrs(styles.payloadPrompt)}>
                              {String(item.payload.prompt)}
                            </div>
                          </Show>
                        </div>
                      </Show>
                      <input
                        {...stylex.attrs(styles.input)}
                        placeholder="可选备注（批准/拒绝原因）"
                        value={decisionNotes()[item.id] ?? ''}
                        onInput={(ev) =>
                          setDecisionNotes((prev) => ({
                            ...prev,
                            [item.id]: ev.currentTarget.value,
                          }))
                        }
                      />
                      <div {...stylex.attrs(styles.cardActions)}>
                        <Show
                          when={activeConflict()}
                          fallback={
                            <button
                              {...stylex.attrs(styles.smallBtn, styles.primaryBtn)}
                              type="button"
                              disabled={busyApprovalId() === item.id}
                              onClick={() => void handleDecideApproval(item, 'approve', false)}
                            >
                              {busyApprovalId() === item.id
                                ? '执行中…'
                                : item.kind === 'reply_draft' &&
                                    typeof item.payload.target === 'string'
                                  ? '批准并发送'
                                  : '批准执行'}
                            </button>
                          }
                        >
                          <button
                            {...stylex.attrs(styles.smallBtn, styles.primaryBtn)}
                            type="button"
                            disabled={busyApprovalId() === item.id}
                            onClick={() => void handleDecideApproval(item, 'approve', true)}
                          >
                            {busyApprovalId() === item.id ? '执行中…' : '忽略冲突并执行'}
                          </button>
                        </Show>
                        <button
                          {...stylex.attrs(styles.smallBtn, styles.dangerBtn)}
                          type="button"
                          disabled={busyApprovalId() === item.id}
                          onClick={() => void handleDecideApproval(item, 'reject', false)}
                        >
                          拒绝
                        </button>
                      </div>
                    </div>
                  );
                }}
              </For>
            </Show>

            <Show when={decidedApprovals().length > 0}>
              <div {...stylex.attrs(styles.sectionHeading)}>历史记录</div>
              <For each={decidedApprovals().slice(0, 15)}>
                {(item) => {
                  const resWorkspace =
                    typeof item.result?.workspaceCwd === 'string' ? item.result.workspaceCwd : '';
                  const resSession =
                    typeof item.result?.sessionId === 'string' ? item.result.sessionId : '';
                  const resAgent: AgentId = isAgentId(item.result?.backendAgentId) ? item.result.backendAgentId : 'agy';
                  const externalDraft =
                    item.kind === 'reply_draft' && typeof item.result?.target === 'string';
                  return (
                    <div {...stylex.attrs(styles.card)}>
                      <div {...stylex.attrs(styles.cardHeader)}>
                        <div {...stylex.attrs(styles.cardTitle)}>{item.title}</div>
                        <span
                          {...stylex.attrs(
                            styles.badge,
                            item.status === 'failed' && styles.badgeDanger,
                            (item.status === 'executed' ||
                              item.status === 'approved' ||
                              item.status === 'dispatched') &&
                              styles.badgeAccent
                          )}
                        >
                          {externalDraft && item.status === 'executed'
                            ? '历史派发结果未知'
                            : APPROVAL_STATUS_LABELS[item.status]}
                        </span>
                      </div>
                      <Show
                        when={
                          externalDraft &&
                          (item.status === 'approved' ||
                            item.status === 'dispatched' ||
                            item.status === 'executed' ||
                            item.status === 'failed')
                        }
                      >
                        <div {...stylex.attrs(styles.cardSummary)}>
                          Jira / Confluence 外部执行结果未确认，请在 Personal Agent 会话中查看。
                        </div>
                      </Show>
                      <Show when={item.status === 'failed' && typeof item.result?.error === 'string'}>
                        <div {...stylex.attrs(styles.cardSummary)}>{String(item.result?.error)}</div>
                      </Show>
                      <Show when={item.decisionNote}>
                        <div {...stylex.attrs(styles.cardSummary)}>备注：{item.decisionNote}</div>
                      </Show>
                      <Show when={resWorkspace && resSession}>
                        <div>
                          <button
                            {...stylex.attrs(styles.linkBtn)}
                            type="button"
                            onClick={() =>
                              props.onOpenProjectSession(resWorkspace, resAgent, resSession)
                            }
                          >
                            打开项目会话 ({getWorkspaceLabel(resWorkspace)})
                          </button>
                        </div>
                      </Show>
                    </div>
                  );
                }}
              </For>
            </Show>
          </Show>

          {/* Active Tasks Tab */}
          <Show when={sideTab() === 'tasks'}>
            <form {...stylex.attrs(styles.quickAddBox)} onSubmit={(ev) => void handleCreateTask(ev)}>
              <input
                {...stylex.attrs(styles.input)}
                placeholder="新增事项标题，回车快速添加…"
                value={newTaskTitle()}
                onInput={(ev) => setNewTaskTitle(ev.currentTarget.value)}
              />
              <div {...stylex.attrs(styles.formRow)}>
                <select
                  {...stylex.attrs(styles.select)}
                  value={newTaskPriority()}
                  onChange={(ev) =>
                    setNewTaskPriority(ev.currentTarget.value as PersonalTaskPriority)
                  }
                >
                  <option value="high">高优先级</option>
                  <option value="medium">中优先级</option>
                  <option value="low">低优先级</option>
                </select>
                <select
                  {...stylex.attrs(styles.select)}
                  value={newTaskWorkspace()}
                  onChange={(ev) => setNewTaskWorkspace(ev.currentTarget.value)}
                >
                  <option value="">不绑定项目</option>
                  <For each={props.workspaces}>
                    {(ws) => <option value={ws.cwd}>{ws.name}</option>}
                  </For>
                </select>
                <button {...stylex.attrs(styles.smallBtn, styles.primaryBtn)} type="submit">
                  添加
                </button>
              </div>
            </form>

            <Show
              when={activeTasks().length > 0}
              fallback={
                <div {...stylex.attrs(styles.emptySide)}>
                  暂无进行中事项。可以在上方添加，或在对话中让 Personal Agent 帮你创建。
                </div>
              }
            >
              <For each={activeTasks()}>
                {(task) => (
                  <div {...stylex.attrs(styles.card)}>
                    <div {...stylex.attrs(styles.cardHeader)}>
                      <div
                        {...stylex.attrs(styles.cardTitle, styles.clickableTitle)}
                        onClick={() => void openTaskReceipt(task.id)}
                        title="点击查看任务详情与执行回执"
                      >
                        {task.title}
                      </div>
                      <span
                        {...stylex.attrs(
                          styles.badge,
                          task.priority === 'high' && styles.badgeWarn
                        )}
                      >
                        {PRIORITY_LABELS[task.priority]}
                      </span>
                    </div>
                    <Show when={task.description}>
                      <div {...stylex.attrs(styles.cardSummary)}>{task.description}</div>
                    </Show>
                    <Show when={task.lastMilestoneSummary}>
                      <div {...stylex.attrs(styles.milestoneBox)}>{task.lastMilestoneSummary}</div>
                    </Show>
                    <div {...stylex.attrs(styles.cardMeta)}>
                      <select
                        {...stylex.attrs(styles.select)}
                        value={task.status}
                        onChange={(ev) =>
                          void handleUpdateTaskStatus(
                            task,
                            ev.currentTarget.value as PersonalTaskStatus
                          )
                        }
                      >
                        <For each={Object.keys(STATUS_LABELS) as PersonalTaskStatus[]}>
                          {(st) => <option value={st}>{STATUS_LABELS[st]}</option>}
                        </For>
                      </select>
                      <Show when={task.sessionId}>
                        <span
                          {...stylex.attrs(
                            styles.badge,
                            task.handoffState === 'agent'
                              ? styles.badgeAccent
                              : styles.badgeWarn
                          )}
                        >
                          {HANDOFF_LABELS[task.handoffState]}
                        </span>
                      </Show>
                      <Show when={task.modelId}>
                        <span {...stylex.attrs(styles.badge)}>{task.modelId}</span>
                      </Show>
                      <Show when={task.autoTurnsUsed > 0}>
                        <span {...stylex.attrs(styles.badge)}>
                          轮次 {task.autoTurnsUsed}/{profile()?.maxAutoTurnsPerTask ?? 5}
                        </span>
                      </Show>
                      <Show when={task.workspaceCwd}>
                        <span {...stylex.attrs(styles.badge)}>
                          {getWorkspaceLabel(task.workspaceCwd)}
                        </span>
                      </Show>
                    </div>
                    <div {...stylex.attrs(styles.cardActions)}>
                      <button
                        {...stylex.attrs(styles.linkBtn)}
                        type="button"
                        onClick={() => void openTaskReceipt(task.id)}
                      >
                        查看回执
                      </button>
                      <Show when={task.workspaceCwd && task.sessionId}>
                        <button
                          {...stylex.attrs(styles.smallBtn)}
                          type="button"
                          onClick={() =>
                            props.onOpenProjectSession(
                              task.workspaceCwd!,
                              task.backendAgentId ?? 'agy',
                              task.sessionId!
                            )
                          }
                        >
                          打开会话
                        </button>
                      </Show>
                      <Show when={task.sessionId && task.handoffState === 'agent'}>
                        <button
                          {...stylex.attrs(styles.smallBtn)}
                          type="button"
                          onClick={() => void handleControlTask(task, 'pause')}
                        >
                          暂停
                        </button>
                      </Show>
                      <Show when={task.sessionId && task.handoffState !== 'agent'}>
                        <button
                          {...stylex.attrs(styles.smallBtn, styles.primaryBtn)}
                          type="button"
                          onClick={() => void handleControlTask(task, 'resume')}
                        >
                          交回 Agent
                        </button>
                      </Show>
                      <Show when={task.sessionId}>
                        <button
                          {...stylex.attrs(styles.smallBtn, styles.dangerBtn)}
                          type="button"
                          onClick={() => void handleControlTask(task, 'stop')}
                        >
                          终止
                        </button>
                      </Show>
                      <button
                        {...stylex.attrs(styles.smallBtn)}
                        type="button"
                        onClick={() => void handleDeleteTask(task.id)}
                      >
                        删除
                      </button>
                    </div>
                  </div>
                )}
              </For>
            </Show>

            <Show when={events().length > 0}>
              <div {...stylex.attrs(styles.sectionHeading)}>最近里程碑动态</div>
              <For each={events().slice(0, 8)}>
                {(ev) => (
                  <div {...stylex.attrs(styles.card)}>
                    <div {...stylex.attrs(styles.cardSummary)}>{ev.summary}</div>
                    <Show when={ev.workspaceCwd && ev.sessionId}>
                      <div>
                        <button
                          {...stylex.attrs(styles.linkBtn)}
                          type="button"
                          onClick={() =>
                            props.onOpenProjectSession(
                              ev.workspaceCwd!,
                              ev.backendAgentId ?? 'agy',
                              ev.sessionId!
                            )
                          }
                        >
                          跳转会话 ({getWorkspaceLabel(ev.workspaceCwd)})
                        </button>
                      </div>
                    </Show>
                  </div>
                )}
              </For>
            </Show>

            <Show when={closedTasks().length > 0}>
              <div {...stylex.attrs(styles.sectionHeading)}>已完成 / 已取消 ({closedTasks().length})</div>
              <For each={closedTasks().slice(0, 10)}>
                {(task) => (
                  <div {...stylex.attrs(styles.card)}>
                    <div {...stylex.attrs(styles.cardHeader)}>
                      <div {...stylex.attrs(styles.cardTitle)}>{task.title}</div>
                      <span {...stylex.attrs(styles.badge)}>{STATUS_LABELS[task.status]}</span>
                    </div>
                    <div {...stylex.attrs(styles.cardActions)}>
                      <button
                        {...stylex.attrs(styles.smallBtn)}
                        type="button"
                        onClick={() => void handleUpdateTaskStatus(task, 'todo')}
                      >
                        重新打开
                      </button>
                      <button
                        {...stylex.attrs(styles.smallBtn)}
                        type="button"
                        onClick={() => void handleDeleteTask(task.id)}
                      >
                        删除
                      </button>
                    </div>
                  </div>
                )}
              </For>
            </Show>
          </Show>

          {/* Memories Tab */}
          <Show when={sideTab() === 'memories'}>
            <form
              {...stylex.attrs(styles.quickAddBox)}
              onSubmit={(ev) => void handleCreateMemory(ev)}
            >
              <input
                {...stylex.attrs(styles.input)}
                placeholder="记录长期偏好、规则或关键事实…"
                value={newMemoryContent()}
                onInput={(ev) => setNewMemoryContent(ev.currentTarget.value)}
              />
              <div {...stylex.attrs(styles.formRow)}>
                <select
                  {...stylex.attrs(styles.select)}
                  value={newMemoryCategory()}
                  onChange={(ev) =>
                    setNewMemoryCategory(ev.currentTarget.value as PersonalMemoryCategory)
                  }
                >
                  <For each={Object.keys(MEMORY_CATEGORY_LABELS) as PersonalMemoryCategory[]}>
                    {(cat) => <option value={cat}>{MEMORY_CATEGORY_LABELS[cat]}</option>}
                  </For>
                </select>
                <button {...stylex.attrs(styles.smallBtn, styles.primaryBtn)} type="submit">
                  记住
                </button>
              </div>
            </form>

            <Show
              when={memories().length > 0}
              fallback={
                <div {...stylex.attrs(styles.emptySide)}>
                  暂无长期记忆。添加后的条目会在每次对话时自动注入 Personal Agent 的上下文。
                </div>
              }
            >
              <For each={memories()}>
                {(mem: PersonalMemoryItem) => (
                  <div {...stylex.attrs(styles.card)}>
                    <div {...stylex.attrs(styles.cardHeader)}>
                      <span {...stylex.attrs(styles.badge, styles.badgeAccent)}>
                        {MEMORY_CATEGORY_LABELS[mem.category]}
                      </span>
                      <button
                        {...stylex.attrs(styles.smallBtn)}
                        type="button"
                        onClick={() => void handleDeleteMemory(mem.id)}
                      >
                        移除
                      </button>
                    </div>
                    <div {...stylex.attrs(styles.cardSummary)}>{mem.content}</div>
                  </div>
                )}
              </For>
            </Show>

            <Show when={summaries().length > 0}>
              <div {...stylex.attrs(styles.sectionHeading)}>
                历史对话滚动摘要 ({summaries().length})
              </div>
              <For each={summaries()}>
                {(sum) => (
                  <div {...stylex.attrs(styles.card)}>
                    <div {...stylex.attrs(styles.cardMeta)}>
                      <span {...stylex.attrs(styles.badge)}>
                        Turns #{sum.startTurnIndex + 1}–{sum.endTurnIndex + 1}
                      </span>
                    </div>
                    <div {...stylex.attrs(styles.cardSummary)}>{sum.summary}</div>
                  </div>
                )}
              </For>
            </Show>
          </Show>
        </div>
      </aside>

      {/* Task Execution Receipt Drawer (lightweight Jira-style issue detail) */}
      <Show when={receiptOpenId()}>
        <div
          {...stylex.attrs(styles.drawerBackdrop)}
          onClick={() => {
            setReceiptOpenId(null);
            setReceiptData(null);
          }}
        >
          <div {...stylex.attrs(styles.drawerPanel)} onClick={(ev) => ev.stopPropagation()}>
            <div {...stylex.attrs(styles.drawerHeader)}>
              <div>
                <h3 {...stylex.attrs(styles.agentTitle)}>
                  {receiptData()?.task.title ?? '任务执行回执'}
                </h3>
                <Show when={receiptData()?.task}>
                  {(t) => (
                    <div {...stylex.attrs(styles.cardMeta)}>
                      <span {...stylex.attrs(styles.badge, styles.badgeAccent)}>
                        {STATUS_LABELS[t().status]}
                      </span>
                      <Show when={t().workspaceCwd}>
                        <span {...stylex.attrs(styles.badge)}>
                          {getWorkspaceLabel(t().workspaceCwd)}
                        </span>
                      </Show>
                      <Show when={t().modelId}>
                        <span {...stylex.attrs(styles.badge)}>模型：{t().modelId}</span>
                      </Show>
                    </div>
                  )}
                </Show>
              </div>
              <div {...stylex.attrs(styles.headerActions)}>
                <button
                  {...stylex.attrs(styles.smallBtn)}
                  type="button"
                  onClick={() => {
                    const id = receiptOpenId();
                    if (id) void openTaskReceipt(id);
                  }}
                >
                  刷新
                </button>
                <button
                  {...stylex.attrs(styles.smallBtn)}
                  type="button"
                  onClick={() => {
                    setReceiptOpenId(null);
                    setReceiptData(null);
                  }}
                >
                  关闭
                </button>
              </div>
            </div>

            <div {...stylex.attrs(styles.drawerBody)}>
              <Show when={receiptLoading() && !receiptData()}>
                <div {...stylex.attrs(styles.emptySide)}>正在加载执行回执…</div>
              </Show>

              <Show when={receiptData()}>
                {(data) => (
                  <>
                    <div {...stylex.attrs(styles.cardActions)}>
                      <Show when={data().task.status !== 'done'}>
                        <button
                          {...stylex.attrs(styles.smallBtn, styles.primaryBtn)}
                          type="button"
                          onClick={() =>
                            void handleUpdateTaskStatus(data().task, 'done').then(() =>
                              openTaskReceipt(data().task.id)
                            )
                          }
                        >
                          验收并标记完成
                        </button>
                      </Show>
                      <Show when={data().task.workspaceCwd && data().task.sessionId}>
                        <button
                          {...stylex.attrs(styles.linkBtn)}
                          type="button"
                          onClick={() => {
                            const t = data().task;
                            setReceiptOpenId(null);
                            props.onOpenProjectSession(
                              t.workspaceCwd!,
                              t.backendAgentId ?? 'agy',
                              t.sessionId!
                            );
                          }}
                        >
                          打开完整项目会话
                        </button>
                      </Show>
                    </div>

                    <Show when={data().task.lastReceiptText}>
                      <div {...stylex.attrs(styles.receiptSection)}>
                        <div {...stylex.attrs(styles.sectionHeading)}>最新执行回执</div>
                        <ChatHostProvider
                          host={{
                            workspaceName: () => getWorkspaceLabel(data().task.workspaceCwd),
                          }}
                        >
                          <MarkdownRenderer text={data().task.lastReceiptText!} />
                        </ChatHostProvider>
                      </div>
                    </Show>

                    <Show when={data().events.length > 0}>
                      <div {...stylex.attrs(styles.receiptSection)}>
                        <div {...stylex.attrs(styles.sectionHeading)}>执行时间线</div>
                        <For each={data().events}>
                          {(ev) => <div {...stylex.attrs(styles.cardSummary)}>• {ev.summary}</div>}
                        </For>
                      </div>
                    </Show>

                    <Show when={data().session && data().session!.turns.length > 0}>
                      <div {...stylex.attrs(styles.receiptSection)}>
                        <div {...stylex.attrs(styles.sectionHeading)}>
                          关联会话记录 ({data().session!.turns.length} 条)
                        </div>
                        <For each={data().session!.turns}>
                          {(turn) => (
                            <div {...stylex.attrs(styles.receiptTurnCard)}>
                              <div {...stylex.attrs(styles.cardMeta)}>
                                <span
                                  {...stylex.attrs(
                                    styles.badge,
                                    turn.role === 'assistant' && styles.badgeAccent
                                  )}
                                >
                                  {turn.role === 'user' ? '派发指令' : '执行输出'}
                                </span>
                                <Show when={turn.toolCalls && turn.toolCalls.length > 0}>
                                  <span>调用 {turn.toolCalls!.length} 个工具</span>
                                </Show>
                                <Show when={turn.isStreaming}>
                                  <span {...stylex.attrs(styles.badge, styles.badgeWarn)}>
                                    执行中…
                                  </span>
                                </Show>
                              </div>
                              <ChatHostProvider
                                host={{
                                  workspaceName: () => getWorkspaceLabel(data().task.workspaceCwd),
                                }}
                              >
                                <MarkdownRenderer text={turn.text || '（执行中…）'} />
                              </ChatHostProvider>
                            </div>
                          )}
                        </For>
                      </div>
                    </Show>
                  </>
                )}
              </Show>
            </div>
          </div>
        </div>
      </Show>
    </div>
  );
}
