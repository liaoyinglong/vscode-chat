import * as stylex from '@stylexjs/stylex';
import { createSignal, For, onCleanup, onMount, Show } from 'solid-js';
import type { ToolCallItem } from '../types';
import { postToExtension } from '../vscodeApi';
import { CheckIcon, CloseIcon, CopyIcon } from './Icons';

const styles = stylex.create({
  backdrop: {
    position: 'fixed',
    inset: 0,
    zIndex: 100,
    backgroundColor: 'rgba(0, 0, 0, 0.56)',
    backdropFilter: 'blur(3px)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '16px',
  },
  dialog: {
    width: 'min(760px, 94vw)',
    maxHeight: '84vh',
    display: 'flex',
    flexDirection: 'column',
    borderRadius: '12px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'var(--vscode-panel-border, rgba(128, 128, 128, 0.28))',
    backgroundColor:
      'var(--vscode-editorWidget-background, var(--vscode-editor-background, #1e1e22))',
    color: 'var(--vscode-foreground, #e4e4e7)',
    boxShadow: '0 18px 48px rgba(0, 0, 0, 0.42)',
    overflow: 'hidden',
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '10px',
    padding: '10px 14px',
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: 'var(--vscode-panel-border, rgba(128, 128, 128, 0.18))',
    flexShrink: 0,
  },
  headerLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    minWidth: 0,
    flex: 1,
  },
  statusBadge: {
    fontSize: '11px',
    padding: '1px 7px',
    borderRadius: '999px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 18%, transparent)',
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
    fontSize: '12.5px',
    fontWeight: 600,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  counter: {
    fontSize: '11px',
    color: 'var(--vscode-descriptionForeground, #71717a)',
    fontVariantNumeric: 'tabular-nums',
    flexShrink: 0,
  },
  controls: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    flexShrink: 0,
  },
  actionBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '4px',
    height: '24px',
    padding: '0 8px',
    borderRadius: '6px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 16%, transparent)',
    backgroundColor: {
      default: 'rgba(128, 128, 128, 0.1)',
      ':hover': 'rgba(128, 128, 128, 0.2)',
    },
    color: 'var(--vscode-foreground, #e4e4e7)',
    fontSize: '11px',
    cursor: 'pointer',
  },
  closeBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '26px',
    height: '26px',
    borderRadius: '6px',
    borderWidth: 0,
    borderStyle: 'none',
    backgroundColor: {
      default: 'transparent',
      ':hover': 'color-mix(in srgb, var(--vscode-foreground, #888) 14%, transparent)',
    },
    color: 'var(--vscode-foreground, #e4e4e7)',
    cursor: 'pointer',
  },
  body: {
    flex: 1,
    minHeight: 0,
    overflowY: 'auto',
    padding: '12px 14px 14px 14px',
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
  },
  section: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
  },
  sectionHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
  },
  sectionLabel: {
    fontSize: '11px',
    fontWeight: 600,
    letterSpacing: '0.02em',
    textTransform: 'uppercase',
    color: 'var(--vscode-descriptionForeground, #71717a)',
  },
  copyBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    height: '22px',
    padding: '0 6px',
    borderRadius: '5px',
    borderWidth: 0,
    borderStyle: 'none',
    backgroundColor: {
      default: 'transparent',
      ':hover': 'color-mix(in srgb, var(--vscode-foreground, #888) 12%, transparent)',
    },
    color: {
      default: 'var(--vscode-descriptionForeground, #71717a)',
      ':hover': 'var(--vscode-foreground, #e4e4e7)',
    },
    fontSize: '11px',
    cursor: 'pointer',
  },
  copyBtnCopied: {
    color: 'var(--vscode-testing-iconPassed, #10b981)',
  },
  locations: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '6px',
  },
  locationLink: {
    borderWidth: 0,
    borderStyle: 'none',
    padding: '3px 7px',
    borderRadius: '5px',
    backgroundColor: {
      default: 'rgba(96, 165, 250, 0.14)',
      ':hover': 'rgba(96, 165, 250, 0.24)',
    },
    color: 'var(--vscode-textLink-foreground, #60a5fa)',
    fontSize: '11px',
    cursor: 'pointer',
    fontFamily: 'var(--vscode-editor-font-family, monospace)',
  },
  pre: {
    margin: 0,
    padding: '10px 12px',
    borderRadius: '8px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 12%, transparent)',
    backgroundColor: 'var(--vscode-textCodeBlock-background, rgba(0, 0, 0, 0.22))',
    fontFamily: 'var(--vscode-editor-font-family, monospace)',
    fontSize: '11.5px',
    lineHeight: 1.5,
    overflowX: 'auto',
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
  },
  emptyState: {
    padding: '20px 12px',
    textAlign: 'center',
    fontSize: '12px',
    color: 'var(--vscode-descriptionForeground, #71717a)',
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

async function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below.
    }
  }
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.setAttribute('readonly', '');
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

