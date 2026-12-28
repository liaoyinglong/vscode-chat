import * as stylex from '@stylexjs/stylex';
import { createEffect, createMemo, createSignal, For, Show } from 'solid-js';
import { useChatHost } from '../hostContext';
import type { ToolCallItem } from '../types';
import {
  formatToolCallTitle,
  getToolFileReference,
  groupCodemodeToolCalls,
  type GroupedToolCallEntry,
} from '../utils/toolCallFormat';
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
  cardChild: {
    paddingLeft: '14px',
    backgroundColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 2.5%, transparent)',
  },
  childGuide: {
    width: '2px',
    alignSelf: 'stretch',
    borderRadius: '1px',
    backgroundColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 18%, transparent)',
    flexShrink: 0,
    marginRight: '2px',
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
  subCallsBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '3px',
    padding: '2px 6px',
    color: 'var(--vscode-descriptionForeground, #71717a)',
  },
  detailsHint: {
    fontSize: '11px',
    color: 'var(--vscode-descriptionForeground, #71717a)',
    opacity: 0.8,
    flexShrink: 0,
  },
});

export function ToolCallCard(props: {
  item: ToolCallItem;
  embedded?: boolean;
  showDivider?: boolean;
  isChild?: boolean;
  childCount?: number;
  childrenOpen?: boolean;
  onToggleChildren?: () => void;
  onOpenDetails?: () => void;
}) {
  const host = useChatHost();
  const formatted = () => formatToolCallTitle(props.item);
  const fileRef = () => getToolFileReference(props.item);

  const renderStatus = () => {
    switch (props.item.status) {
      case 'completed':
        return (
          <span
            {...stylex.attrs(styles.groupDot, styles.dotDone)}
            title="completed"
            aria-label="completed"
          />
        );
      case 'failed':
        return (
          <span {...stylex.attrs(styles.statusBadge, styles.statusFailed)}>failed</span>
        );
      case 'in_progress':
      case 'pending':
        return (
          <span {...stylex.attrs(styles.statusBadge, styles.statusRunning)}>running</span>
        );
      default:
        return (
          <span {...stylex.attrs(styles.statusBadge)}>
            {props.item.status ?? props.item.kind ?? 'tool'}
          </span>
        );
    }
  };

  return (
    <div
      {...stylex.attrs(
        styles.card,
        props.embedded && styles.cardEmbedded,
        props.showDivider && styles.cardDivider,
        props.isChild && styles.cardChild
      )}
    >
      <div
        {...stylex.attrs(styles.header)}
        onClick={() => props.onOpenDetails?.()}
      >
        <div {...stylex.attrs(styles.left)}>
          <Show when={props.isChild}>
            <span {...stylex.attrs(styles.childGuide)} aria-hidden="true" />
          </Show>
          {renderStatus()}
          <Show when={formatted().badge}>
            {(badge) => <span {...stylex.attrs(styles.toolBadge)}>{badge()}</span>}
          </Show>
          <span
            {...stylex.attrs(styles.title)}
            title={formatted().fullTitle ?? props.item.title}
          >
            {formatted().title}
          </span>
        </div>
        <div {...stylex.attrs(styles.actions)}>
          <Show when={props.childCount && props.childCount > 0}>
            <button
              type="button"
              aria-expanded={props.childrenOpen ? 'true' : 'false'}
              title={props.childrenOpen ? 'Collapse sub-calls' : 'Expand sub-calls'}
              {...stylex.attrs(styles.actionBtn, styles.subCallsBtn)}
              onClick={(e) => {
                e.stopPropagation();
                props.onToggleChildren?.();
              }}
            >
              <span>{props.childCount}</span>
              <span {...stylex.attrs(styles.chevron, props.childrenOpen && styles.chevronOpen)}>
                <ChevronDownIcon size={11} />
              </span>
            </button>
          </Show>
          <Show when={props.item.diff}>
            {(diff) => (
              <button
                type="button"
                {...stylex.attrs(styles.actionBtn)}
                onClick={(e) => {
                  e.stopPropagation();
                  host.openDiff?.({
                    path: diff().path,
                    oldText: diff().oldText,
                    newText: diff().newText,
                    title: `${props.item.title}`,
                  });
                }}
              >
                Diff
              </button>
            )}
          </Show>
          <Show when={!props.item.diff && fileRef() && host.openFile}>
            <button
              type="button"
              {...stylex.attrs(styles.actionBtn)}
              onClick={(e) => {
                e.stopPropagation();
                const ref = fileRef();
                if (ref) {
                  host.openFile?.(ref);
                }
              }}
            >
              Open
            </button>
          </Show>
          <span {...stylex.attrs(styles.detailsHint)}>Details</span>
        </div>
      </div>
    </div>
  );
}

