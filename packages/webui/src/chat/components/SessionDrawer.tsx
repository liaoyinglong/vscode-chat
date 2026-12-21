import * as stylex from '@stylexjs/stylex';
import type { AgentDescriptor, AgentId, HistorySessionSummary } from '@vscode-chat/shared/protocol';
import { createMemo, createSignal, For, onCleanup, onSettled, Show } from 'solid-js';
import type { ChatSessionState } from '../types';
import { copySessionReadPrompt } from '../utils/sessionCopy';
import { CheckIcon, CloseIcon, CopyIcon, SearchIcon } from './Icons';

const styles = stylex.create({
  popover: {
    position: 'absolute',
    top: '40px',
    right: '10px',
    width: 'min(320px, calc(100% - 20px))',
    maxHeight: 'min(360px, calc(100vh - 60px))',
    zIndex: 50,
    borderRadius: '10px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 16%, transparent)',
    backgroundColor: 'var(--vscode-editorWidget-background, var(--vscode-editor-background, #1e1e22))',
    boxShadow: '0 10px 28px rgba(0, 0, 0, 0.22)',
    padding: '6px',
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
  },
  searchWrap: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    padding: '4px 8px',
    borderRadius: '7px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 14%, transparent)',
    backgroundColor: 'var(--vscode-input-background, rgba(128, 128, 128, 0.08))',
    color: 'var(--vscode-descriptionForeground, #71717a)',
    flexShrink: 0,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    borderWidth: 0,
    borderStyle: 'none',
    outline: 'none',
    backgroundColor: 'transparent',
    color: 'var(--vscode-input-foreground, var(--vscode-foreground, #e4e4e7))',
    fontSize: '12px',
    padding: 0,
  },
  list: {
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
    overflowY: 'auto',
    minHeight: 0,
  },
  empty: {
    fontSize: '12px',
    color: 'var(--vscode-descriptionForeground, #71717a)',
    padding: '8px 10px',
  },
  row: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '6px',
    width: '100%',
    padding: '4px 6px',
    borderRadius: '7px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'transparent',
    backgroundColor: {
      default: 'transparent',
      ':hover': 'color-mix(in srgb, var(--vscode-foreground, #888) 9%, transparent)',
    },
    transition: 'background-color 120ms ease',
  },
  rowMainBtn: {
    flex: 1,
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
    textAlign: 'left',
    padding: '2px',
    borderWidth: 0,
    borderStyle: 'none',
    backgroundColor: 'transparent',
    color: 'inherit',
    cursor: 'pointer',
    gap: '2px',
  },
  deleteBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: '22px',
    height: '22px',
    padding: '0 4px',
    borderRadius: '5px',
    borderWidth: 0,
    borderStyle: 'none',
    backgroundColor: {
      default: 'transparent',
      ':hover': 'color-mix(in srgb, var(--vscode-errorForeground, #ef4444) 16%, transparent)',
    },
    color: {
      default: 'var(--vscode-descriptionForeground, #71717a)',
      ':hover': 'var(--vscode-errorForeground, #ef4444)',
    },
    fontSize: '11px',
    cursor: 'pointer',
    flexShrink: 0,
  },
  deleteBtnConfirm: {
    backgroundColor: 'color-mix(in srgb, var(--vscode-errorForeground, #ef4444) 18%, transparent)',
    color: 'var(--vscode-errorForeground, #ef4444)',
    fontWeight: 500,
    padding: '0 6px',
  },
  copyBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: '22px',
    height: '22px',
    padding: '0 4px',
    borderRadius: '5px',
    borderWidth: 0,
    borderStyle: 'none',
    backgroundColor: {
      default: 'transparent',
      ':hover': 'color-mix(in srgb, var(--vscode-foreground, #888) 14%, transparent)',
    },
    color: {
      default: 'var(--vscode-descriptionForeground, #71717a)',
      ':hover': 'var(--vscode-foreground, #e4e4e7)',
    },
    cursor: 'pointer',
    flexShrink: 0,
  },
  copyBtnDone: {
    color: 'var(--vscode-testing-iconPassed, #22c55e)',
  },
  rowActive: {
    backgroundColor: 'var(--vscode-list-activeSelectionBackground, rgba(59, 130, 246, 0.16))',
    borderColor: 'var(--vscode-focusBorder, #3b82f6)',
  },
  info: {
    display: 'flex',
    flexDirection: 'column',
    minWidth: 0,
    flex: 1,
    gap: '2px',
  },
  titleRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    minWidth: 0,
  },
  runningDot: {
    width: '6px',
    height: '6px',
    borderRadius: '999px',
    backgroundColor: 'var(--vscode-textLink-foreground, #3b82f6)',
    flexShrink: 0,
  },
  title: {
    fontSize: '12px',
    fontWeight: 500,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  meta: {
    display: 'flex',
    alignItems: 'center',
    gap: '5px',
    fontSize: '11px',
    color: 'var(--vscode-descriptionForeground, #71717a)',
  },
  agentTag: {
    fontSize: '10px',
    fontWeight: 500,
    padding: '0 5px',
    borderRadius: '4px',
    backgroundColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 11%, transparent)',
    color: 'var(--vscode-foreground, #e4e4e7)',
    lineHeight: '15px',
    flexShrink: 0,
  },
});

