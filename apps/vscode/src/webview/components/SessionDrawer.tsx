import * as stylex from '@stylexjs/stylex';
import { createMemo, createSignal, For, onCleanup, onMount, Show } from 'solid-js';
import type { ChatSessionState } from '../types';
import { CloseIcon, SearchIcon } from './Icons';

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
    fontSize: '11px',
    color: 'var(--vscode-descriptionForeground, #71717a)',
  },
});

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
  activeSessionId: string | null;
  triggerRef?: HTMLElement;
  onSelect: (sessionId: string) => void;
  onDelete: (sessionId: string) => void;
  onClose: () => void;
}) {
  let popoverRef: HTMLDivElement | undefined;
  let searchInputRef: HTMLInputElement | undefined;
  const [query, setQuery] = createSignal('');
  const [confirmDeleteId, setConfirmDeleteId] = createSignal<string | null>(null);

  const filteredSessions = createMemo(() => {
    const q = query().trim().toLowerCase();
    if (!q) {
      return props.sessions;
    }
    return props.sessions.filter((s) => s.title.toLowerCase().includes(q));
  });

  onMount(() => {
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
    onCleanup(() => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    });
  });

  return (
    <div ref={popoverRef} role="menu" aria-label="Session history" {...stylex.props(styles.popover)}>
      <div {...stylex.props(styles.searchWrap)}>
        <SearchIcon size={12} />
        <input
          ref={searchInputRef}
          type="text"
          value={query()}
          placeholder="Search sessions..."
          aria-label="Search sessions"
          {...stylex.props(styles.searchInput)}
          onInput={(e) => {
            setQuery(e.currentTarget.value);
            setConfirmDeleteId(null);
          }}
        />
        <Show when={query().length > 0}>
          <button
            type="button"
            aria-label="Clear search"
            {...stylex.props(styles.deleteBtn)}
            onClick={() => setQuery('')}
          >
            <CloseIcon size={10} />
          </button>
        </Show>
      </div>

      <div {...stylex.props(styles.list)}>
        <Show
          when={filteredSessions().length > 0}
          fallback={
            <div {...stylex.props(styles.empty)}>
              {props.sessions.length === 0
                ? 'No sessions found for this workspace.'
                : 'No matching sessions.'}
            </div>
          }
        >
          <For each={filteredSessions()}>
            {(session) => {
              const isRunning = () => {
                const last = session.turns[session.turns.length - 1];
                return Boolean(last && last.role === 'assistant' && last.isStreaming);
              };
              return (
                <div
                  {...stylex.props(
                    styles.row,
                    session.id === props.activeSessionId && styles.rowActive
                  )}
                >
                  <button
                    type="button"
                    role="menuitem"
                    {...stylex.props(styles.rowMainBtn)}
                    onClick={() => props.onSelect(session.id)}
                  >
                    <div {...stylex.props(styles.titleRow)}>
                      <Show when={isRunning()}>
                        <span {...stylex.props(styles.runningDot)} title="Generating reply" />
                      </Show>
                      <span {...stylex.props(styles.title)}>{session.title}</span>
                    </div>
                    <span {...stylex.props(styles.meta)}>
                      {isRunning()
                        ? `Running · ${formatUpdatedAt(session.updatedAt)}`
                        : session.turns.length > 0
                          ? `${session.turns.length} msgs · ${formatUpdatedAt(session.updatedAt)}`
                          : formatUpdatedAt(session.updatedAt)}
                    </span>
                  </button>
                  <button
                    type="button"
                    title={confirmDeleteId() === session.id ? 'Click again to delete' : 'Delete session'}
                    aria-label={`Delete session ${session.title}`}
                    {...stylex.props(
                      styles.deleteBtn,
                      confirmDeleteId() === session.id && styles.deleteBtnConfirm
                    )}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (confirmDeleteId() === session.id) {
                        setConfirmDeleteId(null);
                        props.onDelete(session.id);
                      } else {
                        setConfirmDeleteId(session.id);
                      }
                    }}
                  >
                    <Show when={confirmDeleteId() === session.id} fallback={<CloseIcon size={11} />}>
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
