import * as stylex from '@stylexjs/stylex';
import { createEffect, createSignal, For, Show } from 'solid-js';
import type { EditorSelectionContext, WorkspaceFileItem } from '../../shared/protocol';
import { postToExtension } from '../vscodeApi';

const styles = stylex.create({
  wrapper: {
    position: 'relative',
    padding: '8px 12px 12px 12px',
    display: 'flex',
    justifyContent: 'center',
    borderTop: '1px solid var(--vscode-panel-border, #27272a)',
  },
  container: {
    position: 'relative',
    width: '100%',
    maxWidth: '780px',
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
  },
  mentionPopup: {
    position: 'absolute',
    bottom: '100%',
    left: 0,
    right: 0,
    marginBottom: '6px',
    maxHeight: '200px',
    overflowY: 'auto',
    borderRadius: '8px',
    border: '1px solid var(--vscode-panel-border, #3f3f46)',
    backgroundColor: 'var(--vscode-editorWidget-background, #202024)',
    boxShadow: '0 6px 20px rgba(0, 0, 0, 0.35)',
    padding: '4px',
    zIndex: 20,
  },
  mentionItem: {
    display: 'flex',
    alignItems: 'center',
    width: '100%',
    textAlign: 'left',
    padding: '5px 8px',
    borderRadius: '5px',
    border: 'none',
    backgroundColor: 'transparent',
    color: 'var(--vscode-foreground, #e4e4e7)',
    fontFamily: 'var(--vscode-editor-font-family, monospace)',
    fontSize: '12px',
    cursor: 'pointer',
  },
  mentionItemActive: {
    backgroundColor: 'var(--vscode-list-activeSelectionBackground, rgba(37,99,235,0.28))',
  },
  contextRow: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '6px',
  },
  chip: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    padding: '2px 8px',
    borderRadius: '999px',
    fontSize: '11px',
    border: '1px solid var(--vscode-panel-border, #3f3f46)',
    backgroundColor: 'rgba(96, 165, 250, 0.12)',
    color: 'var(--vscode-foreground, #e4e4e7)',
  },
  chipDismiss: {
    border: 'none',
    backgroundColor: 'transparent',
    color: 'var(--vscode-descriptionForeground, #a1a1aa)',
    cursor: 'pointer',
    padding: 0,
    fontSize: '12px',
    lineHeight: 1,
  },
  card: {
    width: '100%',
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    padding: '8px 10px',
    borderRadius: '10px',
    border: '1px solid var(--vscode-input-border, #3f3f46)',
    backgroundColor: 'var(--vscode-input-background, rgba(128,128,128,0.12))',
    boxSizing: 'border-box',
  },
  textarea: {
    width: '100%',
    resize: 'none',
    border: 'none',
    outline: 'none',
    backgroundColor: 'transparent',
    color: 'var(--vscode-input-foreground, #e4e4e7)',
    fontFamily: 'var(--vscode-font-family, system-ui, sans-serif)',
    fontSize: 'var(--vscode-font-size, 13px)',
    lineHeight: 1.45,
    minHeight: '38px',
    maxHeight: '160px',
    boxSizing: 'border-box',
  },
  footer: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
  },
  hint: {
    fontSize: '11px',
    color: 'var(--vscode-descriptionForeground, #a1a1aa)',
  },
  sendBtn: {
    padding: '4px 12px',
    borderRadius: '6px',
    border: 'none',
    cursor: 'pointer',
    fontSize: '12px',
    fontWeight: 500,
    color: 'var(--vscode-button-foreground, #ffffff)',
    backgroundColor: 'var(--vscode-button-background, #2563eb)',
  },
  stopBtn: {
    padding: '4px 12px',
    borderRadius: '6px',
    border: '1px solid var(--vscode-panel-border, #3f3f46)',
    cursor: 'pointer',
    fontSize: '12px',
    fontWeight: 500,
    color: 'var(--vscode-foreground, #e4e4e7)',
    backgroundColor: 'rgba(239, 68, 68, 0.2)',
  },
});

interface MentionMatch {
  startIndex: number;
  query: string;
}

function findMentionAtCursor(value: string, cursorPos: number): MentionMatch | null {
  const before = value.slice(0, cursorPos);
  const match = /(?:^|\s)@([^\s@]*)$/.exec(before);
  if (!match) {
    return null;
  }
  const atOffset = before.lastIndexOf('@');
  return {
    startIndex: atOffset,
    query: match[1] ?? '',
  };
}