function GroupedToolEntryRow(props: {
  entry: GroupedToolCallEntry;
  showDivider: boolean;
  onSelectToolCall?: (index: number) => void;
}) {
  const isActiveOrFailed = () => {
    const items = [props.entry.item, ...props.entry.children.map((c) => c.item)];
    return items.some(
      (item) =>
        item.status === 'in_progress' || item.status === 'pending' || item.status === 'failed'
    );
  };

  const [childrenOpen, setChildrenOpen] = createSignal(isActiveOrFailed());

  createEffect(
    () => ({
      activeOrFailed: isActiveOrFailed(),
      status: props.entry.item.status,
    }),
    ({ activeOrFailed, status }) => {
      if (activeOrFailed) {
        setChildrenOpen(true);
      } else if (status === 'completed') {
        setChildrenOpen(false);
      }
    }
  );

  return (
    <>
      <ToolCallCard
        item={props.entry.item}
        embedded
        showDivider={props.showDivider}
        childCount={props.entry.children.length}
        childrenOpen={childrenOpen()}
        onToggleChildren={() => setChildrenOpen((prev) => !prev)}
        onOpenDetails={() => props.onSelectToolCall?.(props.entry.index)}
      />
      <Show when={childrenOpen() && props.entry.children.length > 0}>
        <For each={props.entry.children}>
          {(child) => (
            <ToolCallCard
              item={child.item}
              embedded
              showDivider
              isChild
              onOpenDetails={() => props.onSelectToolCall?.(child.index)}
            />
          )}
        </For>
      </Show>
    </>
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

  createEffect(
    () => Boolean(props.defaultExpanded),
    (expanded) => {
      setOpen(expanded);
    }
  );

  const groupedEntries = createMemo(() => groupCodemodeToolCalls(props.items));

  const runningItem = () =>
    [...props.items]
      .reverse()
      .find((item) => item.status === 'in_progress' || item.status === 'pending');

  const failedCount = () => props.items.filter((item) => item.status === 'failed').length;
  const completedCount = () =>
    groupedEntries().filter((entry) => entry.item.status === 'completed').length;
  const diffCount = () => props.items.filter((item) => Boolean(item.diff)).length;

  const dotStyle = () => {
    if (runningItem()) return styles.dotRunning;
    if (failedCount() > 0) return styles.dotFailed;
    if (props.items.some((item) => item.status === 'completed')) return styles.dotDone;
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
    const count = groupedEntries().length;
    return `Used ${count} ${count === 1 ? 'tool' : 'tools'}`;
  };

  const summaryMeta = () => {
    const parts: string[] = [];
    if (runningItem()) {
      parts.push(`${completedCount()}/${groupedEntries().length}`);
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
    <div {...stylex.attrs(styles.group)}>
      <button
        type="button"
        aria-expanded={open() ? 'true' : 'false'}
        {...stylex.attrs(styles.groupToggle)}
        onClick={() => {
          const next = !open();
          setOpen(next);
          props.onToggleOpen?.(next);
        }}
      >
        <div {...stylex.attrs(styles.groupLeft)}>
          <span {...stylex.attrs(styles.groupDot, dotStyle())} />
          <span {...stylex.attrs(styles.groupTitle)}>{summaryTitle()}</span>
          <Show when={summaryMeta()}>
            <span {...stylex.attrs(styles.groupMeta)}>{summaryMeta()}</span>
          </Show>
        </div>
        <span {...stylex.attrs(styles.groupRight)}>
          <span>{open() ? 'Hide' : 'Show'}</span>
          <span {...stylex.attrs(styles.chevron, open() && styles.chevronOpen)}>
            <ChevronDownIcon size={12} />
          </span>
        </span>
      </button>

      <Show when={open()}>
        <div {...stylex.attrs(styles.groupList)}>
          <For each={groupedEntries()}>
            {(entry, idx) => (
              <GroupedToolEntryRow
                entry={entry}
                showDivider={idx() > 0}
                onSelectToolCall={props.onSelectToolCall}
              />
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}
