import * as stylex from '@stylexjs/stylex';
import { For, Show, createEffect, createMemo, createSignal, onCleanup, onMount } from 'solid-js';
import type {
  AgentId,
  ChatSessionSummary,
  ChatToolCall,
  ChatTurn,
  KnownWorkspaceItem,
  PersistedTurnSkillRef,
  SessionConfigState,
  SlashCommandItem,
} from '../types';
import { wsClient, type WsEventEnvelope } from '../wsClient';
import { fmtAgo } from '../utils';
import {
  ChatHostProvider,
  ChatTimeline,
  type ChatTurn as SharedChatTurn,
} from '../chat';

interface PendingAttachment {
  id: string;
  name: string;
  mimeType: string;
  kind: 'image' | 'text';
  data: string;
}

const styles = stylex.create({
  root: {
    display: 'grid',
    gridTemplateColumns: '272px minmax(0, 1fr)',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    borderRadius: 14,
    backgroundColor: 'var(--surface)',
    overflow: 'hidden',
    height: 'calc(100dvh - 112px)',
    minHeight: 460,
    '@media (max-width: 760px)': {
      gridTemplateColumns: '1fr',
      borderWidth: 0,
      borderRadius: 0,
      backgroundColor: 'transparent',
      marginInline: -16,
      marginTop: -24,
      height: 'calc(100dvh - 114px - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px))',
      minHeight: 380,
    },
  },
  sidebar: {
    borderRightWidth: 1,
    borderRightStyle: 'solid',
    borderRightColor: 'var(--line)',
    backgroundColor: 'color-mix(in srgb, var(--bg) 60%, var(--surface))',
    padding: 12,
    display: 'flex',
    flexDirection: 'column',
    gap: 10,
    minHeight: 0,
    overflow: 'hidden',
    '@media (max-width: 760px)': {
      borderRightWidth: 0,
      backgroundColor: 'transparent',
      padding: '12px 16px',
    },
  },
  mobileHidden: {
    '@media (max-width: 760px)': {
      display: 'none',
    },
  },
  wsRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
  },
  select: {
    flex: 1,
    minWidth: 0,
    height: 34,
    paddingInline: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    backgroundColor: 'var(--surface)',
    color: 'var(--text)',
    fontSize: 13,
    fontWeight: 500,
    outline: 'none',
    transition: 'border-color 140ms ease',
    ':focus': {
      borderColor: 'var(--line-strong)',
    },
  },
  smallIconBtn: {
    width: 34,
    height: 34,
    borderRadius: 8,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    backgroundColor: 'var(--surface)',
    color: 'var(--muted)',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    flexShrink: 0,
    transition: 'transform 140ms var(--ease-out), background-color 140ms ease, color 140ms ease',
    ':active': {
      transform: 'scale(0.95)',
      backgroundColor: 'var(--active)',
    },
  },
  addPathInput: {
    width: '100%',
    height: 34,
    paddingInline: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--accent)',
    backgroundColor: 'var(--surface)',
    color: 'var(--text)',
    fontFamily: 'var(--font-mono)',
    fontSize: 12,
    outline: 'none',
  },
  segControl: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    gap: 2,
    padding: 3,
    borderRadius: 8,
    backgroundColor: 'var(--hover)',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
  },
  segBtn: {
    height: 26,
    borderRadius: 6,
    borderWidth: 0,
    backgroundColor: 'transparent',
    color: 'var(--muted)',
    fontSize: 11,
    fontWeight: 600,
    letterSpacing: '0.02em',
    cursor: 'pointer',
    transition: 'transform 140ms var(--ease-out), background-color 150ms ease, color 150ms ease',
    ':active': {
      transform: 'scale(0.97)',
    },
  },
  segBtnActive: {
    backgroundColor: 'var(--surface)',
    color: 'var(--text)',
    boxShadow: '0 1px 2px rgba(0, 0, 0, 0.08)',
  },
  newBtn: {
    width: '100%',
    height: 34,
    borderRadius: 8,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--accent) 45%, transparent)',
    backgroundColor: 'var(--accent)',
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: 550,
    cursor: 'pointer',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    transition: 'transform 140ms var(--ease-out), opacity 140ms ease',
    ':active': {
      transform: 'scale(0.97)',
    },
    ':disabled': {
      opacity: 0.5,
      cursor: 'default',
    },
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: 600,
    letterSpacing: '0.03em',
    textTransform: 'uppercase',
    color: 'var(--faint)',
    paddingInline: 6,
    marginTop: 2,
  },
  sessionList: {
    display: 'flex',
    flexDirection: 'column',
    gap: 2,
    flex: 1,
    minHeight: 0,
    overflowY: 'auto',
    overscrollBehavior: 'contain',
    paddingRight: 2,
  },
  sessionItem: {
    textAlign: 'left',
    padding: '9px 10px',
    borderRadius: 8,
    borderWidth: 0,
    backgroundColor: 'transparent',
    cursor: 'pointer',
    display: 'flex',
    flexDirection: 'column',
    gap: 3,
    transition: 'transform 130ms var(--ease-out), background-color 140ms ease',
    ':active': {
      transform: 'scale(0.98)',
      backgroundColor: 'var(--active)',
    },
  },
  sessionItemActive: {
    backgroundColor: 'var(--active)',
  },
  sessionTitle: {
    fontSize: 13,
    fontWeight: 500,
    color: 'var(--text)',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    lineHeight: 1.3,
  },
  sessionMeta: {
    fontSize: 11,
    color: 'var(--faint)',
    fontVariantNumeric: 'tabular-nums',
  },
  main: {
    display: 'flex',
    flexDirection: 'column',
    minWidth: 0,
    minHeight: 0,
    height: '100%',
    backgroundColor: 'var(--surface)',
    '@media (max-width: 760px)': {
      backgroundColor: 'var(--bg)',
    },
  },
  mainHeader: {
    padding: '10px 16px',
    minHeight: 48,
    borderBottomWidth: 1,
    borderBottomStyle: 'solid',
    borderBottomColor: 'var(--line)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    flexShrink: 0,
    backgroundColor: 'var(--surface)',
  },
  headerLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    minWidth: 0,
    flex: 1,
  },
  backBtn: {
    display: 'none',
    width: 30,
    height: 30,
    marginLeft: -6,
    borderRadius: 7,
    borderWidth: 0,
    backgroundColor: 'transparent',
    color: 'var(--muted)',
    cursor: 'pointer',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    transition: 'transform 140ms var(--ease-out), background-color 140ms ease',
    ':active': {
      transform: 'scale(0.94)',
      backgroundColor: 'var(--active)',
    },
    '@media (max-width: 760px)': {
      display: 'inline-flex',
    },
  },
  titleGroup: {
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
  },
  chatTitle: {
    fontSize: 14,
    fontWeight: 600,
    letterSpacing: '-0.01em',
    color: 'var(--text)',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    lineHeight: 1.25,
  },
  chatSub: {
    fontSize: 11,
    color: 'var(--faint)',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  modelSelect: {
    height: 28,
    maxWidth: 185,
    paddingInline: 8,
    borderRadius: 7,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    backgroundColor: 'var(--bg)',
    color: 'var(--muted)',
    fontSize: 12,
    fontWeight: 500,
    outline: 'none',
    flexShrink: 0,
  },
  timeline: {
    flex: 1,
    minHeight: 0,
    overflowY: 'auto',
    overscrollBehavior: 'contain',
    padding: '20px 20px 14px',
    display: 'flex',
    flexDirection: 'column',
    gap: 18,
    '@media (max-width: 760px)': {
      padding: '16px 14px 12px',
      gap: 16,
    },
  },
  emptyWrap: {
    margin: 'auto',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: 10,
    textAlign: 'center',
    paddingInline: 24,
    maxWidth: 320,
  },
  emptyIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    backgroundColor: 'var(--hover)',
    color: 'var(--muted)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: {
    fontSize: 14,
    fontWeight: 600,
    color: 'var(--text)',
  },
  emptyDesc: {
    fontSize: 13,
    color: 'var(--muted)',
    lineHeight: 1.5,
  },
  turnUserWrap: {
    alignSelf: 'flex-end',
    maxWidth: '82%',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-end',
    gap: 5,
    '@media (max-width: 760px)': {
      maxWidth: '88%',
    },
  },
  turnUser: {
    backgroundColor: 'var(--accent)',
    color: '#FFFFFF',
    borderRadius: '16px 16px 4px 16px',
    padding: '10px 14px',
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
    fontSize: 14,
    lineHeight: 1.5,
  },
  turnAssistant: {
    alignSelf: 'stretch',
    maxWidth: 720,
    display: 'flex',
    flexDirection: 'column',
    gap: 10,
    color: 'var(--text)',
  },
  thoughtDetails: {
    borderRadius: 8,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    backgroundColor: 'color-mix(in srgb, var(--hover) 70%, transparent)',
    overflow: 'hidden',
  },
  thoughtSummary: {
    padding: '6px 10px',
    fontSize: 12,
    fontWeight: 500,
    color: 'var(--muted)',
    cursor: 'pointer',
    userSelect: 'none',
    listStyle: 'none',
  },
  thoughtBody: {
    padding: '0 10px 10px',
    fontSize: 12,
    lineHeight: 1.55,
    color: 'var(--muted)',
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
  },
  toolGroup: {
    borderRadius: 10,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    backgroundColor: 'color-mix(in srgb, var(--hover) 55%, transparent)',
    overflow: 'hidden',
    fontSize: 12,
  },
  toolGroupSummary: {
    padding: '7px 10px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    cursor: 'pointer',
    userSelect: 'none',
    listStyle: 'none',
    color: 'var(--muted)',
    fontWeight: 500,
    ':active': {
      backgroundColor: 'var(--active)',
    },
  },
  toolGroupLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: 7,
    minWidth: 0,
    flex: 1,
  },
  toolGroupTitle: {
    color: 'var(--text)',
    fontWeight: 500,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  toolGroupCount: {
    fontSize: 11,
    color: 'var(--faint)',
    flexShrink: 0,
    fontVariantNumeric: 'tabular-nums',
  },
  toolGroupList: {
    borderTopWidth: 1,
    borderTopStyle: 'solid',
    borderTopColor: 'var(--line)',
    padding: '4px 6px',
    display: 'flex',
    flexDirection: 'column',
    gap: 2,
  },
  toolRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 7,
    padding: '5px 6px',
    borderRadius: 6,
    fontSize: 11,
    color: 'var(--muted)',
    fontFamily: 'var(--font-mono)',
    minWidth: 0,
  },
  toolRowText: {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    minWidth: 0,
    flex: 1,
  },
  toolDot: {
    width: 6,
    height: 6,
    borderRadius: '50%',
    backgroundColor: 'var(--faint)',
    flexShrink: 0,
  },
  toolDotDone: {
    backgroundColor: '#10b981',
  },
  toolDotRunning: {
    backgroundColor: 'var(--accent)',
  },
  toolDotError: {
    backgroundColor: 'var(--danger)',
  },
  skillRow: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: 4,
  },
  skillChip: {
    fontSize: 11,
    padding: '2px 7px',
    borderRadius: 999,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    backgroundColor: 'var(--surface)',
    color: 'var(--muted)',
    fontFamily: 'var(--font-mono)',
  },
  turnErr: {
    fontSize: 12,
    color: 'var(--danger)',
    backgroundColor: 'color-mix(in srgb, var(--danger) 10%, transparent)',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--danger) 30%, transparent)',
    padding: '8px 12px',
    borderRadius: 8,
  },
  typingRow: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    fontSize: 12,
    color: 'var(--muted)',
  },
  typingDot: {
    width: 6,
    height: 6,
    borderRadius: '50%',
    backgroundColor: 'var(--accent)',
  },
  composerOuter: {
    padding: '8px 14px 14px',
    flexShrink: 0,
    position: 'relative',
    backgroundColor: 'var(--surface)',
    '@media (max-width: 760px)': {
      padding: '8px 12px 10px',
      backgroundColor: 'var(--bg)',
    },
  },
  slashMenu: {
    position: 'absolute',
    left: 14,
    right: 14,
    bottom: 'calc(100% - 2px)',
    maxHeight: 240,
    overflowY: 'auto',
    overscrollBehavior: 'contain',
    backgroundColor: 'var(--surface)',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line-strong)',
    borderRadius: 12,
    padding: 5,
    display: 'flex',
    flexDirection: 'column',
    gap: 2,
    zIndex: 15,
    boxShadow: '0 8px 28px rgba(0, 0, 0, 0.14)',
    transformOrigin: 'bottom center',
    transition: 'transform 160ms var(--ease-out), opacity 160ms var(--ease-out)',
  },
  slashItem: {
    textAlign: 'left',
    padding: '8px 10px',
    borderRadius: 8,
    borderWidth: 0,
    backgroundColor: 'transparent',
    cursor: 'pointer',
    display: 'flex',
    flexDirection: 'column',
    gap: 2,
    transition: 'background-color 120ms ease',
    ':active': {
      backgroundColor: 'var(--active)',
    },
  },
  slashHead: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
  },
  slashName: {
    fontSize: 12,
    fontWeight: 600,
    color: 'var(--text)',
    fontFamily: 'var(--font-mono)',
  },
  slashKind: {
    fontSize: 10,
    color: 'var(--accent)',
    fontWeight: 600,
    textTransform: 'uppercase',
    letterSpacing: '0.03em',
  },
  slashDesc: {
    fontSize: 11,
    color: 'var(--muted)',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  composerCard: {
    borderRadius: 16,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line-strong)',
    backgroundColor: 'var(--bg)',
    padding: '8px 8px 8px 12px',
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
    transition: 'border-color 150ms ease, box-shadow 150ms ease',
    ':focus-within': {
      borderColor: 'color-mix(in srgb, var(--accent) 65%, var(--line-strong))',
      boxShadow: '0 0 0 3px color-mix(in srgb, var(--accent) 14%, transparent)',
    },
    '@media (max-width: 760px)': {
      backgroundColor: 'var(--surface)',
    },
  },
  attachRow: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: 6,
    paddingBottom: 2,
  },
  attachChip: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    padding: '3px 8px',
    borderRadius: 7,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    backgroundColor: 'var(--surface)',
    fontSize: 11,
    color: 'var(--text)',
  },
  attachRemove: {
    borderWidth: 0,
    backgroundColor: 'transparent',
    color: 'var(--muted)',
    cursor: 'pointer',
    padding: 0,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  composerRow: {
    display: 'flex',
    alignItems: 'flex-end',
    gap: 8,
  },
  textarea: {
    flex: 1,
    minHeight: 28,
    maxHeight: 140,
    padding: '4px 0',
    borderWidth: 0,
    backgroundColor: 'transparent',
    color: 'var(--text)',
    resize: 'none',
    outline: 'none',
    lineHeight: 1.45,
    fontSize: 14,
    '@media (pointer: coarse)': {
      fontSize: 16,
    },
  },
  attachBtn: {
    width: 32,
    height: 32,
    borderRadius: 999,
    borderWidth: 0,
    backgroundColor: 'var(--hover)',
    color: 'var(--muted)',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    flexShrink: 0,
    transition: 'transform 140ms var(--ease-out), background-color 140ms ease, color 140ms ease',
    ':active': {
      transform: 'scale(0.92)',
      backgroundColor: 'var(--active)',
    },
  },
  sendBtn: {
    width: 32,
    height: 32,
    borderRadius: 999,
    borderWidth: 0,
    backgroundColor: 'var(--accent)',
    color: '#FFFFFF',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    flexShrink: 0,
    transition: 'transform 140ms var(--ease-out), opacity 140ms ease',
    ':active': {
      transform: 'scale(0.92)',
    },
    ':disabled': {
      opacity: 0.35,
      cursor: 'default',
    },
  },
  stopBtn: {
    backgroundColor: 'var(--danger)',
  },
  hiddenInput: {
    display: 'none',
  },
});

