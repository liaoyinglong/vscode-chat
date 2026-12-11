import * as stylex from '@stylexjs/stylex';
import { createEffect, createSignal, For, Show } from 'solid-js';
import type { ChatTurn } from '../types';
import { MarkdownRenderer } from './MarkdownRenderer';
import { ToolCallCard } from './ToolCallCard';

const styles = stylex.create({
  scroller: {
    flex: 1,
    overflowY: 'auto',
    padding: '14px 12px',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
  },
  track: {
    width: '100%',
    maxWidth: '780px',
    display: 'flex',
    flexDirection: 'column',
    gap: '16px',
  },
  emptyState: {
    margin: 'auto',
    textAlign: 'center',
    maxWidth: '340px',
    color: 'var(--vscode-descriptionForeground, #a1a1aa)',
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
  },
  emptyTitle: {
    fontSize: '14px',
    fontWeight: 600,
    color: 'var(--vscode-foreground, #e4e4e7)',
  },
  userRow: {
    display: 'flex',
    justifyContent: 'flex-end',
  },
  userBubble: {
    maxWidth: '88%',
    padding: '9px 13px',
    borderRadius: '14px',
    backgroundColor: 'var(--vscode-input-background, rgba(128,128,128,0.16))',
    border: '1px solid var(--vscode-panel-border, rgba(128,128,128,0.2))',
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
    lineHeight: 1.5,
  },
  assistantRow: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  },
  thoughtBox: {
    borderRadius: '6px',
    border: '1px solid var(--vscode-panel-border, #27272a)',
    backgroundColor: 'rgba(128, 128, 128, 0.06)',
    overflow: 'hidden',
  },
  thoughtToggle: {
    width: '100%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '5px 10px',
    border: 'none',
    backgroundColor: 'transparent',
    color: 'var(--vscode-descriptionForeground, #a1a1aa)',
    fontSize: '11px',
    cursor: 'pointer',
    textAlign: 'left',
  },
  thoughtBody: {
    padding: '6px 10px 8px 10px',
    borderTop: '1px solid var(--vscode-panel-border, #27272a)',
    fontSize: '12px',
    color: 'var(--vscode-descriptionForeground, #a1a1aa)',
    whiteSpace: 'pre-wrap',
    lineHeight: 1.45,
  },
  streamingBadge: {
    fontSize: '11px',
    color: 'var(--vscode-descriptionForeground, #a1a1aa)',
    fontStyle: 'italic',
  },
  errorBanner: {
    padding: '8px 10px',
    borderRadius: '6px',
    border: '1px solid var(--vscode-inputValidation-errorBorder, #ef4444)',
    backgroundColor: 'var(--vscode-inputValidation-errorBackground, rgba(239,68,68,0.12))',
    color: 'var(--vscode-errorForeground, #fca5a5)',
    fontSize: '12px',
  },
});

function AssistantTurnView(props: { turn: ChatTurn }) {
  const [thoughtOpen, setThoughtOpen] = createSignal(false);

  return (
    <div {...stylex.props(styles.assistantRow)}>
      <Show when={props.turn.thought && props.turn.thought.length > 0}>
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

      <Show when={props.turn.toolCalls && props.turn.toolCalls.length > 0}>
        <For each={props.turn.toolCalls}>
          {(toolCall) => <ToolCallCard item={toolCall} />}
        </For>
      </Show>

      <Show when={props.turn.text.length > 0}>
        <MarkdownRenderer text={props.turn.text} />
      </Show>

      <Show when={props.turn.error}>
        <div {...stylex.props(styles.errorBanner)}>{props.turn.error}</div>
      </Show>

      <Show when={props.turn.isStreaming && props.turn.text.length === 0}>
        <div {...stylex.props(styles.streamingBadge)}>Generating response...</div>
      </Show>
    </div>
  );
}

export function ChatTimeline(props: { turns: ChatTurn[] }) {
  let scrollerRef: HTMLDivElement | undefined;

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
      <Show
        when={props.turns.length > 0}
        fallback={
          <div {...stylex.props(styles.emptyState)}>
            <div {...stylex.props(styles.emptyTitle)}>VSCode Chat (agy acp)</div>
            <div>Ask about your workspace, edit files, or inspect diffs directly in VSCode.</div>
          </div>
        }
      >
        <div {...stylex.props(styles.track)}>
          <For each={props.turns}>
            {(turn) => (
              <Show
                when={turn.role === 'user'}
                fallback={<AssistantTurnView turn={turn} />}
              >
                <div {...stylex.props(styles.userRow)}>
                  <div {...stylex.props(styles.userBubble)}>{turn.text}</div>
                </div>
              </Show>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}
