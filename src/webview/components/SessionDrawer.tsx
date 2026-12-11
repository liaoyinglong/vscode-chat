import * as stylex from '@stylexjs/stylex';
import { For, Show } from 'solid-js';
import type { ChatSessionState } from '../types';

const styles = stylex.create({
  drawer: {
    borderBottom: '1px solid var(--vscode-panel-border, #27272a)',
    backgroundColor: 'var(--vscode-sideBarSectionHeader-background, rgba(128,128,128,0.08))',
    maxHeight: '220px',
    overflowY: 'auto',
    padding: '8px 12px',
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
  },
  empty: {
    fontSize: '12px',
    color: 'var(--vscode-descriptionForeground, #a1a1aa)',
    padding: '4px 0',
  },
  row: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    padding: '5px 8px',
    borderRadius: '6px',
    cursor: 'pointer',
    border: '1px solid transparent',
  },
  rowActive: {
    backgroundColor: 'var(--vscode-list-activeSelectionBackground, rgba(37,99,235,0.22))',
    borderColor: 'var(--vscode-focusBorder, #3b82f6)',
  },
  info: {
    display: 'flex',
    flexDirection: 'column',
    minWidth: 0,
    flex: 1,
  },
  title: {
    fontSize: '12px',
    fontWeight: 500,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  meta: {
    fontSize: '10px',
    color: 'var(--vscode-descriptionForeground, #a1a1aa)',
  },
  deleteBtn: {
    border: 'none',
    backgroundColor: 'transparent',
    color: 'var(--vscode-descriptionForeground, #a1a1aa)',
    cursor: 'pointer',
    fontSize: '11px',
    padding: '2px 6px',
    borderRadius: '4px',
  },
});

export function SessionDrawer(props: {
  sessions: ChatSessionState[];
  activeSessionId: string | null;
  onSelect: (sessionId: string) => void;
  onDelete: (sessionId: string) => void;
}) {
  return (
    <div {...stylex.props(styles.drawer)}>
      <Show
        when={props.sessions.length > 0}
        fallback={<div {...stylex.props(styles.empty)}>No saved sessions yet.</div>}
      >
        <For each={props.sessions}>
          {(session) => {
            const isActive = () => session.id === props.activeSessionId;
            return (
              <div
                {...stylex.props(styles.row, isActive() && styles.rowActive)}
                onClick={() => props.onSelect(session.id)}
              >
                <div {...stylex.props(styles.info)}>
                  <span {...stylex.props(styles.title)}>{session.title}</span>
                  <span {...stylex.props(styles.meta)}>
                    {session.turns.length} msgs · {new Date(session.updatedAt).toLocaleTimeString()}
                  </span>
                </div>
                <button
                  type="button"
                  {...stylex.props(styles.deleteBtn)}
                  onClick={(e) => {
                    e.stopPropagation();
                    props.onDelete(session.id);
                  }}
                >
                  Delete
                </button>
              </div>
            );
          }}
        </For>
      </Show>
    </div>
  );
}
