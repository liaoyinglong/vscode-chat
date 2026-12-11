import * as stylex from '@stylexjs/stylex';
import { For, onCleanup, onMount, Show } from 'solid-js';
import type { ChatSessionState } from '../types';

const styles = stylex.create({
  popover: {
    position: 'absolute',
    top: '40px',
    right: '10px',
    width: 'min(300px, calc(100% - 20px))',
    maxHeight: 'min(320px, calc(100vh - 60px))',
    overflowY: 'auto',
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
    gap: '2px',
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
    gap: '8px',
    width: '100%',
    textAlign: 'left',
    padding: '6px 8px',
    borderRadius: '7px',
    cursor: 'pointer',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'transparent',
    backgroundColor: {
      default: 'transparent',
      ':hover': 'color-mix(in srgb, var(--vscode-foreground, #888) 9%, transparent)',
    },
    transition: 'background-color 120ms ease',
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
  onClose: () => void;
}) {
  let popoverRef: HTMLDivElement | undefined;

  onMount(() => {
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
      <Show
        when={props.sessions.length > 0}
        fallback={<div {...stylex.props(styles.empty)}>No ACP sessions found for this workspace.</div>}
      >
        <For each={props.sessions}>
          {(session) => {
            const isActive = () => session.id === props.activeSessionId;
            const isRunning = () => {
              const last = session.turns[session.turns.length - 1];
              return Boolean(last && last.role === 'assistant' && last.isStreaming);
            };
            return (
              <button
                type="button"
                role="menuitem"
                {...stylex.props(styles.row, isActive() && styles.rowActive)}
                onClick={() => props.onSelect(session.id)}
              >
                <div {...stylex.props(styles.info)}>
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
                </div>
              </button>
            );
          }}
        </For>
      </Show>
    </div>
  );
}