interface DrawerSessionItem {
  id: string;
  agentId?: AgentId;
  title: string;
  updatedAt: number;
  turnCount: number;
  isRunning: boolean;
}

function itemKey(item: DrawerSessionItem): string {
  return item.agentId ? `${item.agentId}:${item.id}` : item.id;
}

function formatUpdatedAt(timestamp: number): string {
  const date = new Date(timestamp);
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export function SessionDrawer(props: {
  sessions: ChatSessionState[];
  historySessions?: HistorySessionSummary[];
  currentAgentId?: AgentId;
  availableAgents?: AgentDescriptor[];
  activeSessionId: string | null;
  triggerRef?: HTMLElement;
  onSelect: (sessionId: string, agentId?: AgentId) => void;
  onDelete: (sessionId: string, agentId?: AgentId) => void;
  onClose: () => void;
}) {
  let popoverRef: HTMLDivElement | undefined;
  let searchInputRef: HTMLInputElement | undefined;
  const [query, setQuery] = createSignal('');
  const [confirmDeleteKey, setConfirmDeleteKey] = createSignal<string | null>(null);
  const [copiedKey, setCopiedKey] = createSignal<string | null>(null);
  let copyTimer: number | undefined;

  onCleanup(() => {
    if (copyTimer !== undefined) {
      window.clearTimeout(copyTimer);
    }
  });

  const agentLabel = (agentId?: AgentId): string | undefined => {
    if (!agentId) return undefined;
    const found = props.availableAgents?.find((a) => a.id === agentId);
    return found?.name ?? agentId;
  };

  const mergedSessions = createMemo<DrawerSessionItem[]>(() => {
    const liveById = new Map(props.sessions.map((s) => [s.id, s]));
    const isSessionRunning = (s: ChatSessionState): boolean => {
      const last = s.turns[s.turns.length - 1];
      return Boolean(last && last.role === 'assistant' && last.isStreaming);
    };

    if (props.historySessions && props.historySessions.length > 0) {
      const items: DrawerSessionItem[] = [];
      const seenActiveIds = new Set<string>();
      for (const h of props.historySessions) {
        const live = h.agentId === props.currentAgentId ? liveById.get(h.sessionId) : undefined;
        if (live) {
          seenActiveIds.add(live.id);
          items.push({
            id: live.id,
            agentId: h.agentId,
            title: live.title || h.title || 'New Thread',
            updatedAt: Math.max(live.updatedAt, h.updatedAt),
            turnCount: live.turns.length > 0 ? live.turns.length : h.turnCount,
            isRunning: isSessionRunning(live),
          });
        } else {
          items.push({
            id: h.sessionId,
            agentId: h.agentId,
            title: h.title || 'New Thread',
            updatedAt: h.updatedAt,
            turnCount: h.turnCount,
            isRunning: false,
          });
        }
      }
      for (const s of props.sessions) {
        if (!seenActiveIds.has(s.id)) {
          items.push({
            id: s.id,
            agentId: props.currentAgentId,
            title: s.title || 'New Thread',
            updatedAt: s.updatedAt,
            turnCount: s.turns.length,
            isRunning: isSessionRunning(s),
          });
        }
      }
      items.sort((a, b) => b.updatedAt - a.updatedAt);
      return items;
    }

    return props.sessions.map((s) => ({
      id: s.id,
      agentId: props.currentAgentId,
      title: s.title,
      updatedAt: s.updatedAt,
      turnCount: s.turns.length,
      isRunning: isSessionRunning(s),
    }));
  });

  const filteredSessions = createMemo(() => {
    const q = query().trim().toLowerCase();
    if (!q) {
      return mergedSessions();
    }
    return mergedSessions().filter((s) => {
      if (s.title.toLowerCase().includes(q)) return true;
      const label = agentLabel(s.agentId)?.toLowerCase();
      return Boolean(label && label.includes(q));
    });
  });

  onSettled(() => {
    searchInputRef?.focus();
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (popoverRef?.contains(target) || props.triggerRef?.contains(target)) {
        return;
      }
      props.onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        props.onClose();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  });

  return (
    <div ref={popoverRef} role="menu" aria-label="Session history" {...stylex.attrs(styles.popover)}>
      <div {...stylex.attrs(styles.searchWrap)}>
        <SearchIcon size={12} />
        <input
          ref={searchInputRef}
          type="text"
          value={query()}
          placeholder="Search sessions..."
          aria-label="Search sessions"
          {...stylex.attrs(styles.searchInput)}
          onInput={(e) => {
            setQuery(e.currentTarget.value);
            setConfirmDeleteKey(null);
          }}
        />
        <Show when={query().length > 0}>
          <button
            type="button"
            aria-label="Clear search"
            {...stylex.attrs(styles.deleteBtn)}
            onClick={() => setQuery('')}
          >
            <CloseIcon size={10} />
          </button>
        </Show>
      </div>

      <div {...stylex.attrs(styles.list)}>
        <Show
          when={filteredSessions().length > 0}
          fallback={
            <div {...stylex.attrs(styles.empty)}>
              {mergedSessions().length === 0
                ? 'No sessions found for this workspace.'
                : 'No matching sessions.'}
            </div>
          }
        >
          <For each={filteredSessions()}>
            {(session) => {
              const key = () => itemKey(session);
              const isActive = () =>
                session.id === props.activeSessionId &&
                (!session.agentId || !props.currentAgentId || session.agentId === props.currentAgentId);
              const label = () => agentLabel(session.agentId);
              return (
                <div
                  {...stylex.attrs(
                    styles.row,
                    isActive() && styles.rowActive
                  )}
                >
                  <button
                    type="button"
                    role="menuitem"
                    {...stylex.attrs(styles.rowMainBtn)}
                    onClick={() => props.onSelect(session.id, session.agentId)}
                  >
                    <div {...stylex.attrs(styles.titleRow)}>
                      <Show when={session.isRunning}>
                        <span {...stylex.attrs(styles.runningDot)} title="Generating reply" />
                      </Show>
                      <span {...stylex.attrs(styles.title)}>{session.title}</span>
                    </div>
                    <span {...stylex.attrs(styles.meta)}>
                      <Show when={label()}>
                        {(text) => <span {...stylex.attrs(styles.agentTag)}>{text()}</span>}
                      </Show>
                      <span>
                        {session.isRunning
                          ? `Running · ${formatUpdatedAt(session.updatedAt)}`
                          : session.turnCount > 0
                            ? `${session.turnCount} msgs · ${formatUpdatedAt(session.updatedAt)}`
                            : formatUpdatedAt(session.updatedAt)}
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    title={
                      copiedKey() === key()
                        ? 'Copied session read prompt'
                        : 'Copy session read prompt for external agent'
                    }
                    aria-label={`Copy session read prompt ${session.title}`}
                    {...stylex.attrs(
                      styles.copyBtn,
                      copiedKey() === key() && styles.copyBtnDone
                    )}
                    onClick={(e) => {
                      e.stopPropagation();
                      const k = key();
                      void copySessionReadPrompt(session.id, session.title).then((ok) => {
                        if (!ok) return;
                        setCopiedKey(k);
                        if (copyTimer !== undefined) {
                          window.clearTimeout(copyTimer);
                        }
                        copyTimer = window.setTimeout(() => {
                          setCopiedKey((cur) => (cur === k ? null : cur));
                        }, 1500);
                      });
                    }}
                  >
                    <Show when={copiedKey() === key()} fallback={<CopyIcon size={11} />}>
                      <CheckIcon size={11} />
                    </Show>
                  </button>
                  <button
                    type="button"
                    title={confirmDeleteKey() === key() ? 'Click again to delete' : 'Delete session'}
                    aria-label={`Delete session ${session.title}`}
                    {...stylex.attrs(
                      styles.deleteBtn,
                      confirmDeleteKey() === key() && styles.deleteBtnConfirm
                    )}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (confirmDeleteKey() === key()) {
                        setConfirmDeleteKey(null);
                        props.onDelete(session.id, session.agentId);
                      } else {
                        setConfirmDeleteKey(key());
                      }
                    }}
                  >
                    <Show when={confirmDeleteKey() === key()} fallback={<CloseIcon size={11} />}>
                      <span>删除</span>
                    </Show>
                  </button>
                </div>
              );
            }}
          </For>
        </Show>
      </div>
    </div>
  );
}
