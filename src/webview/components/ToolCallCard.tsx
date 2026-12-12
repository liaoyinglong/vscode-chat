import * as stylex from '@stylexjs/stylex';
import { createEffect, createSignal, For, Show } from 'solid-js';
import type { ToolCallItem } from '../types';
import { formatToolCallTitle } from '../utils/toolCallFormat';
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
    backgroundColor: {
      default: 'transparent',
      ':hover': 'color-mix(in srgb, var(--vscode-foreground, #888) 6%, transparent)',
    },
    transition: 'background-color 120ms ease',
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
  toolBadge: {
    fontSize: '10.5px',
    fontWeight: 500,
    padding: '1px 6px',
    borderRadius: '5px',
    backgroundColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 11%, transparent)',
    color: 'var(--vscode-foreground, #e4e4e7)',
    flexShrink: 0,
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
});

export function ToolCallCard(props: {
  item: ToolCallItem;
  embedded?: boolean;
  showDivider?: boolean;
  onOpenDetails?: () => void;
}) {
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

  const formatted = () => formatToolCallTitle(props.item);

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
        onClick={() => props.onOpenDetails?.()}
      >
        <div {...stylex.props(styles.left)}>
          <span {...stylex.props(styles.statusBadge, statusStyle())}>
            {props.item.status ?? props.item.kind ?? 'tool'}
          </span>
          <Show when={formatted().badge}>
            {(badge) => <span {...stylex.props(styles.toolBadge)}>{badge()}</span>}
          </Show>
          <span {...stylex.props(styles.title)} title={props.item.title}>
            {formatted().title}
          </span>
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
          <span {...stylex.props(styles.statusBadge)}>Details</span>
        </div>
      </div>
    </div>
  );
}

export function ToolCallGroup(props: {
  items: ToolCallItem[];
  isStreaming?: boolean;
  defaultExpanded?: boolean;
  onToggleOpen?: (nextOpen: boolean) => void;
  onSelectToolCall?: (index: number) => void;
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
      const formatted = formatToolCallTitle(active);
      return formatted.badge
        ? `Running ${formatted.badge} · ${formatted.title}`
        : `Running ${formatted.title}`;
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
        onClick={() => {
          const next = !open();
          setOpen(next);
          props.onToggleOpen?.(next);
        }}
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
              <ToolCallCard
                item={toolCall}
                embedded
                showDivider={idx() > 0}
                onOpenDetails={() => props.onSelectToolCall?.(idx())}
              />
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}
