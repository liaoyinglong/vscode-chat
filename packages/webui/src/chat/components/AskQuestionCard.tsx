import * as stylex from '@stylexjs/stylex';
import { createMemo, createSignal, For, Show } from 'solid-js';
import {
  formatQuestionAnswers,
  parseQuestionSelections,
  type ParsedQuestionItem,
  type StructuredQuestionsData,
} from '../utils/toolCallFormat';

const styles = stylex.create({
  card: {
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
    padding: '10px 12px',
    borderRadius: '10px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 18%, transparent)',
    backgroundColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 4%, transparent)',
  },
  cardMuted: {
    opacity: 0.72,
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
  },
  headerLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    fontSize: '11.5px',
    fontWeight: 600,
    color: 'var(--vscode-foreground, #e4e4e7)',
  },
  badge: {
    fontSize: '10px',
    fontWeight: 600,
    padding: '1px 6px',
    borderRadius: '999px',
    backgroundColor: 'color-mix(in srgb, var(--vscode-textLink-foreground, #3b82f6) 16%, transparent)',
    color: 'var(--vscode-textLink-foreground, #3b82f6)',
    textTransform: 'uppercase',
    letterSpacing: '0.03em',
  },
  answeredBadge: {
    fontSize: '10.5px',
    fontWeight: 500,
    padding: '1px 7px',
    borderRadius: '999px',
    backgroundColor: 'color-mix(in srgb, var(--vscode-testing-iconPassed, #10b981) 14%, transparent)',
    color: 'var(--vscode-testing-iconPassed, #10b981)',
  },
  questionBlock: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
  },
  questionTitleRow: {
    display: 'flex',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: '8px',
  },
  questionTitle: {
    fontSize: '12.5px',
    fontWeight: 500,
    lineHeight: 1.4,
    color: 'var(--vscode-foreground, #e4e4e7)',
  },
  questionMeta: {
    fontSize: '10.5px',
    color: 'var(--vscode-descriptionForeground, #71717a)',
    flexShrink: 0,
  },
  optionList: {
    display: 'flex',
    flexDirection: 'column',
    gap: '5px',
  },
  optionBtn: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '8px',
    width: '100%',
    padding: '7px 10px',
    borderRadius: '8px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 14%, transparent)',
    backgroundColor: {
      default: 'transparent',
      ':hover': 'color-mix(in srgb, var(--vscode-foreground, #888) 7%, transparent)',
    },
    color: 'var(--vscode-foreground, #e4e4e7)',
    fontSize: '12.5px',
    lineHeight: 1.4,
    textAlign: 'left',
    cursor: 'pointer',
    transition: 'background-color 120ms ease, border-color 120ms ease',
  },
  optionBtnSelected: {
    borderColor: 'var(--vscode-textLink-foreground, #3b82f6)',
    backgroundColor: 'color-mix(in srgb, var(--vscode-textLink-foreground, #3b82f6) 13%, transparent)',
  },
  optionBtnDisabled: {
    cursor: 'default',
    backgroundColor: {
      default: 'transparent',
      ':hover': 'transparent',
    },
  },
  optionIndex: {
    fontSize: '11px',
    fontFamily: 'var(--vscode-editor-font-family, monospace)',
    color: 'var(--vscode-descriptionForeground, #71717a)',
    flexShrink: 0,
    paddingTop: '1px',
  },
  optionIndexSelected: {
    color: 'var(--vscode-textLink-foreground, #3b82f6)',
    fontWeight: 600,
  },
  optionLabel: {
    flex: 1,
    minWidth: 0,
  },
  recommendedTag: {
    fontSize: '10px',
    fontWeight: 500,
    padding: '0 5px',
    borderRadius: '4px',
    backgroundColor: 'color-mix(in srgb, var(--vscode-testing-iconPassed, #10b981) 14%, transparent)',
    color: 'var(--vscode-testing-iconPassed, #10b981)',
    flexShrink: 0,
    marginTop: '1px',
  },
  selectedTag: {
    fontSize: '10px',
    fontWeight: 600,
    padding: '0 6px',
    borderRadius: '4px',
    backgroundColor: 'color-mix(in srgb, var(--vscode-textLink-foreground, #3b82f6) 18%, transparent)',
    color: 'var(--vscode-textLink-foreground, #3b82f6)',
    flexShrink: 0,
    marginTop: '1px',
  },
  optionBtnUnselectedLocked: {
    opacity: 0.55,
  },
  footer: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    paddingTop: '2px',
  },
  footerHint: {
    fontSize: '11px',
    color: 'var(--vscode-descriptionForeground, #71717a)',
  },
  sendBtn: {
    height: '26px',
    padding: '0 12px',
    borderRadius: '6px',
    borderWidth: 0,
    borderStyle: 'none',
    backgroundColor: {
      default: 'var(--vscode-button-background, #2563eb)',
      ':hover': 'var(--vscode-button-hoverBackground, #1d4ed8)',
    },
    color: 'var(--vscode-button-foreground, #ffffff)',
    fontSize: '12px',
    fontWeight: 500,
    cursor: 'pointer',
    transition: 'opacity 120ms ease',
  },
  sendBtnDisabled: {
    opacity: 0.45,
    cursor: 'not-allowed',
  },
  answerOutput: {
    margin: 0,
    padding: '6px 8px',
    borderRadius: '6px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 12%, transparent)',
    backgroundColor: 'var(--vscode-textCodeBlock-background, rgba(0, 0, 0, 0.14))',
    fontFamily: 'var(--vscode-editor-font-family, monospace)',
    fontSize: '11px',
    lineHeight: 1.45,
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
  },
  otherRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    width: '100%',
    padding: '6px 10px',
    borderRadius: '8px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 14%, transparent)',
    boxSizing: 'border-box',
    transition: 'border-color 120ms ease, background-color 120ms ease',
  },
  otherRowActive: {
    borderColor: 'var(--vscode-textLink-foreground, #3b82f6)',
    backgroundColor: 'color-mix(in srgb, var(--vscode-textLink-foreground, #3b82f6) 10%, transparent)',
  },
  otherInput: {
    flex: 1,
    minWidth: 0,
    borderWidth: 0,
    borderStyle: 'none',
    backgroundColor: 'transparent',
    color: 'var(--vscode-foreground, #e4e4e7)',
    fontSize: '12.5px',
    lineHeight: 1.4,
    fontFamily: 'inherit',
    outline: 'none',
    padding: 0,
  },
});

