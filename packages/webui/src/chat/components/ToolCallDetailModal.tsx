import * as stylex from '@stylexjs/stylex';
import { createSignal, For, onCleanup, onMount, Show } from 'solid-js';
import { useChatHost } from '../hostContext';
import type { ToolCallItem } from '../types';
import {
  formatToolCallTitle,
  getToolFileReference,
  isCurrentWorkspaceCwd,
  parseStructuredToolData,
  resolveToolFilePath,
  type StructuredAgyFastData,
  type StructuredCodemodeData,
  type StructuredCommandData,
  type StructuredFileOpData,
  type StructuredMcpData,
  type StructuredQuestionsData,
  type StructuredStepsData,
  type StructuredToolData,
} from '../utils/toolCallFormat';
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
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: '10px',
    rowGap: '6px',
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
    minWidth: '180px',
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
  toolBadge: {
    fontSize: '11px',
    fontWeight: 500,
    padding: '1px 7px',
    borderRadius: '6px',
    backgroundColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 12%, transparent)',
    color: 'var(--vscode-foreground, #e4e4e7)',
    flexShrink: 0,
  },
  viewToggle: {
    display: 'inline-flex',
    alignItems: 'center',
    borderRadius: '6px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 16%, transparent)',
    overflow: 'hidden',
    flexShrink: 0,
  },
  viewToggleBtn: {
    height: '22px',
    padding: '0 8px',
    borderWidth: 0,
    borderStyle: 'none',
    backgroundColor: 'transparent',
    color: 'var(--vscode-descriptionForeground, #71717a)',
    fontSize: '11px',
    cursor: 'pointer',
  },
  viewToggleBtnActive: {
    backgroundColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 16%, transparent)',
    color: 'var(--vscode-foreground, #e4e4e7)',
    fontWeight: 500,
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
    flexShrink: 0,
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
  metaRow: {
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: '8px',
    fontSize: '11px',
    color: 'var(--vscode-descriptionForeground, #71717a)',
    flexShrink: 0,
  },
  metaPath: {
    fontFamily: 'var(--vscode-editor-font-family, monospace)',
    color: 'var(--vscode-foreground, #e4e4e7)',
    opacity: 0.85,
  },
  structuredCard: {
    borderRadius: '8px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 14%, transparent)',
    backgroundColor: 'rgba(128, 128, 128, 0.04)',
    overflow: 'hidden',
    flexShrink: 0,
  },
  structuredCardHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    padding: '7px 10px',
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 10%, transparent)',
  },
  structuredCardLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    minWidth: 0,
    flex: 1,
  },
  typeTag: {
    fontSize: '10.5px',
    fontWeight: 600,
    textTransform: 'uppercase',
    padding: '1px 6px',
    borderRadius: '4px',
    backgroundColor: 'rgba(96, 165, 250, 0.14)',
    color: 'var(--vscode-textLink-foreground, #60a5fa)',
    flexShrink: 0,
  },
  codePattern: {
    fontFamily: 'var(--vscode-editor-font-family, monospace)',
    fontSize: '11.5px',
    color: 'var(--vscode-foreground, #e4e4e7)',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  subMeta: {
    fontSize: '11px',
    color: 'var(--vscode-descriptionForeground, #71717a)',
    fontFamily: 'var(--vscode-editor-font-family, monospace)',
    flexShrink: 0,
  },
  structuredBody: {
    padding: '8px 10px',
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
  },
  hunkPair: {
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
  },
  hunkRemove: {
    margin: 0,
    padding: '6px 8px',
    borderRadius: '6px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'rgba(239, 68, 68, 0.25)',
    backgroundColor: 'rgba(239, 68, 68, 0.08)',
    fontFamily: 'var(--vscode-editor-font-family, monospace)',
    fontSize: '11px',
    lineHeight: 1.45,
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
  },
  hunkAdd: {
    margin: 0,
    padding: '6px 8px',
    borderRadius: '6px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'rgba(16, 185, 129, 0.25)',
    backgroundColor: 'rgba(16, 185, 129, 0.08)',
    fontFamily: 'var(--vscode-editor-font-family, monospace)',
    fontSize: '11px',
    lineHeight: 1.45,
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
  },
  stepList: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    flexShrink: 0,
  },
  stepRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '10px',
    padding: '8px 10px',
    borderRadius: '8px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 12%, transparent)',
    backgroundColor: 'rgba(128, 128, 128, 0.04)',
  },
  stepTitle: {
    fontSize: '12px',
    color: 'var(--vscode-foreground, #e4e4e7)',
    lineHeight: 1.4,
  },
  stepTitleMuted: {
    color: 'var(--vscode-descriptionForeground, #71717a)',
  },
  questionOptions: {
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
  },
  questionOptionRow: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '8px',
    fontSize: '12px',
    lineHeight: 1.45,
    color: 'var(--vscode-foreground, #e4e4e7)',
    padding: '4px 8px',
    borderRadius: '6px',
    backgroundColor: 'rgba(128, 128, 128, 0.05)',
  },
  questionOptionIndex: {
    fontSize: '11px',
    fontFamily: 'var(--vscode-editor-font-family, monospace)',
    color: 'var(--vscode-descriptionForeground, #71717a)',
    flexShrink: 0,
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

function StructuredCommandView(props: { data: StructuredCommandData }) {
  const host = useChatHost();
  const showCwd = () =>
    Boolean(props.data.cwd) && !isCurrentWorkspaceCwd(props.data.cwd, host.workspaceName?.() ?? null);

  return (
    <>
      <Show when={props.data.toolSummary || showCwd() || props.data.exitCode !== undefined}>
        <div {...stylex.props(styles.metaRow)}>
          <Show when={props.data.exitCode !== undefined}>
            <span
              {...stylex.props(
                styles.statusBadge,
                props.data.exitCode === 0 ? styles.statusCompleted : styles.statusFailed
              )}
            >
              exit {props.data.exitCode}
            </span>
          </Show>
          <Show when={props.data.toolSummary}>
            <span>{props.data.toolSummary}</span>
          </Show>
          <Show when={showCwd()}>
            <span {...stylex.props(styles.metaPath)}>{props.data.cwd}</span>
          </Show>
        </div>
      </Show>

      <div {...stylex.props(styles.section)}>
        <div {...stylex.props(styles.sectionHeader)}>
          <span {...stylex.props(styles.sectionLabel)}>Command</span>
          <CopySectionButton text={props.data.command} label="command" />
        </div>
        <pre {...stylex.props(styles.pre)}>{`$ ${props.data.command}`}</pre>
      </div>

      <Show when={props.data.output}>
        {(out) => (
          <div {...stylex.props(styles.section)}>
            <div {...stylex.props(styles.sectionHeader)}>
              <span {...stylex.props(styles.sectionLabel)}>Output</span>
              <CopySectionButton text={out()} label="output" />
            </div>
            <pre {...stylex.props(styles.pre)}>{out()}</pre>
          </div>
        )}
      </Show>

      <Show when={props.data.stderr}>
        {(err) => (
          <div {...stylex.props(styles.section)}>
            <div {...stylex.props(styles.sectionHeader)}>
              <span {...stylex.props(styles.sectionLabel)}>Stderr</span>
              <CopySectionButton text={err()} label="stderr" />
            </div>
            <pre {...stylex.props(styles.hunkRemove)}>{err()}</pre>
          </div>
        )}
      </Show>
    </>
  );
}

function StructuredFileOpView(props: { data: StructuredFileOpData }) {
  const host = useChatHost();
  const lineSuffix = () => {
    if (props.data.startLine !== undefined && props.data.endLine !== undefined) {
      return `:${props.data.startLine}-${props.data.endLine}`;
    }
    if (props.data.startLine !== undefined) {
      return `:${props.data.startLine}`;
    }
    return '';
  };

  return (
    <>
      <div {...stylex.props(styles.section)}>
        <div {...stylex.props(styles.sectionHeader)}>
          <span {...stylex.props(styles.sectionLabel)}>File</span>
        </div>
        <div {...stylex.props(styles.locations)}>
          <button
            type="button"
            {...stylex.props(styles.locationLink)}
            onClick={() =>
              host.openFile?.({
                path: props.data.path,
                line: props.data.startLine,
              })
            }
          >
            {props.data.path}
            {lineSuffix()}
          </button>
        </div>
      </div>

      <Show when={props.data.target !== undefined || props.data.replacement !== undefined}>
        <div {...stylex.props(styles.section)}>
          <div {...stylex.props(styles.sectionHeader)}>
            <span {...stylex.props(styles.sectionLabel)}>Edit</span>
          </div>
          <div {...stylex.props(styles.hunkPair)}>
            <Show when={props.data.target && props.data.target.length > 0}>
              <pre {...stylex.props(styles.hunkRemove)}>- {props.data.target}</pre>
            </Show>
            <Show when={props.data.replacement !== undefined}>
              <pre {...stylex.props(styles.hunkAdd)}>+ {props.data.replacement}</pre>
            </Show>
          </div>
        </div>
      </Show>

      <Show when={props.data.content !== undefined}>
        <div {...stylex.props(styles.section)}>
          <div {...stylex.props(styles.sectionHeader)}>
            <span {...stylex.props(styles.sectionLabel)}>Content</span>
            <CopySectionButton text={props.data.content!} label="content" />
          </div>
          <pre {...stylex.props(styles.pre)}>{props.data.content}</pre>
        </div>
      </Show>

      <Show when={props.data.output !== undefined}>
        <div {...stylex.props(styles.section)}>
          <div {...stylex.props(styles.sectionHeader)}>
            <span {...stylex.props(styles.sectionLabel)}>Output</span>
            <CopySectionButton text={props.data.output!} label="output" />
          </div>
          <pre {...stylex.props(styles.pre)}>{props.data.output}</pre>
        </div>
      </Show>
    </>
  );
}

function StructuredStepsView(props: { data: StructuredStepsData }) {
  const doneCount = () => props.data.steps.filter((s) => s.status === 'done').length;

  const stepBadgeStyle = (status: string) => {
    switch (status) {
      case 'done':
        return styles.statusCompleted;
      case 'failed':
        return styles.statusFailed;
      case 'in_progress':
        return styles.statusRunning;
      default:
        return undefined;
    }
  };

  return (
    <>
      <div {...stylex.props(styles.metaRow)}>
        <span>
          Progress: {doneCount()} / {props.data.steps.length} completed
        </span>
      </div>
      <div {...stylex.props(styles.stepList)}>
        <For each={props.data.steps}>
          {(step, idx) => (
            <div {...stylex.props(styles.stepRow)}>
              <span
                {...stylex.props(
                  styles.stepTitle,
                  (step.status === 'pending' || step.status === 'skipped') &&
                    styles.stepTitleMuted
                )}
              >
                {idx() + 1}. {step.title}
              </span>
              <span {...stylex.props(styles.statusBadge, stepBadgeStyle(step.status))}>
                {step.status}
              </span>
            </div>
          )}
        </For>
      </div>
    </>
  );
}

function StructuredQuestionsView(props: { data: StructuredQuestionsData }) {
  return (
    <>
      <div {...stylex.props(styles.metaRow)}>
        <span>
          {props.data.questions.length}{' '}
          {props.data.questions.length === 1 ? 'question' : 'questions'}
        </span>
      </div>
      <div {...stylex.props(styles.stepList)}>
        <For each={props.data.questions}>
          {(q, qIdx) => (
            <div {...stylex.props(styles.structuredCard)}>
              <div {...stylex.props(styles.structuredCardHeader)}>
                <div {...stylex.props(styles.structuredCardLeft)}>
                  <span {...stylex.props(styles.typeTag)}>Q{qIdx() + 1}</span>
                  <span {...stylex.props(styles.stepTitle)}>{q.question}</span>
                </div>
                <Show when={q.isMultiSelect}>
                  <span {...stylex.props(styles.statusBadge)}>Multi-select</span>
                </Show>
              </div>
              <Show when={q.options.length > 0}>
                <div {...stylex.props(styles.structuredBody)}>
                  <div {...stylex.props(styles.questionOptions)}>
                    <For each={q.options}>
                      {(opt, optIdx) => (
                        <div {...stylex.props(styles.questionOptionRow)}>
                          <span {...stylex.props(styles.questionOptionIndex)}>
                            [{optIdx() + 1}]
                          </span>
                          <span>{opt}</span>
                        </div>
                      )}
                    </For>
                  </div>
                </div>
              </Show>
            </div>
          )}
        </For>
      </div>
      <Show when={props.data.output}>
        {(output) => (
          <div {...stylex.props(styles.section)}>
            <div {...stylex.props(styles.sectionHeader)}>
              <span>Answer</span>
              <CopySectionButton text={output()} label="Copy" />
            </div>
            <pre {...stylex.props(styles.pre)}>{output()}</pre>
          </div>
        )}
      </Show>
    </>
  );
}

function parseCodemodeCallArgs(raw?: string): {
  record: Record<string, unknown> | null;
  pretty?: string;
} {
  if (!raw || raw.trim() === '' || raw.trim() === '{}') {
    return { record: null };
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return {
        record: parsed as Record<string, unknown>,
        pretty: JSON.stringify(parsed, null, 2),
      };
    }
    return { record: null, pretty: raw };
  } catch {
    // Codemode truncates long args strings with "..."; recover common fields for clean display.
    const record: Record<string, unknown> = {};
    for (const key of ['command', 'cmd', 'path', 'file_path', 'query', 'pattern'] as const) {
      const m = raw.match(new RegExp(`"${key}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)`));
      if (m) {
        record[key] = m[1]
          .replace(/\\n/g, '\n')
          .replace(/\\t/g, '\t')
          .replace(/\\"/g, '"')
          .replace(/\\\\/g, '\\');
      }
    }
    if (Object.keys(record).length > 0) {
      const display =
        typeof record.command === 'string'
          ? record.command
          : typeof record.cmd === 'string'
            ? record.cmd
            : undefined;
      return { record, pretty: display };
    }
    return { record: null, pretty: raw };
  }
}

function shouldShowSubCallBody(
  callName: string,
  record: Record<string, unknown> | null,
  pretty?: string
): boolean {
  if (!pretty) return false;
  if (!record) return true;
  const lower = callName.toLowerCase();
  if (lower === 'read' || lower === 'read_file' || lower === 'view_file') {
    const extraKeys = Object.keys(record).filter(
      (k) => !['path', 'Path', 'file_path', 'offset', 'limit', 'startLine', 'endLine', 'StartLine', 'EndLine'].includes(k)
    );
    return extraKeys.length > 0;
  }
  if (lower === 'bash' || lower === 'run_command') {
    const cmd = typeof record.command === 'string' ? record.command : typeof record.cmd === 'string' ? record.cmd : '';
    return cmd.includes('\n') || cmd.length > 72;
  }
  return true;
}

function StructuredCodemodeView(props: { data: StructuredCodemodeData }) {
  const host = useChatHost();
  const hasCalls = () => Boolean(props.data.calls && props.data.calls.length > 0);
  const [codeOpen, setCodeOpen] = createSignal(!hasCalls());

  return (
    <>
      <div {...stylex.props(styles.section)}>
        <div {...stylex.props(styles.sectionHeader)}>
          <span {...stylex.props(styles.sectionLabel)}>Code</span>
          <div {...stylex.props(styles.controls)}>
            <Show when={hasCalls()}>
              <button
                type="button"
                {...stylex.props(styles.copyBtn)}
                onClick={() => setCodeOpen((prev) => !prev)}
              >
                {codeOpen() ? 'Hide' : 'Show'}
              </button>
            </Show>
            <CopySectionButton text={props.data.code} label="code" />
          </div>
        </div>
        <Show when={codeOpen()}>
          <pre {...stylex.props(styles.pre)}>{props.data.code}</pre>
        </Show>
      </div>

      <Show when={hasCalls()}>
        <div {...stylex.props(styles.section)}>
          <div {...stylex.props(styles.sectionHeader)}>
            <span {...stylex.props(styles.sectionLabel)}>
              Sub-calls ({props.data.calls!.length})
            </span>
          </div>
          <For each={props.data.calls}>
            {(call) => {
              const parsed = () => parseCodemodeCallArgs(call.args);
              const syntheticItem = (): ToolCallItem => ({
                toolCallId: call.name,
                title: call.name,
                rawInput: parsed().record ?? undefined,
              });
              const formatted = () => formatToolCallTitle(syntheticItem());
              const fileRef = () => getToolFileReference(syntheticItem());
              const showBody = () =>
                shouldShowSubCallBody(call.name, parsed().record, parsed().pretty);
              const isOk = () => call.status === 'ok' || call.status === 'completed';
              const isErr = () => call.status === 'error' || call.status === 'failed';
              return (
                <div {...stylex.props(styles.structuredCard)}>
                  <div {...stylex.props(styles.structuredCardHeader)}>
                    <div {...stylex.props(styles.structuredCardLeft)}>
                      <Show when={call.status}>
                        <span
                          {...stylex.props(
                            styles.statusBadge,
                            isOk() && styles.statusCompleted,
                            isErr() && styles.statusFailed
                          )}
                        >
                          {call.status}
                        </span>
                      </Show>
                      <Show when={formatted().badge}>
                        {(badge) => <span {...stylex.props(styles.toolBadge)}>{badge()}</span>}
                      </Show>
                      <span
                        {...stylex.props(styles.title)}
                        title={formatted().fullTitle ?? formatted().title}
                      >
                        {formatted().title}
                      </span>
                    </div>
                    <div {...stylex.props(styles.controls)}>
                      <Show when={fileRef() && host.openFile}>
                        <button
                          type="button"
                          {...stylex.props(styles.actionBtn)}
                          onClick={() => {
                            const ref = fileRef();
                            if (ref) host.openFile?.(ref);
                          }}
                        >
                          Open
                        </button>
                      </Show>
                      <Show when={call.durationMs !== undefined}>
                        <span {...stylex.props(styles.subMeta)}>
                          {Math.round(call.durationMs!)}ms
                        </span>
                      </Show>
                    </div>
                  </div>
                  <Show when={showBody()}>
                    <div {...stylex.props(styles.structuredBody)}>
                      <pre {...stylex.props(styles.pre)}>{parsed().pretty}</pre>
                    </div>
                  </Show>
                </div>
              );
            }}
          </For>
        </div>
      </Show>

      <Show when={props.data.output}>
        {(out) => (
          <div {...stylex.props(styles.section)}>
            <div {...stylex.props(styles.sectionHeader)}>
              <span {...stylex.props(styles.sectionLabel)}>Output</span>
              <CopySectionButton text={out()} label="output" />
            </div>
            <pre {...stylex.props(styles.pre)}>{out()}</pre>
          </div>
        )}
      </Show>
    </>
  );
}

function StructuredMcpView(props: { data: StructuredMcpData }) {
  const host = useChatHost();
  const showCwd = () =>
    Boolean(props.data.cwd) && !isCurrentWorkspaceCwd(props.data.cwd, host.workspaceName?.() ?? null);

  const argsText = () => {
    if (props.data.rawArgumentsText) {
      return props.data.rawArgumentsText;
    }
    if (props.data.arguments && Object.keys(props.data.arguments).length > 0) {
      return formatJson(props.data.arguments);
    }
    return undefined;
  };

  return (
    <>
      <div {...stylex.props(styles.metaRow)}>
        <span {...stylex.props(styles.typeTag)}>{props.data.serverName}</span>
        <span>{props.data.toolName}</span>
        <Show when={showCwd()}>
          <span {...stylex.props(styles.metaPath)}>{props.data.cwd}</span>
        </Show>
      </div>

      <Show when={argsText()}>
        {(args) => (
          <div {...stylex.props(styles.section)}>
            <div {...stylex.props(styles.sectionHeader)}>
              <span {...stylex.props(styles.sectionLabel)}>Arguments</span>
              <CopySectionButton text={args()} label="arguments" />
            </div>
            <pre {...stylex.props(styles.pre)}>{args()}</pre>
          </div>
        )}
      </Show>

      <Show when={props.data.output}>
        {(out) => (
          <div {...stylex.props(styles.section)}>
            <div {...stylex.props(styles.sectionHeader)}>
              <span {...stylex.props(styles.sectionLabel)}>Output</span>
              <CopySectionButton text={out()} label="output" />
            </div>
            <pre {...stylex.props(styles.pre)}>{out()}</pre>
          </div>
        )}
      </Show>
    </>
  );
}

function StructuredToolView(props: { data: StructuredToolData }) {
  return (
    <>
      <Show when={props.data.kind === 'command'}>
        <StructuredCommandView data={props.data as StructuredCommandData} />
      </Show>
      <Show when={props.data.kind === 'file_op'}>
        <StructuredFileOpView data={props.data as StructuredFileOpData} />
      </Show>
      <Show when={props.data.kind === 'steps'}>
        <StructuredStepsView data={props.data as StructuredStepsData} />
      </Show>
      <Show when={props.data.kind === 'questions'}>
        <StructuredQuestionsView data={props.data as StructuredQuestionsData} />
      </Show>
      <Show when={props.data.kind === 'codemode'}>
        <StructuredCodemodeView data={props.data as StructuredCodemodeData} />
      </Show>
      <Show when={props.data.kind === 'mcp'}>
        <StructuredMcpView data={props.data as StructuredMcpData} />
      </Show>
      <Show
        when={
          props.data.kind !== 'command' &&
          props.data.kind !== 'file_op' &&
          props.data.kind !== 'steps' &&
          props.data.kind !== 'questions' &&
          props.data.kind !== 'codemode' &&
          props.data.kind !== 'mcp'
        }
      >
        <StructuredAgyFastView data={props.data as StructuredAgyFastData} />
      </Show>
    </>
  );
}

function StructuredAgyFastView(props: { data: StructuredAgyFastData }) {
  const host = useChatHost();
  const openFile = (filePath: string, line?: number) => {
    const resolved = resolveToolFilePath(filePath, props.data.cwd);
    host.openFile?.({
      path: resolved,
      line,
    });
  };

  const showCwd = () =>
    Boolean(props.data.cwd) && !isCurrentWorkspaceCwd(props.data.cwd, host.workspaceName?.() ?? null);

  return (
    <>
      <Show when={showCwd()}>
        <div {...stylex.props(styles.metaRow)}>
          <span>cwd:</span>
          <span {...stylex.props(styles.metaPath)}>{props.data.cwd}</span>
        </div>
      </Show>

      <Show when={props.data.kind === 'batch_search' && props.data.searchQueries}>
        <For each={props.data.searchQueries}>
          {(q) => (
            <div {...stylex.props(styles.structuredCard)}>
              <div {...stylex.props(styles.structuredCardHeader)}>
                <div {...stylex.props(styles.structuredCardLeft)}>
                  <span {...stylex.props(styles.typeTag)}>{q.type}</span>
                  <span {...stylex.props(styles.codePattern)} title={q.pattern}>
                    {q.pattern || `Query ${q.index}`}
                  </span>
                  <Show when={q.path}>
                    <span {...stylex.props(styles.subMeta)}>in {q.path}</span>
                  </Show>
                  <Show when={q.glob}>
                    <span {...stylex.props(styles.subMeta)}>({q.glob})</span>
                  </Show>
                </div>
                <Show when={q.output}>
                  {(out) => <CopySectionButton text={out()} label={`query ${q.index}`} />}
                </Show>
              </div>
              <Show when={q.output !== undefined}>
                <div {...stylex.props(styles.structuredBody)}>
                  <pre {...stylex.props(styles.pre)}>{q.output || '(no output)'}</pre>
                </div>
              </Show>
            </div>
          )}
        </For>
      </Show>

      <Show when={props.data.kind === 'apply_edits' && props.data.edits}>
        <For each={props.data.edits}>
          {(edit) => (
            <div {...stylex.props(styles.structuredCard)}>
              <div {...stylex.props(styles.structuredCardHeader)}>
                <div {...stylex.props(styles.structuredCardLeft)}>
                  <span {...stylex.props(styles.typeTag)}>{edit.mode}</span>
                  <button
                    type="button"
                    {...stylex.props(styles.locationLink)}
                    onClick={() => openFile(edit.path, edit.hunks?.[0]?.startLine)}
                  >
                    {edit.path}
                  </button>
                </div>
                <Show when={edit.mode === 'hunks' && edit.hunks}>
                  <span {...stylex.props(styles.subMeta)}>
                    {edit.hunks!.length} {edit.hunks!.length === 1 ? 'hunk' : 'hunks'}
                  </span>
                </Show>
              </div>
              <div {...stylex.props(styles.structuredBody)}>
                <Show when={edit.createContent !== undefined}>
                  <pre {...stylex.props(styles.pre)}>{edit.createContent}</pre>
                </Show>
                <Show when={edit.hunks && edit.hunks.length > 0}>
                  <For each={edit.hunks}>
                    {(hunk) => (
                      <div {...stylex.props(styles.hunkPair)}>
                        <Show when={hunk.target.length > 0}>
                          <pre {...stylex.props(styles.hunkRemove)}>- {hunk.target}</pre>
                        </Show>
                        <pre {...stylex.props(styles.hunkAdd)}>+ {hunk.replacement}</pre>
                      </div>
                    )}
                  </For>
                </Show>
              </div>
            </div>
          )}
        </For>
        <Show when={props.data.verifyCommand}>
          {(cmd) => (
            <div {...stylex.props(styles.section)}>
              <div {...stylex.props(styles.sectionHeader)}>
                <span {...stylex.props(styles.sectionLabel)}>Verify</span>
              </div>
              <pre {...stylex.props(styles.pre)}>{cmd()}</pre>
            </div>
          )}
        </Show>
        <Show when={props.data.rawOutputText}>
          {(out) => (
            <div {...stylex.props(styles.section)}>
              <div {...stylex.props(styles.sectionHeader)}>
                <span {...stylex.props(styles.sectionLabel)}>Result</span>
                <CopySectionButton text={out()} label="result" />
              </div>
              <pre {...stylex.props(styles.pre)}>{out()}</pre>
            </div>
          )}
        </Show>
      </Show>

      <Show when={props.data.kind === 'run_checks' && props.data.checks}>
        <For each={props.data.checks}>
          {(check, idx) => (
            <div {...stylex.props(styles.structuredCard)}>
              <div {...stylex.props(styles.structuredCardHeader)}>
                <div {...stylex.props(styles.structuredCardLeft)}>
                  <span {...stylex.props(styles.typeTag)}>
                    {check.name || `Cmd ${idx() + 1}`}
                  </span>
                  <span {...stylex.props(styles.codePattern)} title={check.command}>
                    {check.command}
                  </span>
                </div>
                <CopySectionButton text={check.command} label="command" />
              </div>
            </div>
          )}
        </For>
        <Show when={props.data.rawOutputText}>
          {(out) => (
            <div {...stylex.props(styles.section)}>
              <div {...stylex.props(styles.sectionHeader)}>
                <span {...stylex.props(styles.sectionLabel)}>Output</span>
                <CopySectionButton text={out()} label="output" />
              </div>
              <pre {...stylex.props(styles.pre)}>{out()}</pre>
            </div>
          )}
        </Show>
      </Show>

      <Show
        when={
          (props.data.kind === 'quick_outline' || props.data.kind === 'read_slices') &&
          props.data.reads
        }
      >
        <div {...stylex.props(styles.section)}>
          <div {...stylex.props(styles.sectionHeader)}>
            <span {...stylex.props(styles.sectionLabel)}>Targets</span>
          </div>
          <div {...stylex.props(styles.locations)}>
            <For each={props.data.reads}>
              {(entry) => (
                <button
                  type="button"
                  {...stylex.props(styles.locationLink)}
                  onClick={() => openFile(entry.path ?? entry.label, entry.line)}
                >
                  [{entry.kind}] {entry.label}
                </button>
              )}
            </For>
          </div>
        </div>
        <Show when={props.data.rawOutputText}>
          {(out) => (
            <div {...stylex.props(styles.section)}>
              <div {...stylex.props(styles.sectionHeader)}>
                <span {...stylex.props(styles.sectionLabel)}>Output</span>
                <CopySectionButton text={out()} label="output" />
              </div>
              <pre {...stylex.props(styles.pre)}>{out()}</pre>
            </div>
          )}
        </Show>
      </Show>
    </>
  );
}

export function ToolCallDetailModal(props: {
  items: ToolCallItem[];
  index: number;
  onChangeIndex: (nextIndex: number) => void;
  onClose: () => void;
}) {
  const host = useChatHost();
  const [viewMode, setViewMode] = createSignal<'structured' | 'raw'>('structured');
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
        const formatted = () => formatToolCallTitle(item());
        const structured = () => parseStructuredToolData(item());
        const showStructured = () => viewMode() === 'structured' && structured() !== null;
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
            aria-label={`Tool details: ${formatted().title}`}
            {...stylex.props(styles.backdrop)}
            onClick={() => props.onClose()}
          >
            <div {...stylex.props(styles.dialog)} onClick={(e) => e.stopPropagation()}>
              <div {...stylex.props(styles.header)}>
                <div {...stylex.props(styles.headerLeft)}>
                  <span {...stylex.props(styles.statusBadge, statusStyle(item().status))}>
                    {item().status ?? item().kind ?? 'tool'}
                  </span>
                  <Show when={formatted().badge}>
                    {(badge) => <span {...stylex.props(styles.toolBadge)}>{badge()}</span>}
                  </Show>
                  <span {...stylex.props(styles.title)} title={item().title}>
                    {formatted().title}
                  </span>
                  <Show when={hasMultiple()}>
                    <span {...stylex.props(styles.counter)}>
                      {props.index + 1} / {props.items.length}
                    </span>
                  </Show>
                </div>

                <div {...stylex.props(styles.controls)}>
                  <Show when={structured()}>
                    <div {...stylex.props(styles.viewToggle)} role="group" aria-label="View mode">
                      <button
                        type="button"
                        {...stylex.props(
                          styles.viewToggleBtn,
                          viewMode() === 'structured' && styles.viewToggleBtnActive
                        )}
                        onClick={() => setViewMode('structured')}
                      >
                        Structured
                      </button>
                      <button
                        type="button"
                        {...stylex.props(
                          styles.viewToggleBtn,
                          viewMode() === 'raw' && styles.viewToggleBtnActive
                        )}
                        onClick={() => setViewMode('raw')}
                      >
                        Raw
                      </button>
                    </div>
                  </Show>
                  <Show when={item().diff}>
                    {(diff) => (
                      <button
                        type="button"
                        {...stylex.props(styles.actionBtn)}
                        onClick={() =>
                          host.openDiff?.({
                            path: diff().path,
                            oldText: diff().oldText,
                            newText: diff().newText,
                            title: `${item().title}`,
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
                <Show
                  when={showStructured()}
                  fallback={
                    <>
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
                                    host.openFile?.({
                                      path: loc.path,
                                      line: loc.line,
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
                    </>
                  }
                >
                  <StructuredToolView data={structured()!} />
                </Show>
              </div>
            </div>
          </div>
        );
      }}
    </Show>
  );
}
