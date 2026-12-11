import * as stylex from '@stylexjs/stylex';
import { createEffect, createSignal, For, Show } from 'solid-js';
import type { SectionDisplayMode } from '../../shared/protocol';
import type { ChatTurn } from '../types';
import { ImagePreviewModal, type PreviewImageItem } from './ImagePreviewModal';
import { MarkdownRenderer } from './MarkdownRenderer';
import { ToolCallGroup } from './ToolCallCard';

const styles = stylex.create({
  scroller: {
    flex: 1,
    overflowY: 'auto',
    padding: '18px 16px 12px 16px',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
  },
  track: {
    width: '100%',
    maxWidth: '740px',
    display: 'flex',
    flexDirection: 'column',
    gap: '20px',
  },
  userRow: {
    display: 'flex',
    justifyContent: 'flex-end',
  },
  userBubble: {
    maxWidth: '86%',
    padding: '10px 14px',
    borderRadius: '16px 16px 4px 16px',
    backgroundColor: 'var(--vscode-editorWidget-background, rgba(128, 128, 128, 0.1))',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'var(--vscode-panel-border, rgba(128, 128, 128, 0.18))',
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
    lineHeight: 1.55,
    fontSize: 'var(--vscode-font-size, 13px)',
  },
  userImages: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '6px',
  },
  userImageCard: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    padding: '3px 7px 3px 3px',
    borderRadius: '8px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 14%, transparent)',
    backgroundColor: {
      default: 'rgba(128, 128, 128, 0.08)',
      ':hover': 'rgba(128, 128, 128, 0.16)',
    },
    cursor: 'pointer',
    color: 'inherit',
  },
  userImageThumb: {
    width: '36px',
    height: '36px',
    borderRadius: '6px',
    objectFit: 'cover',
    display: 'block',
  },
  userImageLabel: {
    fontFamily: 'var(--vscode-editor-font-family, monospace)',
    fontSize: '11px',
    color: 'var(--vscode-descriptionForeground, #71717a)',
  },
  assistantRow: {
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
  },
  thoughtBox: {
    borderRadius: '10px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'var(--vscode-panel-border, rgba(128, 128, 128, 0.18))',
    backgroundColor: 'rgba(128, 128, 128, 0.04)',
    overflow: 'hidden',
  },
  thoughtToggle: {
    width: '100%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '6px 10px',
    borderWidth: 0,
    borderStyle: 'none',
    backgroundColor: 'transparent',
    color: 'var(--vscode-descriptionForeground, #71717a)',
    fontSize: '12px',
    cursor: 'pointer',
    textAlign: 'left',
  },
  thoughtBody: {
    padding: '8px 10px 10px 10px',
    borderTopWidth: '1px',
    borderTopStyle: 'solid',
    borderTopColor: 'var(--vscode-panel-border, rgba(128, 128, 128, 0.14))',
    fontSize: '12px',
    color: 'var(--vscode-descriptionForeground, #71717a)',
    whiteSpace: 'pre-wrap',
    lineHeight: 1.5,
  },
  streamingBadge: {
    fontSize: '12px',
    color: 'var(--vscode-descriptionForeground, #71717a)',
    fontStyle: 'italic',
  },
  errorBanner: {
    padding: '9px 12px',
    borderRadius: '10px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'var(--vscode-inputValidation-errorBorder, rgba(239, 68, 68, 0.45))',
    backgroundColor: 'var(--vscode-inputValidation-errorBackground, rgba(239, 68, 68, 0.1))',
    color: 'var(--vscode-errorForeground, #ef4444)',
    fontSize: '12px',
  },
});

