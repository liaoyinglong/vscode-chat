import * as stylex from '@stylexjs/stylex';
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from 'solid-js';
import type { ChatTurn } from '../types';
import { findLatestActiveSteps } from '../utils/activeSteps';
import { CheckIcon, ChevronDownIcon, CloseIcon } from './Icons';

const styles = stylex.create({
  wrapper: {
    width: '100%',
    padding: '4px 16px 0 16px',
    display: 'flex',
    justifyContent: 'center',
    boxSizing: 'border-box',
    flexShrink: 0,
  },
  box: {
    width: '100%',
    maxWidth: '740px',
    borderRadius: '10px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 10%, transparent)',
    backgroundColor: 'rgba(128, 128, 128, 0.025)',
    overflow: 'hidden',
    fontSize: '12px',
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    padding: '5px 8px 5px 10px',
    backgroundColor: {
      default: 'transparent',
      ':hover': 'color-mix(in srgb, var(--vscode-foreground, #888) 4%, transparent)',
    },
    transition: 'background-color 140ms cubic-bezier(0.23, 1, 0.32, 1)',
  },
  headerToggle: {
    flex: 1,
    minWidth: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    padding: 0,
    borderWidth: 0,
    borderStyle: 'none',
    backgroundColor: 'transparent',
    color: 'var(--vscode-foreground, #e4e4e7)',
    fontSize: '12px',
    cursor: 'pointer',
    textAlign: 'left',
  },
  headerLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    minWidth: 0,
    flex: 1,
  },
  headerTitle: {
    fontWeight: 600,
    whiteSpace: 'nowrap',
    flexShrink: 0,
  },
  progressBadge: {
    fontSize: '11px',
    fontFamily: 'var(--vscode-editor-font-family, monospace)',
    fontVariantNumeric: 'tabular-nums',
    color: 'var(--vscode-descriptionForeground, #71717a)',
    whiteSpace: 'nowrap',
    flexShrink: 0,
  },
  currentStepSummary: {
    fontSize: '11.5px',
    color: 'var(--vscode-descriptionForeground, #71717a)',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    minWidth: 0,
  },
  chevron: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '20px',
    height: '20px',
    borderRadius: '5px',
    color: 'var(--vscode-descriptionForeground, #71717a)',
    transition: 'transform 160ms cubic-bezier(0.23, 1, 0.32, 1)',
  },
  chevronOpen: {
    transform: 'rotate(180deg)',
  },
  dismissBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '20px',
    height: '20px',
    padding: 0,
    borderWidth: 0,
    borderStyle: 'none',
    borderRadius: '5px',
    backgroundColor: {
      default: 'transparent',
      ':hover': 'color-mix(in srgb, var(--vscode-foreground, #888) 10%, transparent)',
    },
    transform: {
      default: 'scale(1)',
      ':active': 'scale(0.94)',
    },
    color: 'var(--vscode-descriptionForeground, #71717a)',
    cursor: 'pointer',
    flexShrink: 0,
    transition: 'background-color 140ms cubic-bezier(0.23, 1, 0.32, 1), transform 100ms cubic-bezier(0.23, 1, 0.32, 1)',
  },
  list: {
    borderTopWidth: '1px',
    borderTopStyle: 'solid',
    borderTopColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 9%, transparent)',
    display: 'flex',
    flexDirection: 'column',
    maxHeight: '168px',
    overflowY: 'auto',
  },
  row: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '10px',
    padding: '5px 10px',
    borderTopWidth: '1px',
    borderTopStyle: 'solid',
    borderTopColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 6%, transparent)',
  },
  rowFirst: {
    borderTopWidth: 0,
  },
  stepTitle: {
    fontSize: '12px',
    color: 'var(--vscode-foreground, #e4e4e7)',
    lineHeight: 1.4,
    minWidth: 0,
    wordBreak: 'break-word',
  },
  stepTitleDone: {
    color: 'var(--vscode-descriptionForeground, #71717a)',
  },
  stepTitleMuted: {
    color: 'var(--vscode-descriptionForeground, #71717a)',
  },
  statusDoneIcon: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '16px',
    height: '16px',
    color: 'var(--vscode-gitDecoration-addedResourceForeground, #10b981)',
    flexShrink: 0,
  },
  statusPendingDot: {
    width: '6px',
    height: '6px',
    borderRadius: '999px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 32%, transparent)',
    marginRight: '5px',
    flexShrink: 0,
  },
  statusBadge: {
    fontSize: '10.5px',
    fontFamily: 'var(--vscode-editor-font-family, monospace)',
    padding: '1px 7px',
    borderRadius: '999px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 18%, transparent)',
    color: 'var(--vscode-descriptionForeground, #71717a)',
    whiteSpace: 'nowrap',
    flexShrink: 0,
  },
  statusRunning: {
    borderColor: 'rgba(96, 165, 250, 0.45)',
    color: 'var(--vscode-textLink-foreground, #60a5fa)',
  },
  statusFailed: {
    borderColor: 'rgba(239, 68, 68, 0.45)',
    color: 'var(--vscode-gitDecoration-deletedResourceForeground, #ef4444)',
  },
});

function useIsMobileViewport(): () => boolean {
  const query =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 768px)')
      : null;
  const [isMobile, setIsMobile] = createSignal(Boolean(query?.matches));
  if (query) {
    const onChange = (event: MediaQueryListEvent) => setIsMobile(event.matches);
    query.addEventListener('change', onChange);
    onCleanup(() => query.removeEventListener('change', onChange));
  }
  return isMobile;
}