function CopySectionButton(props: { text: string; label: string }) {
  const [copied, setCopied] = createSignal(false);
  let timer: ReturnType<typeof setTimeout> | undefined;

  onCleanup(() => {
    if (timer) {
      clearTimeout(timer);
    }
  });

  const handleCopy = async () => {
    const ok = await copyText(props.text);
    if (!ok) {
      return;
    }
    setCopied(true);
    if (timer) {
      clearTimeout(timer);
    }
    timer = setTimeout(() => setCopied(false), 1500);
  };

  return (
    <button
      type="button"
      title={copied() ? 'Copied' : `Copy ${props.label}`}
      aria-label={copied() ? 'Copied' : `Copy ${props.label}`}
      {...stylex.props(styles.copyBtn, copied() && styles.copyBtnCopied)}
      onClick={() => void handleCopy()}
    >
      <Show when={copied()} fallback={<CopyIcon size={11} />}>
        <CheckIcon size={11} />
      </Show>
      <span>{copied() ? 'Copied' : 'Copy'}</span>
    </button>
  );
}

export function ToolCallDetailModal(props: {
  items: ToolCallItem[];
  index: number;
  onChangeIndex: (nextIndex: number) => void;
  onClose: () => void;
}) {
  const current = () => props.items[props.index] ?? props.items[0];
  const hasMultiple = () => props.items.length > 1;

  const goPrev = () => {
    if (!hasMultiple()) return;
    props.onChangeIndex((props.index - 1 + props.items.length) % props.items.length);
  };

  const goNext = () => {
    if (!hasMultiple()) return;
    props.onChangeIndex((props.index + 1) % props.items.length);
  };

  const statusStyle = (status?: string) => {
    switch (status) {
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

  onMount(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        props.onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    onCleanup(() => document.removeEventListener('keydown', onKeyDown));
  });

  return (
    <Show when={current()}>
      {(item) => {
        const inputText = () =>
          item().rawInput !== undefined ? formatJson(item().rawInput) : undefined;
        const outputText = () =>
          item().rawOutput !== undefined ? formatJson(item().rawOutput) : undefined;
        const hasLocations = () => Boolean(item().locations && item().locations!.length > 0);
        const hasAnyDetails = () =>
          hasLocations() || inputText() !== undefined || outputText() !== undefined;

        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Tool details: ${item().title}`}
            {...stylex.props(styles.backdrop)}
            onClick={() => props.onClose()}
          >
            <div {...stylex.props(styles.dialog)} onClick={(e) => e.stopPropagation()}>
              <div {...stylex.props(styles.header)}>
                <div {...stylex.props(styles.headerLeft)}>
                  <span {...stylex.props(styles.statusBadge, statusStyle(item().status))}>
                    {item().status ?? item().kind ?? 'tool'}
                  </span>
                  <span {...stylex.props(styles.title)} title={item().title}>
                    {item().title}
                  </span>
                  <Show when={hasMultiple()}>
                    <span {...stylex.props(styles.counter)}>
                      {props.index + 1} / {props.items.length}
                    </span>
                  </Show>
                </div>

                <div {...stylex.props(styles.controls)}>
                  <Show when={item().diff}>
                    {(diff) => (
                      <button
                        type="button"
                        {...stylex.props(styles.actionBtn)}
                        onClick={() =>
                          postToExtension({
                            type: 'webview/openDiff',
                            payload: {
                              path: diff().path,
                              oldText: diff().oldText,
                              newText: diff().newText,
                              title: `${item().title}`,
                            },
                          })
                        }
                      >
                        Diff
                      </button>
                    )}
                  </Show>
                  <Show when={hasMultiple()}>
                    <button type="button" {...stylex.props(styles.actionBtn)} onClick={goPrev}>
                      Prev
                    </button>
                    <button type="button" {...stylex.props(styles.actionBtn)} onClick={goNext}>
                      Next
                    </button>
                  </Show>
                  <button
                    type="button"
                    aria-label="Close tool details"
                    title="Close (Esc)"
                    {...stylex.props(styles.closeBtn)}
                    onClick={() => props.onClose()}
                  >
                    <CloseIcon size={13} />
                  </button>
                </div>
              </div>

              <div {...stylex.props(styles.body)}>
                <Show when={hasLocations()}>
                  <div {...stylex.props(styles.section)}>
                    <div {...stylex.props(styles.sectionHeader)}>
                      <span {...stylex.props(styles.sectionLabel)}>Locations</span>
                    </div>
                    <div {...stylex.props(styles.locations)}>
                      <For each={item().locations}>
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
                  </div>
                </Show>

                <Show when={inputText() !== undefined}>
                  <div {...stylex.props(styles.section)}>
                    <div {...stylex.props(styles.sectionHeader)}>
                      <span {...stylex.props(styles.sectionLabel)}>Input</span>
                      <CopySectionButton text={inputText()!} label="input" />
                    </div>
                    <pre {...stylex.props(styles.pre)}>{inputText()}</pre>
                  </div>
                </Show>

                <Show when={outputText() !== undefined}>
                  <div {...stylex.props(styles.section)}>
                    <div {...stylex.props(styles.sectionHeader)}>
                      <span {...stylex.props(styles.sectionLabel)}>Output</span>
                      <CopySectionButton text={outputText()!} label="output" />
                    </div>
                    <pre {...stylex.props(styles.pre)}>{outputText()}</pre>
                  </div>
                </Show>

                <Show when={!hasAnyDetails()}>
                  <div {...stylex.props(styles.emptyState)}>No additional details available.</div>
                </Show>
              </div>
            </div>
          </div>
        );
      }}
    </Show>
  );
}