function AssistantTurnView(props: {
  turn: ChatTurn;
  toolCallsDefaultState: SectionDisplayMode;
  thoughtDefaultState: SectionDisplayMode;
}) {
  const [thoughtOpen, setThoughtOpen] = createSignal(props.thoughtDefaultState === 'expanded');

  createEffect(() => {
    if (props.thoughtDefaultState === 'expanded') {
      setThoughtOpen(true);
    } else if (props.thoughtDefaultState === 'collapsed') {
      setThoughtOpen(false);
    }
  });

  return (
    <div {...stylex.props(styles.assistantRow)}>
      <Show
        when={
          props.thoughtDefaultState !== 'hidden' &&
          props.turn.thought &&
          props.turn.thought.length > 0
        }
      >
        <div {...stylex.props(styles.thoughtBox)}>
          <button
            type="button"
            {...stylex.props(styles.thoughtToggle)}
            onClick={() => setThoughtOpen((prev) => !prev)}
          >
            <span>{props.turn.isStreaming ? 'Thinking...' : 'Thought process'}</span>
            <span>{thoughtOpen() ? 'Hide' : 'Show'}</span>
          </button>
          <Show when={thoughtOpen()}>
            <div {...stylex.props(styles.thoughtBody)}>{props.turn.thought}</div>
          </Show>
        </div>
      </Show>

      <Show
        when={
          props.toolCallsDefaultState !== 'hidden' &&
          props.turn.toolCalls &&
          props.turn.toolCalls.length > 0
        }
      >
        <ToolCallGroup
          items={props.turn.toolCalls!}
          isStreaming={props.turn.isStreaming}
          defaultExpanded={props.toolCallsDefaultState === 'expanded'}
        />
      </Show>

      <Show when={props.turn.text.length > 0}>
        <MarkdownRenderer text={props.turn.text} />
      </Show>

      <Show when={props.turn.error}>
        <div {...stylex.props(styles.errorBanner)}>{props.turn.error}</div>
      </Show>

      <Show when={props.turn.isStreaming && props.turn.text.length === 0}>
        <div {...stylex.props(styles.streamingBadge)}>Thinking...</div>
      </Show>
    </div>
  );
}

export function ChatTimeline(props: {
  turns: ChatTurn[];
  toolCallsDefaultState: SectionDisplayMode;
  thoughtDefaultState: SectionDisplayMode;
}) {
  let scrollerRef: HTMLDivElement | undefined;
  const [previewState, setPreviewState] = createSignal<{
    images: PreviewImageItem[];
    index: number;
  } | null>(null);

  createEffect(() => {
    const count = props.turns.length;
    const lastTextLen = props.turns[count - 1]?.text.length ?? 0;
    void lastTextLen;
    if (!scrollerRef) {
      return;
    }
    const distanceFromBottom =
      scrollerRef.scrollHeight - scrollerRef.scrollTop - scrollerRef.clientHeight;
    if (distanceFromBottom < 140) {
      scrollerRef.scrollTop = scrollerRef.scrollHeight;
    }
  });

  return (
    <div ref={scrollerRef} {...stylex.props(styles.scroller)}>
      <div {...stylex.props(styles.track)}>
        <For each={props.turns}>
          {(turn) => (
            <Show
              when={turn.role === 'user'}
              fallback={
                <AssistantTurnView
                  turn={turn}
                  toolCallsDefaultState={props.toolCallsDefaultState}
                  thoughtDefaultState={props.thoughtDefaultState}
                />
              }
            >
              <div {...stylex.props(styles.userRow)}>
                <div {...stylex.props(styles.userBubble)}>
                  <Show when={turn.images && turn.images.length > 0}>
                    <div {...stylex.props(styles.userImages)}>
                      <For each={turn.images}>
                        {(img, index) => (
                          <button
                            type="button"
                            aria-label={`Preview ${img.token}`}
                            {...stylex.props(styles.userImageCard)}
                            title={`Click to preview ${img.name ?? img.token}`}
                            onClick={() =>
                              setPreviewState({
                                images: turn.images ?? [],
                                index: index(),
                              })
                            }
                          >
                            <img
                              src={img.dataUrl}
                              alt={img.token}
                              {...stylex.props(styles.userImageThumb)}
                            />
                            <span {...stylex.props(styles.userImageLabel)}>{img.token}</span>
                          </button>
                        )}
                      </For>
                    </div>
                  </Show>
                  <div>{turn.text}</div>
                </div>
              </div>
            </Show>
          )}
        </For>
      </div>

      <Show when={previewState()}>
        {(state) => (
          <ImagePreviewModal
            images={state().images}
            index={state().index}
            onChangeIndex={(next) =>
              setPreviewState((prev) => (prev ? { ...prev, index: next } : null))
            }
            onClose={() => setPreviewState(null)}
          />
        )}
      </Show>
    </div>
  );
}