export interface ChatsViewProps {
  workspaces: KnownWorkspaceItem[];
  initialWorkspace?: string;
  initialAgentId?: AgentId;
  initialSessionId?: string;
  onRefreshWorkspaces: () => Promise<void>;
  onRouteSync: (workspace?: string, agentId?: AgentId, sessionId?: string) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

function formatShortToolTitle(raw: string): string {
  const firstLine = raw.split(/\r?\n/)[0]?.trim() || 'Tool';
  return firstLine.length > 72 ? `${firstLine.slice(0, 72)}…` : firstLine;
}

function ToolCallsGroup(props: { calls: ChatToolCall[] }) {
  const hasRunning = createMemo(() =>
    props.calls.some((c) => c.status === 'in_progress' || c.status === 'pending')
  );
  const hasError = createMemo(() => props.calls.some((c) => c.status === 'failed'));
  return (
    <details {...stylex.props(styles.toolGroup)}>
      <summary {...stylex.props(styles.toolGroupSummary)}>
        <span {...stylex.props(styles.toolGroupLeft)}>
          <span
            {...stylex.props(
              styles.toolDot,
              !hasError() && !hasRunning() && styles.toolDotDone,
              !hasError() && hasRunning() && styles.toolDotRunning,
              hasError() && styles.toolDotError
            )}
          />
          <span {...stylex.props(styles.toolGroupTitle)}>
            {props.calls.length === 1
              ? formatShortToolTitle(props.calls[0].title)
              : `${props.calls.length} tool calls`}
          </span>
        </span>
        <span {...stylex.props(styles.toolGroupCount)}>
          {hasRunning() ? 'running' : hasError() ? 'error' : 'done'}
        </span>
      </summary>
      <div {...stylex.props(styles.toolGroupList)}>
        <For each={props.calls}>
          {(tc) => (
            <div {...stylex.props(styles.toolRow)}>
              <span
                {...stylex.props(
                  styles.toolDot,
                  tc.status !== 'failed' &&
                    tc.status !== 'in_progress' &&
                    tc.status !== 'pending' &&
                    styles.toolDotDone,
                  (tc.status === 'in_progress' || tc.status === 'pending') && styles.toolDotRunning,
                  tc.status === 'failed' && styles.toolDotError
                )}
              />
              <span {...stylex.props(styles.toolRowText)}>{formatShortToolTitle(tc.title)}</span>
            </div>
          )}
        </For>
      </div>
    </details>
  );
}

export function ChatsView(props: ChatsViewProps) {
  const [selectedCwd, setSelectedCwd] = createSignal(props.initialWorkspace ?? '');
  const [agentId, setAgentId] = createSignal<AgentId>(props.initialAgentId ?? 'agy');
  const [sessions, setSessions] = createSignal<ChatSessionSummary[]>([]);
  const [activeSessionId, setActiveSessionId] = createSignal<string | null>(props.initialSessionId ?? null);
  const [turns, setTurns] = createSignal<ChatTurn[]>([]);
  const [streaming, setStreaming] = createSignal(false);
  const [sessionConfig, setSessionConfig] = createSignal<SessionConfigState | null>(null);
  const [slashCommands, setSlashCommands] = createSignal<SlashCommandItem[]>([]);
  const [selectedSkills, setSelectedSkills] = createSignal<PersistedTurnSkillRef[]>([]);
  const [attachments, setAttachments] = createSignal<PendingAttachment[]>([]);
  const [draft, setDraft] = createSignal('');
  const [loading, setLoading] = createSignal(false);
  const [wsConnected, setWsConnected] = createSignal(false);
  const [mobileShowChat, setMobileShowChat] = createSignal(Boolean(props.initialSessionId));
  const [showAddPath, setShowAddPath] = createSignal(false);
  const [quickPath, setQuickPath] = createSignal('');

  let timelineRef: HTMLDivElement | undefined;
  let fileInputRef: HTMLInputElement | undefined;
  let textareaRef: HTMLTextAreaElement | undefined;

  const scrollToBottom = () => {
    if (timelineRef) {
      timelineRef.scrollTop = timelineRef.scrollHeight;
    }
  };

  const autoResizeTextarea = () => {
    if (!textareaRef) return;
    textareaRef.style.height = 'auto';
    textareaRef.style.height = `${Math.min(140, textareaRef.scrollHeight)}px`;
  };

  const activeWorkspaceName = createMemo(() => {
    const cwd = selectedCwd();
    const match = props.workspaces.find((w) => w.cwd === cwd);
    return match?.name ?? (cwd ? cwd.split('/').filter(Boolean).pop() || cwd : '');
  });

  const modelOption = createMemo(() => {
    const opts = sessionConfig()?.configOptions ?? [];
    return opts.find((o) => o.category === 'model' || o.id === 'model') ?? null;
  });

  const activeSession = createMemo(() => {
    const id = activeSessionId();
    if (!id) return null;
    return sessions().find((s) => s.id === id) ?? null;
  });

  const slashQuery = createMemo(() => {
    const text = draft();
    const match = /(?:^|\s)\/([^\s]*)$/.exec(text);
    return match ? match[1].toLowerCase() : null;
  });

  const filteredSlashCommands = createMemo(() => {
    const q = slashQuery();
    if (q === null) return [];
    const list = slashCommands();
    if (!q) return list.slice(0, 12);
    return list
      .filter((item) => {
        const name = (item.displayName ?? item.name).toLowerCase();
        const desc = (item.description ?? '').toLowerCase();
        return name.includes(q) || item.name.toLowerCase().includes(q) || desc.includes(q);
      })
      .slice(0, 12);
  });

  const ensureAssistantTurn = (prev: ChatTurn[], now = Date.now()): ChatTurn[] => {
    const last = prev[prev.length - 1];
    if (last && last.role === 'assistant' && last.isStreaming) {
      return prev;
    }
    return [
      ...prev,
      {
        id: `asst-${now}-${Math.random().toString(36).slice(2, 6)}`,
        role: 'assistant',
        text: '',
        timestamp: now,
        isStreaming: true,
      },
    ];
  };

  const handleWsEvent = (env: WsEventEnvelope) => {
    const ev = env.event;
    const p = ev.payload ?? {};
    const sid = activeSessionId();

    if (ev.type === 'daemon/sessionsUpdated' && Array.isArray(p.sessions)) {
      if (env.agentId === agentId()) {
        setSessions(p.sessions as ChatSessionSummary[]);
      }
      return;
    }
    if (ev.type === 'acp/availableCommands' && Array.isArray(p.items)) {
      if (env.agentId === agentId()) {
        setSlashCommands(p.items as SlashCommandItem[]);
      }
      return;
    }
    if (ev.type === 'acp/sessionConfig' && p.config) {
      if (env.agentId === agentId() && (!p.sessionId || p.sessionId === sid)) {
        setSessionConfig(p.config as SessionConfigState);
      }
      return;
    }
    if (!sid || (typeof p.sessionId === 'string' && p.sessionId !== sid)) {
      return;
    }
    if (env.agentId !== agentId()) {
      return;
    }

    if (ev.type === 'daemon/userTurnAppended') {
      const text = typeof p.prompt === 'string' ? p.prompt : '';
      const ts = typeof p.timestamp === 'number' ? p.timestamp : Date.now();
      const skillRefs = Array.isArray(p.skillRefs) ? (p.skillRefs as PersistedTurnSkillRef[]) : undefined;
      setTurns((prev) => {
        const last = prev[prev.length - 1];
        if (last && last.role === 'user' && last.text === text && Math.abs(last.timestamp - ts) < 5000) {
          return prev;
        }
        return [...prev, { id: `user-${ts}`, role: 'user', text, timestamp: ts, skillRefs }];
      });
      queueMicrotask(scrollToBottom);
      return;
    }
    if (ev.type === 'acp/agentMessageChunk') {
      const chunk = typeof p.text === 'string' ? p.text : '';
      setStreaming(true);
      setTurns((prev) => {
        const next = ensureAssistantTurn(prev).slice();
        const last = next[next.length - 1];
        next[next.length - 1] = { ...last, text: last.text + chunk };
        return next;
      });
      queueMicrotask(scrollToBottom);
      return;
    }
    if (ev.type === 'acp/agentThoughtChunk') {
      const chunk = typeof p.text === 'string' ? p.text : '';
      setStreaming(true);
      setTurns((prev) => {
        const next = ensureAssistantTurn(prev).slice();
        const last = next[next.length - 1];
        next[next.length - 1] = { ...last, thought: (last.thought ?? '') + chunk };
        return next;
      });
      return;
    }
    if (ev.type === 'acp/toolCall') {
      const callId = typeof p.toolCallId === 'string' ? p.toolCallId : String(p.id ?? Date.now());
      const callTitle = typeof p.title === 'string' ? p.title : typeof p.kind === 'string' ? p.kind : 'tool';
      const kind = typeof p.kind === 'string' ? p.kind : undefined;
      const status = typeof p.status === 'string' ? p.status : undefined;
      const rawInput = 'rawInput' in p ? p.rawInput : undefined;
      const rawOutput = 'rawOutput' in p ? p.rawOutput : undefined;
      const locations = Array.isArray(p.locations)
        ? (p.locations as Array<{ path: string; line?: number | null }>)
        : undefined;
      const diff =
        p.diff && typeof p.diff === 'object'
          ? (p.diff as { path: string; oldText?: string | null; newText: string })
          : undefined;
      setStreaming(true);
      setTurns((prev) => {
        const next = ensureAssistantTurn(prev).slice();
        const last = next[next.length - 1];
        const calls: ChatToolCall[] = (last.toolCalls ?? []).slice();
        const idx = calls.findIndex((c) => c.id === callId);
        const merged: ChatToolCall = {
          ...(idx >= 0 ? calls[idx] : { id: callId, title: callTitle }),
          id: callId,
          title: callTitle,
          ...(kind !== undefined ? { kind } : {}),
          ...(status !== undefined ? { status } : {}),
          ...(rawInput !== undefined ? { rawInput } : {}),
          ...(rawOutput !== undefined ? { rawOutput } : {}),
          ...(locations !== undefined ? { locations } : {}),
          ...(diff !== undefined ? { diff } : {}),
        };
        if (idx >= 0) {
          calls[idx] = merged;
        } else {
          calls.push(merged);
        }
        next[next.length - 1] = { ...last, toolCalls: calls };
        return next;
      });
      queueMicrotask(scrollToBottom);
      return;
    }
    if (ev.type === 'acp/turnFinished') {
      setStreaming(false);
      setTurns((prev) =>
        prev.map((t, idx) => (idx === prev.length - 1 && t.isStreaming ? { ...t, isStreaming: false } : t))
      );
      return;
    }
    if (ev.type === 'acp/error') {
      const message = typeof p.message === 'string' ? p.message : 'Agent error';
      setStreaming(false);
      setTurns((prev) => {
        const next = ensureAssistantTurn(prev).slice();
        const last = next[next.length - 1];
        next[next.length - 1] = { ...last, error: message, isStreaming: false };
        return next;
      });
    }
  };

  const initWorkspace = async (cwd: string, agent: AgentId) => {
    if (!cwd) return;
    setLoading(true);
    try {
      const res = await wsClient.request<{
        sessions: ChatSessionSummary[];
        sessionConfig: SessionConfigState;
        slashCommands: SlashCommandItem[];
      }>('workspace/init', { cwd, agentId: agent });
      setSessions(res.sessions ?? []);
      setSessionConfig(res.sessionConfig ?? null);
      setSlashCommands(res.slashCommands ?? []);
      wsClient.subscribe(cwd, agent, activeSessionId());
      void props.onRefreshWorkspaces();
    } catch (err) {
      props.onNotify(`Init failed: ${err instanceof Error ? err.message : String(err)}`, true);
    } finally {
      setLoading(false);
    }
  };

  const loadSession = async (sessionId: string) => {
    const cwd = selectedCwd();
    if (!cwd) return;
    setActiveSessionId(sessionId);
    setMobileShowChat(true);
    props.onRouteSync(cwd, agentId(), sessionId);
    setLoading(true);
    try {
      const res = await wsClient.request<{
        session: ChatSessionSummary;
        sessionConfig: SessionConfigState;
        slashCommands: SlashCommandItem[];
      }>('sessions/load', { cwd, agentId: agentId(), sessionId });
      setTurns((res.session?.turns ?? []).map((t) => ({ ...t, isStreaming: false })));
      setSessionConfig(res.sessionConfig ?? null);
      setSlashCommands(res.slashCommands ?? []);
      wsClient.subscribe(cwd, agentId(), sessionId);
      queueMicrotask(scrollToBottom);
    } catch (err) {
      props.onNotify(`Load session failed: ${err instanceof Error ? err.message : String(err)}`, true);
    } finally {
      setLoading(false);
    }
  };

  const createNewChat = async () => {
    const cwd = selectedCwd();
    if (!cwd) {
      props.onNotify('Select or add a workspace path first', true);
      return;
    }
    setLoading(true);
    try {
      const res = await wsClient.request<{
        session: ChatSessionSummary;
        sessionConfig: SessionConfigState;
        slashCommands: SlashCommandItem[];
      }>('sessions/create', { cwd, agentId: agentId() });
      setActiveSessionId(res.session.id);
      setTurns([]);
      setSessionConfig(res.sessionConfig ?? null);
      setSlashCommands(res.slashCommands ?? []);
      setMobileShowChat(true);
      wsClient.subscribe(cwd, agentId(), res.session.id);
      props.onRouteSync(cwd, agentId(), res.session.id);
      props.onNotify('New chat created');
    } catch (err) {
      props.onNotify(`Create failed: ${err instanceof Error ? err.message : String(err)}`, true);
    } finally {
      setLoading(false);
    }
  };

  const handleModelChange = async (value: string) => {
    const cwd = selectedCwd();
    const sid = activeSessionId();
    const opt = modelOption();
    if (!cwd || !sid || !opt) return;
    try {
      const res = await wsClient.request<{ sessionConfig: SessionConfigState }>('config/setOption', {
        cwd,
        agentId: agentId(),
        sessionId: sid,
        configId: opt.id,
        value,
      });
      setSessionConfig(res.sessionConfig);
      props.onNotify('Model updated');
    } catch (err) {
      props.onNotify(`Model switch failed: ${err instanceof Error ? err.message : String(err)}`, true);
    }
  };

  const applySlashCommand = (item: SlashCommandItem) => {
    const current = draft();
    const replaced = current.replace(/(?:^|\s)\/([^\s]*)$/, (m) => {
      const prefix = m.startsWith(' ') ? ' ' : '';
      return `${prefix}/${item.name} `;
    });
    setDraft(replaced);
    if (item.kind === 'skill' && item.filePath) {
      setSelectedSkills((prev) =>
        prev.some((s) => s.name === item.name)
          ? prev
          : [...prev, { name: item.name, filePath: item.filePath!, description: item.description }]
      );
    }
    textareaRef?.focus();
  };

  const handleFilePicked = async (ev: Event) => {
    const input = ev.currentTarget as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = '';
    for (const file of files) {
      if (file.type.startsWith('image/')) {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result ?? ''));
          reader.onerror = () => reject(new Error('Failed to read image'));
          reader.readAsDataURL(file);
        });
        const commaIdx = dataUrl.indexOf(',');
        const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
        setAttachments((prev) => [
          ...prev,
          {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            name: file.name,
            mimeType: file.type || 'image/png',
            kind: 'image',
            data: base64,
          },
        ]);
      } else {
        const text = await file.text();
        setAttachments((prev) => [
          ...prev,
          {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            name: file.name,
            mimeType: file.type || 'text/plain',
            kind: 'text',
            data: text,
          },
        ]);
      }
    }
  };

  const sendMessage = async () => {
    const cwd = selectedCwd();
    const sid = activeSessionId();
    const text = draft().trim();
    const pendingAttachments = attachments();
    if (!cwd || !sid || (!text && pendingAttachments.length === 0)) {
      return;
    }
    const skills = selectedSkills();
    let promptPayload: string | unknown[] = text;
    if (pendingAttachments.length > 0) {
      const blocks: unknown[] = [];
      for (const att of pendingAttachments) {
        if (att.kind === 'image') {
          blocks.push({ type: 'image', mimeType: att.mimeType, data: att.data });
        } else {
          blocks.push({ type: 'text', text: `\n[Attached file: ${att.name}]\n${att.data}\n` });
        }
      }
      if (text) blocks.push({ type: 'text', text });
      promptPayload = blocks;
    }
    const displayPrompt =
      text || pendingAttachments.map((a) => `[${a.kind === 'image' ? 'Image' : 'File'}: ${a.name}]`).join(' ');

    setDraft('');
    if (textareaRef) textareaRef.style.height = 'auto';
    setAttachments([]);
    setSelectedSkills([]);
    setStreaming(true);
    setTurns((prev) => [
      ...prev,
      {
        id: `local-${Date.now()}`,
        role: 'user',
        text: displayPrompt,
        timestamp: Date.now(),
        skillRefs: skills.length > 0 ? skills : undefined,
      },
    ]);
    queueMicrotask(scrollToBottom);

    try {
      await wsClient.request('prompt/send', {
        cwd,
        agentId: agentId(),
        sessionId: sid,
        prompt: promptPayload,
        displayPrompt,
        ...(skills.length > 0 ? { skillRefs: skills } : {}),
      });
    } catch (err) {
      setStreaming(false);
      props.onNotify(`Send failed: ${err instanceof Error ? err.message : String(err)}`, true);
    }
  };

  const stopGeneration = async () => {
    const cwd = selectedCwd();
    const sid = activeSessionId();
    if (!cwd || !sid) return;
    try {
      await wsClient.request('prompt/cancel', { cwd, agentId: agentId(), sessionId: sid });
      setStreaming(false);
    } catch (err) {
      props.onNotify(`Cancel failed: ${err instanceof Error ? err.message : String(err)}`, true);
    }
  };

  const addQuickWorkspace = async (ev: Event) => {
    ev.preventDefault();
    const cwd = quickPath().trim();
    if (!cwd) return;
    try {
      const res = await fetch('/api/workspaces', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cwd }),
      });
      const body = (await res.json()) as { error?: string; workspace?: { cwd: string } };
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      setQuickPath('');
      setShowAddPath(false);
      await props.onRefreshWorkspaces();
      if (body.workspace?.cwd) {
        setSelectedCwd(body.workspace.cwd);
        setActiveSessionId(null);
        setTurns([]);
        void initWorkspace(body.workspace.cwd, agentId());
      }
      props.onNotify('Workspace added');
    } catch (err) {
      props.onNotify(err instanceof Error ? err.message : String(err), true);
    }
  };

  createEffect(() => {
    if (!selectedCwd() && props.workspaces.length > 0) {
      const first = props.workspaces[0].cwd;
      setSelectedCwd(first);
      void initWorkspace(first, agentId());
    }
  });

  onMount(() => {
    wsClient.connect();
    const offEvent = wsClient.onEvent(handleWsEvent);
    const offStatus = wsClient.onStatus(setWsConnected);
    if (props.initialWorkspace) {
      void initWorkspace(props.initialWorkspace, agentId()).then(() => {
        if (props.initialSessionId) {
          void loadSession(props.initialSessionId);
        }
      });
    }
    onCleanup(() => {
      offEvent();
      offStatus();
    });
  });

  return (
    <div {...stylex.props(styles.root)}>
      <aside {...stylex.props(styles.sidebar, mobileShowChat() && styles.mobileHidden)}>
        <div {...stylex.props(styles.wsRow)}>
          <select
            {...stylex.props(styles.select)}
            aria-label="Workspace"
            value={selectedCwd()}
            onChange={(ev) => {
              const nextCwd = ev.currentTarget.value;
              setSelectedCwd(nextCwd);
              setActiveSessionId(null);
              setTurns([]);
              props.onRouteSync(nextCwd, agentId(), undefined);
              void initWorkspace(nextCwd, agentId());
            }}
          >
            <Show when={props.workspaces.length === 0}>
              <option value="">No workspaces yet</option>
            </Show>
            <For each={props.workspaces}>{(ws) => <option value={ws.cwd}>{ws.name}</option>}</For>
          </select>
          <button
            {...stylex.props(styles.smallIconBtn)}
            type="button"
            title="Add workspace path"
            aria-label="Add workspace path"
            onClick={() => setShowAddPath(!showAddPath())}
          >
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M2 4.5a1.5 1.5 0 0 1 1.5-1.5h3l1.5 1.5h4.5A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5v-7Z" />
              <path d="M8 7.2v3.6M6.2 9h3.6" />
            </svg>
          </button>
        </div>

        <Show when={showAddPath()}>
          <form onSubmit={(ev) => void addQuickWorkspace(ev)}>
            <input
              {...stylex.props(styles.addPathInput)}
              type="text"
              placeholder="/path/to/repo (Enter)"
              autocapitalize="none"
              autocorrect="off"
              value={quickPath()}
              onInput={(ev) => setQuickPath(ev.currentTarget.value)}
            />
          </form>
        </Show>

        <div {...stylex.props(styles.segControl)}>
          <For each={['agy', 'pi'] as AgentId[]}>
            {(id) => (
              <button
                {...stylex.props(styles.segBtn, agentId() === id && styles.segBtnActive)}
                type="button"
                onClick={() => {
                  setAgentId(id);
                  setActiveSessionId(null);
                  setTurns([]);
                  props.onRouteSync(selectedCwd() || undefined, id, undefined);
                  if (selectedCwd()) void initWorkspace(selectedCwd(), id);
                }}
              >
                {id.toUpperCase()}
              </button>
            )}
          </For>
        </div>

        <button
          {...stylex.props(styles.newBtn)}
          type="button"
          disabled={loading() || !selectedCwd()}
          onClick={() => void createNewChat()}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
            <path d="M8 3.2v9.6M3.2 8h9.6" />
          </svg>
          <span>New chat</span>
        </button>

        <div {...stylex.props(styles.sectionLabel)}>Recent</div>

        <div {...stylex.props(styles.sessionList)}>
          <For each={sessions()} fallback={<p {...stylex.props(styles.emptyDesc)}>No sessions yet.</p>}>
            {(s) => (
              <button
                {...stylex.props(styles.sessionItem, activeSessionId() === s.id && styles.sessionItemActive)}
                type="button"
                onClick={() => void loadSession(s.id)}
              >
                <span {...stylex.props(styles.sessionTitle)}>{s.title || 'Untitled chat'}</span>
                <span {...stylex.props(styles.sessionMeta)}>
                  {s.updatedAt ? fmtAgo(s.updatedAt) : '—'}
                </span>
              </button>
            )}
          </For>
        </div>
      </aside>

      <section {...stylex.props(styles.main, !mobileShowChat() && styles.mobileHidden)}>
        <div {...stylex.props(styles.mainHeader)}>
          <div {...stylex.props(styles.headerLeft)}>
            <button
              {...stylex.props(styles.backBtn)}
              type="button"
              aria-label="Back to chats"
              onClick={() => setMobileShowChat(false)}
            >
              <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M10 3.5 5.5 8 10 12.5" />
              </svg>
            </button>
            <div {...stylex.props(styles.titleGroup)}>
              <span {...stylex.props(styles.chatTitle)}>
                {activeSession()?.title || (activeSessionId() ? 'New chat' : activeWorkspaceName() || 'Chats')}
              </span>
              <Show when={activeWorkspaceName()}>
                <span {...stylex.props(styles.chatSub)}>
                  {activeWorkspaceName()} · {agentId()}
                </span>
              </Show>
            </div>
          </div>
          <Show when={activeSessionId() ? modelOption() : null}>
            {(opt) => (
              <select
                {...stylex.props(styles.modelSelect)}
                aria-label="Model"
                value={opt().currentValue ?? ''}
                onChange={(ev) => void handleModelChange(ev.currentTarget.value)}
              >
                <For each={opt().options ?? []}>
                  {(choice) => <option value={choice.value}>{choice.name}</option>}
                </For>
              </select>
            )}
          </Show>
        </div>

        <Show
          when={activeSessionId() && turns().length > 0}
          fallback={
            <div ref={timelineRef} {...stylex.props(styles.timeline)}>
              <Show
                when={activeSessionId()}
                fallback={
                  <div {...stylex.props(styles.emptyWrap)}>
                    <div {...stylex.props(styles.emptyIcon)}>
                      <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <path d="M3 3.5h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H6.5L3 14v-2.5H3a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1Z" />
                      </svg>
                    </div>
                    <div {...stylex.props(styles.emptyTitle)}>Start a conversation</div>
                    <div {...stylex.props(styles.emptyDesc)}>
                      Select an existing session or start a new chat in {activeWorkspaceName() || 'your workspace'}.
                    </div>
                  </div>
                }
              >
                <div {...stylex.props(styles.emptyWrap)}>
                  <div {...stylex.props(styles.emptyDesc)}>
                    {loading()
                      ? 'Loading conversation…'
                      : wsConnected()
                        ? 'Send a message or type / to use a skill.'
                        : 'Connecting to daemon…'}
                  </div>
                </div>
              </Show>
            </div>
          }
        >
          <ChatHostProvider host={{ workspaceName: () => activeWorkspaceName() || null }}>
            <ChatTimeline
              turns={turns().map(
                (t): SharedChatTurn => ({
                  id: t.id,
                  role: t.role,
                  text: t.text,
                  thought: t.thought,
                  skillRefs: t.skillRefs,
                  error: t.error,
                  isStreaming: t.isStreaming,
                  createdAt: t.timestamp,
                  toolCalls: t.toolCalls?.map((tc) => ({
                    toolCallId: tc.id,
                    title: tc.title,
                    kind: tc.kind,
                    status: tc.status,
                    rawInput: tc.rawInput,
                    rawOutput: tc.rawOutput ?? tc.output,
                    locations: tc.locations,
                    diff: tc.diff,
                  })),
                })
              )}
              isStreaming={streaming()}
              workspaceRoot={selectedCwd() || null}
              slashItems={slashCommands().map((s) => ({
                ...s,
                kind: s.kind ?? 'command',
                description: s.description ?? '',
              }))}
              toolCallsDefaultState="collapsed"
              thoughtDefaultState="collapsed"
              onQuote={(quoteText) => {
                setDraft((prev) => (prev ? `${prev}\n> ${quoteText}` : `> ${quoteText}\n`));
              }}
              onEditPrompt={(nextDraft) => {
                setDraft(nextDraft);
              }}
              onRetryPrompt={(promptText) => {
                setDraft(promptText);
              }}
              onAnswerQuestion={(answerText) => {
                setDraft(answerText);
              }}
            />
          </ChatHostProvider>
        </Show>

        <Show when={activeSessionId()}>
          <div {...stylex.props(styles.composerOuter)}>
            <Show when={filteredSlashCommands().length > 0}>
              <div {...stylex.props(styles.slashMenu)} role="listbox">
                <For each={filteredSlashCommands()}>
                  {(item) => (
                    <button
                      {...stylex.props(styles.slashItem)}
                      type="button"
                      onClick={() => applySlashCommand(item)}
                    >
                      <span {...stylex.props(styles.slashHead)}>
                        <span {...stylex.props(styles.slashName)}>/{item.name}</span>
                        <Show when={item.kind === 'skill'}>
                          <span {...stylex.props(styles.slashKind)}>skill</span>
                        </Show>
                      </span>
                      <Show when={item.description}>
                        <span {...stylex.props(styles.slashDesc)}>{item.description}</span>
                      </Show>
                    </button>
                  )}
                </For>
              </div>
            </Show>

            <div {...stylex.props(styles.composerCard)}>
              <Show when={attachments().length > 0}>
                <div {...stylex.props(styles.attachRow)}>
                  <For each={attachments()}>
                    {(att) => (
                      <span {...stylex.props(styles.attachChip)}>
                        <span>{att.name}</span>
                        <button
                          {...stylex.props(styles.attachRemove)}
                          type="button"
                          aria-label={`Remove ${att.name}`}
                          onClick={() => setAttachments((prev) => prev.filter((a) => a.id !== att.id))}
                        >
                          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
                            <path d="M4 4l8 8M12 4l-8 8" />
                          </svg>
                        </button>
                      </span>
                    )}
                  </For>
                </div>
              </Show>

              <div {...stylex.props(styles.composerRow)}>
                <input
                  ref={fileInputRef}
                  {...stylex.props(styles.hiddenInput)}
                  type="file"
                  multiple
                  onChange={(ev) => void handleFilePicked(ev)}
                />
                <button
                  {...stylex.props(styles.attachBtn)}
                  type="button"
                  title="Attach image or file"
                  aria-label="Attach image or file"
                  onClick={() => fileInputRef?.click()}
                >
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M13 7.5 7.7 12.8a3 3 0 0 1-4.2-4.2L9.2 2.9a2 2 0 1 1 2.8 2.8L6.3 11.4a1 1 0 1 1-1.4-1.4L10 5" />
                  </svg>
                </button>
                <textarea
                  ref={textareaRef}
                  {...stylex.props(styles.textarea)}
                  rows={1}
                  placeholder="Message or /command…"
                  enterkeyhint="send"
                  value={draft()}
                  onInput={(ev) => {
                    setDraft(ev.currentTarget.value);
                    autoResizeTextarea();
                  }}
                  onKeyDown={(ev) => {
                    if (ev.key === 'Enter' && !ev.shiftKey) {
                      ev.preventDefault();
                      void sendMessage();
                    }
                  }}
                />
                <Show
                  when={streaming()}
                  fallback={
                    <button
                      {...stylex.props(styles.sendBtn)}
                      type="button"
                      aria-label="Send message"
                      disabled={!draft().trim() && attachments().length === 0}
                      onClick={() => void sendMessage()}
                    >
                      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <path d="M8 12.5V3.5M4 7.5l4-4 4 4" />
                      </svg>
                    </button>
                  }
                >
                  <button
                    {...stylex.props(styles.sendBtn, styles.stopBtn)}
                    type="button"
                    aria-label="Stop generation"
                    onClick={() => void stopGeneration()}
                  >
                    <svg width="11" height="11" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
                      <rect x="2" y="2" width="8" height="8" rx="1.8" />
                    </svg>
                  </button>
                </Show>
              </div>
            </div>
          </div>
        </Show>
      </section>
    </div>
  );
}
