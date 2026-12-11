import * as stylex from '@stylexjs/stylex';
import { For, Show } from 'solid-js';
import type { ChatSessionState } from '../types';

const styles = stylex.create({
  drawer: {
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: 'var(--vscode-panel-border, rgba(128, 128, 128, 0.18))',
    backgroundColor: 'var(--vscode-sideBarSectionHeader-background, rgba(128, 128, 128, 0.06))',
    maxHeight: '240px',
    overflowY: 'auto',
    padding: '8px 12px',
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
  },
  empty: {
    fontSize: '12px',
    color: 'var(--vscode-descriptionForeground, #71717a)',
    padding: '4px 0',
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
      ':hover': 'rgba(128, 128, 128, 0.08)',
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
  onSelect: (sessionId: string) => void;
}) {
  return (
    <div {...stylex.props(styles.drawer)}>
      <Show
        when={props.sessions.length > 0}
        fallback={<div {...stylex.props(styles.empty)}>No ACP sessions found for this workspace.</div>}
      >
        <For each={props.sessions}>
          {(session) => {
            const isActive = () => session.id === props.activeSessionId;
            return (
              <button
                type="button"
                {...stylex.props(styles.row, isActive() && styles.rowActive)}
                onClick={() => props.onSelect(session.id)}
              >
                <div {...stylex.props(styles.info)}>
                  <span {...stylex.props(styles.title)}>{session.title}</span>
                  <span {...stylex.props(styles.meta)}>
                    {session.turns.length > 0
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