const RECOMMENDED_PREFIX = /^\(Recommended\)\s*/i;

function splitRecommended(option: string): { label: string; recommended: boolean } {
  if (RECOMMENDED_PREFIX.test(option)) {
    return { label: option.replace(RECOMMENDED_PREFIX, ''), recommended: true };
  }
  return { label: option, recommended: false };
}

export function AskQuestionCard(props: {
  data: StructuredQuestionsData;
  answered?: boolean;
  answerText?: string;
  onSubmit?: (replyText: string) => void;
}) {
  const [selections, setSelections] = createSignal<string[][]>(
    props.data.questions.map(() => [])
  );
  const [otherTexts, setOtherTexts] = createSignal<string[]>(
    props.data.questions.map(() => '')
  );
  const [submitted, setSubmitted] = createSignal(false);

  const isLocked = () => Boolean(props.answered || submitted());

  const parsedSaved = createMemo(() =>
    props.answerText
      ? parseQuestionSelections(props.data.questions, props.answerText)
      : null
  );

  const hasSavedSelections = createMemo(() => {
    const saved = parsedSaved();
    if (!saved) {
      return false;
    }
    return (
      saved.selected.some((arr) => arr.length > 0) ||
      saved.others.some((text) => text.trim().length > 0)
    );
  });

  const displayedSelections = createMemo<string[][]>(() => {
    if (!submitted() && props.answered && hasSavedSelections() && parsedSaved()) {
      return parsedSaved()!.selected;
    }
    return selections();
  });

  const displayedOthers = createMemo<string[]>(() => {
    if (!submitted() && props.answered && hasSavedSelections() && parsedSaved()) {
      return parsedSaved()!.others;
    }
    return otherTexts();
  });

  const hasAnyDisplayChoice = createMemo(() =>
    displayedSelections().some((arr) => arr.length > 0) ||
    displayedOthers().some((text) => text.trim().length > 0)
  );

  const effectiveSelections = createMemo<string[][]>(() =>
    props.data.questions.map((_, qIdx) => {
      const preset = selections()[qIdx] ?? [];
      const custom = (otherTexts()[qIdx] ?? '').trim();
      return custom ? [...preset, custom] : preset;
    })
  );

  const answeredCount = createMemo(() =>
    effectiveSelections().filter((group) => group.length > 0).length
  );

  const canSubmit = () => !isLocked() && answeredCount() > 0 && Boolean(props.onSubmit);

  const toggleOption = (qIdx: number, question: ParsedQuestionItem, option: string) => {
    if (isLocked()) {
      return;
    }
    if (!question.isMultiSelect) {
      setOtherTexts((prev) => {
        const next = prev.slice();
        while (next.length <= qIdx) {
          next.push('');
        }
        next[qIdx] = '';
        return next;
      });
    }
    setSelections((prev) => {
      const next = prev.map((arr) => arr.slice());
      while (next.length <= qIdx) {
        next.push([]);
      }
      const current = next[qIdx];
      if (question.isMultiSelect) {
        next[qIdx] = current.includes(option)
          ? current.filter((item) => item !== option)
          : [...current, option];
      } else {
        next[qIdx] = current[0] === option ? [] : [option];
      }
      return next;
    });
  };

  const updateOtherText = (qIdx: number, question: ParsedQuestionItem, value: string) => {
    if (isLocked()) {
      return;
    }
    setOtherTexts((prev) => {
      const next = prev.slice();
      while (next.length <= qIdx) {
        next.push('');
      }
      next[qIdx] = value;
      return next;
    });
    if (!question.isMultiSelect && value.trim().length > 0) {
      setSelections((prev) => {
        const next = prev.map((arr) => arr.slice());
        while (next.length <= qIdx) {
          next.push([]);
        }
        next[qIdx] = [];
        return next;
      });
    }
  };

  const handleSubmit = () => {
    if (!canSubmit()) {
      return;
    }
    const replyText = formatQuestionAnswers(props.data.questions, effectiveSelections());
    if (!replyText.trim()) {
      return;
    }
    setSubmitted(true);
    props.onSubmit?.(replyText);
  };

  return (
    <div
      {...stylex.attrs(
        styles.card,
        (props.answered || submitted()) && !hasAnyDisplayChoice() && styles.cardMuted
      )}
    >
      <div {...stylex.attrs(styles.header)}>
        <div {...stylex.attrs(styles.headerLeft)}>
          <span {...stylex.attrs(styles.badge)}>Question</span>
          <span>
            {props.data.questions.length === 1
              ? 'Choose an option'
              : `${props.data.questions.length} questions`}
          </span>
        </div>
        <Show when={isLocked()}>
          <span {...stylex.attrs(styles.answeredBadge)}>Answered</span>
        </Show>
      </div>

      <For each={props.data.questions}>
        {(q, qIdx) => (
          <div {...stylex.attrs(styles.questionBlock)}>
            <div {...stylex.attrs(styles.questionTitleRow)}>
              <span {...stylex.attrs(styles.questionTitle)}>
                <Show when={props.data.questions.length > 1}>
                  <span>{qIdx() + 1}. </span>
                </Show>
                {q.question}
              </span>
              <Show when={q.isMultiSelect}>
                <span {...stylex.attrs(styles.questionMeta)}>Multi-select</span>
              </Show>
            </div>

            <div {...stylex.attrs(styles.optionList)}>
              <For each={q.options}>
                {(opt, optIdx) => {
                  const parsed = () => splitRecommended(opt);
                  const isSelected = () => (displayedSelections()[qIdx()] ?? []).includes(opt);
                  return (
                    <button
                      type="button"
                      disabled={isLocked()}
                      aria-pressed={isSelected() ? 'true' : 'false'}
                      {...stylex.attrs(
                        styles.optionBtn,
                        (displayedSelections()[qIdx()] ?? []).includes(opt) &&
                          styles.optionBtnSelected,
                        (props.answered || submitted()) && styles.optionBtnDisabled,
                        (props.answered || submitted()) &&
                          hasAnyDisplayChoice() &&
                          !(displayedSelections()[qIdx()] ?? []).includes(opt) &&
                          styles.optionBtnUnselectedLocked
                      )}
                      onClick={() => toggleOption(qIdx(), q, opt)}
                    >
                      <span
                        {...stylex.attrs(
                          styles.optionIndex,
                          (displayedSelections()[qIdx()] ?? []).includes(opt) &&
                            styles.optionIndexSelected
                        )}
                      >
                        [{optIdx() + 1}]
                      </span>
                      <span {...stylex.attrs(styles.optionLabel)}>{parsed().label}</span>
                      <Show
                        when={isLocked() && (displayedSelections()[qIdx()] ?? []).includes(opt)}
                        fallback={
                          <Show when={parsed().recommended}>
                            <span {...stylex.attrs(styles.recommendedTag)}>Recommended</span>
                          </Show>
                        }
                      >
                        <span {...stylex.attrs(styles.selectedTag)}>Selected</span>
                      </Show>
                    </button>
                  );
                }}
              </For>
              <Show when={!isLocked() || (displayedOthers()[qIdx()] ?? '').trim().length > 0}>
                <div
                  {...stylex.attrs(
                    styles.otherRow,
                    (displayedOthers()[qIdx()] ?? '').trim().length > 0 && styles.otherRowActive
                  )}
                >
                  <span
                    {...stylex.attrs(
                      styles.optionIndex,
                      (displayedOthers()[qIdx()] ?? '').trim().length > 0 &&
                        styles.optionIndexSelected
                    )}
                  >
                    Other
                  </span>
                  <input
                    type="text"
                    disabled={isLocked()}
                    placeholder="Type a custom answer..."
                    value={displayedOthers()[qIdx()] ?? ''}
                    {...stylex.attrs(styles.otherInput)}
                    onInput={(e) => updateOtherText(qIdx(), q, e.currentTarget.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.isComposing && canSubmit()) {
                        e.preventDefault();
                        handleSubmit();
                      }
                    }}
                  />
                  <Show when={isLocked() && (displayedOthers()[qIdx()] ?? '').trim().length > 0}>
                    <span {...stylex.attrs(styles.selectedTag)}>Selected</span>
                  </Show>
                </div>
              </Show>
            </div>
          </div>
        )}
      </For>

      <Show when={!isLocked()}>
        <div {...stylex.attrs(styles.footer)}>
          <span {...stylex.attrs(styles.footerHint)}>
            {answeredCount() > 0
              ? `${answeredCount()}/${props.data.questions.length} selected`
              : 'Select an option to reply'}
          </span>
          <button
            type="button"
            disabled={!canSubmit()}
            {...stylex.attrs(
              styles.sendBtn,
              (props.answered || submitted() || answeredCount() === 0 || !props.onSubmit) &&
                styles.sendBtnDisabled
            )}
            onClick={handleSubmit}
          >
            Send
          </button>
        </div>
      </Show>

      <Show when={isLocked() && props.data.output}>
        {(output) => <pre {...stylex.attrs(styles.answerOutput)}>{output()}</pre>}
      </Show>
    </div>
  );
}
