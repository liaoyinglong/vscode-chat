import * as stylex from '@stylexjs/stylex';
import { createEffect, createSignal, For, Show } from 'solid-js';
import type { ToolCallItem } from '../types';
import { postToExtension } from '../vscodeApi';
import { ChevronDownIcon } from './Icons';

const styles = stylex.create({
  group: {
    borderRadius: '10px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 14%, transparent)',
    backgroundColor: 'rgba(128, 128, 128, 0.04)',
    overflow: 'hidden',
    fontSize: '12px',
  },
  groupToggle: {
    width: '100%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    padding: '6px 10px',
    borderWidth: 0,
    borderStyle: 'none',
    backgroundColor: {
      default: 'transparent',
      ':hover': 'color-mix(in srgb, var(--vscode-foreground, #888) 6%, transparent)',
    },
    color: 'var(--vscode-descriptionForeground, #71717a)',
    fontSize: '12px',
    cursor: 'pointer',
    textAlign: 'left',
    transition: 'background-color 120ms ease',
  },
  groupLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: '7px',
    minWidth: 0,
    flex: 1,
  },
  groupDot: {
    width: '6px',
    height: '6px',
    borderRadius: '999px',
    flexShrink: 0,
    backgroundColor: 'var(--vscode-descriptionForeground, #71717a)',
  },
  dotDone: {
    backgroundColor: 'var(--vscode-testing-iconPassed, #10b981)',
  },
  dotRunning: {
    backgroundColor: 'var(--vscode-textLink-foreground, #3b82f6)',
  },
  dotFailed: {
    backgroundColor: 'var(--vscode-errorForeground, #ef4444)',
  },
  groupTitle: {
    color: 'var(--vscode-foreground, #e4e4e7)',
    fontWeight: 500,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  groupMeta: {
    fontSize: '11px',
    color: 'var(--vscode-descriptionForeground, #71717a)',
    whiteSpace: 'nowrap',
    flexShrink: 0,
  },
  groupRight: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    fontSize: '11px',
    flexShrink: 0,
  },
  chevron: {
    display: 'inline-flex',
    alignItems: 'center',
    transition: 'transform 140ms ease',
  },
  chevronOpen: {
    transform: 'rotate(180deg)',
  },
  groupList: {
    borderTopWidth: '1px',
    borderTopStyle: 'solid',
    borderTopColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 12%, transparent)',
    display: 'flex',
    flexDirection: 'column',
  },
  card: {
    borderRadius: '10px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'var(--vscode-panel-border, rgba(128, 128, 128, 0.18))',
    backgroundColor: 'rgba(128, 128, 128, 0.04)',
    overflow: 'hidden',
    fontSize: '12px',
  },
  cardEmbedded: {
    borderRadius: 0,
    borderWidth: 0,
    borderStyle: 'none',
    backgroundColor: 'transparent',
  },
  cardDivider: {
    borderTopWidth: '1px',
    borderTopStyle: 'solid',
    borderTopColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 10%, transparent)',
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    padding: '6px 10px',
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
    borderColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 16%, transparent)',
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
    borderTopColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 12%, transparent)',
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

export function ToolCallCard(props: {
  item: ToolCallItem;
  embedded?: boolean;
  showDivider?: boolean;
}) {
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
    <div
      {...stylex.props(
        styles.card,
        props.embedded && styles.cardEmbedded,
        props.showDivider && styles.cardDivider
      )}
    >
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

export function ToolCallGroup(props: {
  items: ToolCallItem[];
  isStreaming?: boolean;
  defaultExpanded?: boolean;
}) {
  const [open, setOpen] = createSignal(Boolean(props.defaultExpanded));

  createEffect(() => {
    setOpen(Boolean(props.defaultExpanded));
  });

  const runningItem = () =>
    props.items.find((item) => item.status === 'in_progress' || item.status === 'pending');

  const failedCount = () => props.items.filter((item) => item.status === 'failed').length;
  const completedCount = () => props.items.filter((item) => item.status === 'completed').length;
  const diffCount = () => props.items.filter((item) => Boolean(item.diff)).length;

  const dotStyle = () => {
    if (runningItem()) return styles.dotRunning;
    if (failedCount() > 0) return styles.dotFailed;
    if (completedCount() > 0) return styles.dotDone;
    return undefined;
  };

  const summaryTitle = () => {
    const active = runningItem();
    if (active) {
      return `Running ${active.title}`;
    }
    const count = props.items.length;
    return `Used ${count} ${count === 1 ? 'tool' : 'tools'}`;
  };

  const summaryMeta = () => {
    const parts: string[] = [];
    if (runningItem()) {
      parts.push(`${completedCount()}/${props.items.length}`);
    }
    if (failedCount() > 0) {
      parts.push(`${failedCount()} failed`);
    }
    if (diffCount() > 0) {
      parts.push(`${diffCount()} ${diffCount() === 1 ? 'diff' : 'diffs'}`);
    }
    return parts.join(' · ');
  };

  return (
    <div {...stylex.props(styles.group)}>
      <button
        type="button"
        aria-expanded={open()}
        {...stylex.props(styles.groupToggle)}
        onClick={() => setOpen((prev) => !prev)}
      >
        <div {...stylex.props(styles.groupLeft)}>
          <span {...stylex.props(styles.groupDot, dotStyle())} />
          <span {...stylex.props(styles.groupTitle)}>{summaryTitle()}</span>
          <Show when={summaryMeta()}>
            <span {...stylex.props(styles.groupMeta)}>{summaryMeta()}</span>
          </Show>
        </div>
        <span {...stylex.props(styles.groupRight)}>
          <span>{open() ? 'Hide' : 'Show'}</span>
          <span {...stylex.props(styles.chevron, open() && styles.chevronOpen)}>
            <ChevronDownIcon size={12} />
          </span>
        </span>
      </button>

      <Show when={open()}>
        <div {...stylex.props(styles.groupList)}>
          <For each={props.items}>
            {(toolCall, idx) => (
              <ToolCallCard item={toolCall} embedded showDivider={idx() > 0} />
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}
