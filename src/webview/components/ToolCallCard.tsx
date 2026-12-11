import * as stylex from '@stylexjs/stylex';
import { createSignal, For, Show } from 'solid-js';
import type { ToolCallItem } from '../types';
import { postToExtension } from '../vscodeApi';

const styles = stylex.create({
  card: {
    borderRadius: '10px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'var(--vscode-panel-border, rgba(128, 128, 128, 0.18))',
    backgroundColor: 'rgba(128, 128, 128, 0.04)',
    overflow: 'hidden',
    fontSize: '12px',
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    padding: '7px 10px',
    cursor: 'pointer',
  },
  left: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    minWidth: 0,
    flex: 1,
  },
  statusBadge: {
    fontSize: '11px',
    padding: '1px 6px',
    borderRadius: '999px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'var(--vscode-panel-border, rgba(128, 128, 128, 0.22))',
    color: 'var(--vscode-descriptionForeground, #71717a)',
    flexShrink: 0,
  },
  statusCompleted: {
    color: 'var(--vscode-testing-iconPassed, #10b981)',
    borderColor: 'rgba(16, 185, 129, 0.35)',
  },
  statusFailed: {
    color: 'var(--vscode-errorForeground, #ef4444)',
    borderColor: 'rgba(239, 68, 68, 0.35)',
  },
  statusRunning: {
    color: 'var(--vscode-textLink-foreground, #3b82f6)',
    borderColor: 'rgba(59, 130, 246, 0.35)',
  },
  title: {
    fontWeight: 500,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  actions: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    flexShrink: 0,
  },
  actionBtn: {
    padding: '2px 8px',
    borderRadius: '6px',
    borderWidth: 0,
    borderStyle: 'none',
    backgroundColor: {
      default: 'rgba(128, 128, 128, 0.12)',
      ':hover': 'rgba(128, 128, 128, 0.2)',
    },
    color: 'var(--vscode-foreground, #e4e4e7)',
    fontSize: '11px',
    cursor: 'pointer',
  },
  body: {
    borderTopWidth: '1px',
    borderTopStyle: 'solid',
    borderTopColor: 'var(--vscode-panel-border, rgba(128, 128, 128, 0.16))',
    padding: '8px 10px',
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
  },
  locations: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '6px',
  },
  locationLink: {
    borderWidth: 0,
    borderStyle: 'none',
    padding: '2px 6px',
    borderRadius: '4px',
    backgroundColor: 'rgba(96, 165, 250, 0.14)',
    color: 'var(--vscode-textLink-foreground, #60a5fa)',
    fontSize: '11px',
    cursor: 'pointer',
    fontFamily: 'var(--vscode-editor-font-family, monospace)',
  },
  pre: {
    margin: 0,
    padding: '6px 8px',
    borderRadius: '4px',
    backgroundColor: 'var(--vscode-textCodeBlock-background, rgba(0,0,0,0.2))',
    fontFamily: 'var(--vscode-editor-font-family, monospace)',
    fontSize: '11px',
    overflowX: 'auto',
    maxHeight: '220px',
  },
});

function formatJson(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function ToolCallCard(props: { item: ToolCallItem }) {
  const [expanded, setExpanded] = createSignal(false);

  const statusStyle = () => {
    switch (props.item.status) {
      case 'completed':
        return styles.statusCompleted;
      case 'failed':
        return styles.statusFailed;
      case 'in_progress':
      case 'pending':
        return styles.statusRunning;
      default:
        return undefined;
    }
  };

  return (
    <div {...stylex.props(styles.card)}>
      <div
        {...stylex.props(styles.header)}
        onClick={() => setExpanded((prev) => !prev)}
      >
        <div {...stylex.props(styles.left)}>
          <span {...stylex.props(styles.statusBadge, statusStyle())}>
            {props.item.status ?? props.item.kind ?? 'tool'}
          </span>
          <span {...stylex.props(styles.title)}>{props.item.title}</span>
        </div>
        <div {...stylex.props(styles.actions)}>
          <Show when={props.item.diff}>
            {(diff) => (
              <button
                type="button"
                {...stylex.props(styles.actionBtn)}
                onClick={(e) => {
                  e.stopPropagation();
                  postToExtension({
                    type: 'webview/openDiff',
                    payload: {
                      path: diff().path,
                      oldText: diff().oldText,
                      newText: diff().newText,
                      title: `${props.item.title}`,
                    },
                  });
                }}
              >
                Diff
              </button>
            )}
          </Show>
          <span {...stylex.props(styles.statusBadge)}>
            {expanded() ? 'Hide' : 'Details'}
          </span>
        </div>
      </div>

      <Show when={expanded()}>
        <div {...stylex.props(styles.body)}>
          <Show when={props.item.locations && props.item.locations.length > 0}>
            <div {...stylex.props(styles.locations)}>
              <For each={props.item.locations}>
                {(loc) => (
                  <button
                    type="button"
                    {...stylex.props(styles.locationLink)}
                    onClick={() =>
                      postToExtension({
                        type: 'webview/openFile',
                        payload: { path: loc.path, line: loc.line },
                      })
                    }
                  >
                    {loc.path}
                    {loc.line ? `:${loc.line}` : ''}
                  </button>
                )}
              </For>
            </div>
          </Show>
          <Show when={props.item.rawInput !== undefined}>
            <pre {...stylex.props(styles.pre)}>{formatJson(props.item.rawInput)}</pre>
          </Show>
          <Show when={props.item.rawOutput !== undefined}>
            <pre {...stylex.props(styles.pre)}>{formatJson(props.item.rawOutput)}</pre>
          </Show>
        </div>
      </Show>
    </div>
  );
}