export function Composer(props: {
  isStreaming: boolean;
  selection: EditorSelectionContext | null;
  workspaceFiles: WorkspaceFileItem[];
  onSend: (
    text: string,
    options: { mentions: string[]; selection: EditorSelectionContext | null }
  ) => void;
  onCancel: () => void;
}) {
  const [text, setText] = createSignal('');
  const [mentions, setMentions] = createSignal<string[]>([]);
  const [includeSelection, setIncludeSelection] = createSignal(true);
  const [mentionMatch, setMentionMatch] = createSignal<MentionMatch | null>(null);
  const [selectedIndex, setSelectedIndex] = createSignal(0);

  let textareaRef: HTMLTextAreaElement | undefined;

  createEffect(() => {
    if (props.selection) {
      setIncludeSelection(true);
    }
  });

  const resize = () => {
    if (!textareaRef) {
      return;
    }
    textareaRef.style.height = 'auto';
    textareaRef.style.height = `${Math.min(textareaRef.scrollHeight, 160)}px`;
  };

  const updateMentionQuery = () => {
    if (!textareaRef) {
      setMentionMatch(null);
      return;
    }
    const cursor = textareaRef.selectionStart ?? text().length;
    const match = findMentionAtCursor(text(), cursor);
    setMentionMatch(match);
    if (match) {
      setSelectedIndex(0);
      postToExtension({
        type: 'webview/searchFiles',
        payload: { query: match.query },
      });
    }
  };

  const applyMention = (file: WorkspaceFileItem) => {
    const match = mentionMatch();
    if (!match || !textareaRef) {
      return;
    }
    const cursor = textareaRef.selectionStart ?? text().length;
    const current = text();
    const inserted = `@${file.relativePath} `;
    const nextValue =
      current.slice(0, match.startIndex) + inserted + current.slice(cursor);
    setText(nextValue);
    setMentions((prev) =>
      prev.includes(file.relativePath) ? prev : [...prev, file.relativePath]
    );
    setMentionMatch(null);
    resize();
    queueMicrotask(() => {
      if (!textareaRef) {
        return;
      }
      const nextPos = match.startIndex + inserted.length;
      textareaRef.focus();
      textareaRef.setSelectionRange(nextPos, nextPos);
    });
  };

  const submit = () => {
    const value = text().trim();
    if (!value || props.isStreaming) {
      return;
    }
    const activeSelection = includeSelection() ? props.selection : null;
    props.onSend(value, {
      mentions: mentions(),
      selection: activeSelection,
    });
    setText('');
    setMentions([]);
    setMentionMatch(null);
    if (textareaRef) {
      textareaRef.style.height = '38px';
    }
  };

  const showMentionPopup = () =>
    Boolean(mentionMatch()) && props.workspaceFiles.length > 0;

  return (
    <div {...stylex.props(styles.wrapper)}>
      <div {...stylex.props(styles.container)}>
        <Show when={showMentionPopup()}>
          <div {...stylex.props(styles.mentionPopup)}>
            <For each={props.workspaceFiles}>
              {(file, index) => (
                <button
                  type="button"
                  {...stylex.props(
                    styles.mentionItem,
                    index() === selectedIndex() && styles.mentionItemActive
                  )}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applyMention(file);
                  }}
                >
                  {file.relativePath}
                </button>
              )}
            </For>
          </div>
        </Show>

        <Show when={(includeSelection() && props.selection) || mentions().length > 0}>
          <div {...stylex.props(styles.contextRow)}>
            <Show when={includeSelection() && props.selection}>
              {(sel) => (
                <span {...stylex.props(styles.chip)}>
                  <span>
                    Selection: {sel().relativePath}:{sel().startLine}-{sel().endLine}
                  </span>
                  <button
                    type="button"
                    {...stylex.props(styles.chipDismiss)}
                    onClick={() => setIncludeSelection(false)}
                  >
                    ×
                  </button>
                </span>
              )}
            </Show>
            <For each={mentions()}>
              {(file) => (
                <span {...stylex.props(styles.chip)}>
                  <span>@{file}</span>
                  <button
                    type="button"
                    {...stylex.props(styles.chipDismiss)}
                    onClick={() =>
                      setMentions((prev) => prev.filter((item) => item !== file))
                    }
                  >
                    ×
                  </button>
                </span>
              )}
            </For>
          </div>
        </Show>

        <div {...stylex.props(styles.card)}>
          <textarea
            ref={textareaRef}
            rows={1}
            value={text()}
            placeholder="Ask agy acp... (@ to mention files, Enter to send)"
            {...stylex.props(styles.textarea)}
            onInput={(e) => {
              setText(e.currentTarget.value);
              resize();
              updateMentionQuery();
            }}
            onClick={() => updateMentionQuery()}
            onKeyDown={(e) => {
              if (showMentionPopup()) {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setSelectedIndex((i) =>
                    (i + 1) % props.workspaceFiles.length
                  );
                  return;
                }
                if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setSelectedIndex((i) =>
                    (i - 1 + props.workspaceFiles.length) % props.workspaceFiles.length
                  );
                  return;
                }
                if (e.key === 'Enter' || e.key === 'Tab') {
                  const picked = props.workspaceFiles[selectedIndex()];
                  if (picked) {
                    e.preventDefault();
                    applyMention(picked);
                    return;
                  }
                }
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setMentionMatch(null);
                  return;
                }
              }
              if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
          />
          <div {...stylex.props(styles.footer)}>
            <span {...stylex.props(styles.hint)}>
              @ mention files · Enter send · Shift+Enter newline
            </span>
            <Show
              when={!props.isStreaming}
              fallback={
                <button
                  type="button"
                  {...stylex.props(styles.stopBtn)}
                  onClick={() => props.onCancel()}
                >
                  Stop
                </button>
              }
            >
              <button
                type="button"
                {...stylex.props(styles.sendBtn)}
                onClick={submit}
              >
                Send
              </button>
            </Show>
          </div>
        </div>
      </div>
    </div>
  );
}