export function ActiveStepsBar(props: { turns: readonly ChatTurn[] }) {
  const activeSteps = createMemo(() => findLatestActiveSteps(props.turns));
  const isMobile = useIsMobileViewport();
  const [expanded, setExpanded] = createSignal(false);
  const [dismissedKey, setDismissedKey] = createSignal<string | null>(null);
  let lastSeenKey: string | null = null;
  let lastStreaming = false;

  const stepsKey = createMemo(() => {
    const current = activeSteps();
    if (!current || current.hasLaterUserTurn) {
      return null;
    }
    const signature = current.data.steps.map((s) => `${s.status}:${s.title}`).join('|');
    return `${current.turnId}:${current.toolCallId}:${signature}`;
  });

  createEffect(
    () => ({
      current: activeSteps(),
      key: stepsKey(),
      mobile: isMobile(),
    }),
    ({ current, key, mobile }) => {
      if (!current || !key) {
        lastSeenKey = null;
        lastStreaming = false;
        return;
      }
      const streaming = current.isTurnStreaming;
      if (key !== lastSeenKey) {
        lastSeenKey = key;
        // On mobile always start collapsed; on desktop only auto-expand while actively streaming.
        setExpanded(streaming && !mobile);
        setDismissedKey(null);
      } else if (lastStreaming && !streaming) {
        // Auto-collapse once the turn finishes so stale in_progress steps don't linger expanded.
        setExpanded(false);
      }
      lastStreaming = streaming;
    }
  );

  const visibleSteps = createMemo(() => {
    const current = activeSteps();
    const key = stepsKey();
    if (!current || !key || dismissedKey() === key) {
      return null;
    }
    return current;
  });

  const doneCount = createMemo(() => {
    const current = visibleSteps();
    if (!current) return 0;
    return current.data.steps.filter((s) => s.status === 'done').length;
  });

  const currentSummary = createMemo(() => {
    const current = visibleSteps();
    if (!current) return '';
    const running = current.data.steps.find((s) => s.status === 'in_progress');
    if (running) return running.title;
    const nextPending = current.data.steps.find((s) => s.status === 'pending');
    if (nextPending) return nextPending.title;
    return 'All steps completed';
  });

  const stepBadgeStyle = (status: string, isTurnStreaming: boolean) => {
    switch (status) {
      case 'failed':
        return styles.statusFailed;
      case 'in_progress':
        // Do not highlight stale in_progress steps once the turn has stopped streaming.
        return isTurnStreaming ? styles.statusRunning : undefined;
      default:
        return undefined;
    }
  };

  return (
    <Show when={visibleSteps()}>
      {(current) => (
        <div {...stylex.attrs(styles.wrapper)} data-active-steps-bar="">
          <div {...stylex.attrs(styles.box)}>
            <div {...stylex.attrs(styles.header)}>
              <button
                type="button"
                {...stylex.attrs(styles.headerToggle)}
                onClick={() => setExpanded((prev) => !prev)}
                aria-expanded={expanded() ? 'true' : 'false'}
                title={expanded() ? 'Collapse steps' : 'Expand steps'}
              >
                <span {...stylex.attrs(styles.headerLeft)}>
                  <span {...stylex.attrs(styles.headerTitle)}>Steps</span>
                  <span {...stylex.attrs(styles.progressBadge)}>
                    {doneCount()}/{current().data.steps.length}
                  </span>
                  <Show when={!expanded() && currentSummary()}>
                    <span {...stylex.attrs(styles.currentStepSummary)}>{currentSummary()}</span>
                  </Show>
                </span>
                <span {...stylex.attrs(styles.chevron, expanded() && styles.chevronOpen)}>
                  <ChevronDownIcon size={12} />
                </span>
              </button>
              <button
                type="button"
                {...stylex.attrs(styles.dismissBtn)}
                onClick={() => setDismissedKey(stepsKey())}
                title="Hide steps"
                aria-label="Hide steps"
              >
                <CloseIcon size={12} />
              </button>
            </div>

            <Show when={expanded()}>
              <div {...stylex.attrs(styles.list)}>
                <For each={current().data.steps}>
                  {(step, idx) => (
                    <div {...stylex.attrs(styles.row, idx() === 0 && styles.rowFirst)}>
                      <span
                        {...stylex.attrs(
                          styles.stepTitle,
                          step.status === 'done' && styles.stepTitleDone,
                          (step.status === 'pending' || step.status === 'skipped') &&
                            styles.stepTitleMuted
                        )}
                      >
                        {idx() + 1}. {step.title}
                      </span>
                      <Show
                        when={step.status === 'in_progress' || step.status === 'failed'}
                        fallback={
                          <Show
                            when={step.status === 'done'}
                            fallback={<span {...stylex.attrs(styles.statusPendingDot)} aria-label={step.status} />}
                          >
                            <span {...stylex.attrs(styles.statusDoneIcon)} aria-label="done">
                              <CheckIcon size={12} />
                            </span>
                          </Show>
                        }
                      >
                        <span
                          {...stylex.attrs(
                            styles.statusBadge,
                            stepBadgeStyle(step.status, current().isTurnStreaming)
                          )}
                        >
                          {step.status}
                        </span>
                      </Show>
                    </div>
                  )}
                </For>
              </div>
            </Show>
          </div>
        </div>
      )}
    </Show>
  );
}
