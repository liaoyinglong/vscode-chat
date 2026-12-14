import * as stylex from '@stylexjs/stylex';
import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from 'solid-js';
import type { CacheDropInfo, SectionDisplayMode } from '@vscode-chat/shared/protocol';
import type { ChatTurn } from '../types';
import { ChangedFilesBar } from './ChangedFilesBar';
import { ArrowDownIcon, CheckIcon, CopyIcon, EditIcon, QuoteIcon, RefreshIcon } from './Icons';
import { ImagePreviewModal, type PreviewImageItem } from './ImagePreviewModal';
import { MarkdownRenderer } from './MarkdownRenderer';
import { ToolCallGroup } from './ToolCallCard';
import { ToolCallDetailModal } from './ToolCallDetailModal';

const styles = stylex.create({
  stage: {
    position: 'relative',
    flex: 1,
    minHeight: 0,
    display: 'flex',
    flexDirection: 'column',
  },
  scroller: {
    flex: 1,
    overflowY: 'auto',
    overflowAnchor: 'none',
    padding: '18px 16px 12px 16px',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
  },
  scrollBottomBtn: {
    position: 'absolute',
    right: '18px',
    bottom: '12px',
    zIndex: 25,
    display: 'inline-flex',
    alignItems: 'center',
    gap: '5px',
    height: '28px',
    padding: '0 10px',
    borderRadius: '999px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 18%, transparent)',
    backgroundColor:
      'var(--vscode-editorWidget-background, var(--vscode-editor-background, #1e1e22))',
    color: 'var(--vscode-foreground, #e4e4e7)',
    boxShadow: '0 4px 14px rgba(0, 0, 0, 0.22)',
    fontSize: '11.5px',
    fontWeight: 500,
    cursor: 'pointer',
    transition: 'background-color 120ms ease, transform 120ms ease',
  },
  scrollBottomDot: {
    width: '6px',
    height: '6px',
    borderRadius: '999px',
    backgroundColor: 'var(--vscode-textLink-foreground, #3b82f6)',
    flexShrink: 0,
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
    flexDirection: 'column',
    alignItems: 'flex-end',
    gap: '4px',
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
    fontSize: 'var(--chat-font-size, 14px)',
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
  userQuoteBlock: {
    padding: '5px 9px',
    borderRadius: '6px',
    borderLeftWidth: '2px',
    borderLeftStyle: 'solid',
    borderLeftColor: 'var(--vscode-textLink-foreground, #3b82f6)',
    backgroundColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 6%, transparent)',
    fontSize: '12px',
    lineHeight: 1.45,
    color: 'var(--vscode-descriptionForeground, #71717a)',
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
  },
  userContentStack: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
  },
  selectionFloatBtn: {
    position: 'fixed',
    zIndex: 50,
    display: 'inline-flex',
    alignItems: 'center',
    gap: '5px',
    height: '28px',
    padding: '0 10px',
    borderRadius: '8px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 18%, transparent)',
    backgroundColor:
      'var(--vscode-editorWidget-background, var(--vscode-editor-background, #1e1e22))',
    color: 'var(--vscode-foreground, #e4e4e7)',
    boxShadow: '0 6px 18px rgba(0, 0, 0, 0.24)',
    fontSize: '12px',
    fontWeight: 500,
    cursor: 'pointer',
    transform: 'translate(-50%, -100%)',
    transition: 'background-color 120ms ease',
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
  turnMeta: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    fontSize: '11px',
    lineHeight: 1.3,
    color: 'var(--vscode-descriptionForeground, #71717a)',
    fontVariantNumeric: 'tabular-nums',
    userSelect: 'none',
  },
  turnMetaRight: {
    justifyContent: 'flex-end',
    paddingRight: '2px',
  },
  turnTime: {
    opacity: 0.78,
  },
  turnDuration: {
    opacity: 0.78,
  },
  copyBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '3px',
    height: '20px',
    padding: '0 5px',
    borderRadius: '5px',
    borderWidth: 0,
    borderStyle: 'none',
    backgroundColor: {
      default: 'transparent',
      ':hover': 'color-mix(in srgb, var(--vscode-foreground, #888) 10%, transparent)',
    },
    color: {
      default: 'var(--vscode-descriptionForeground, #71717a)',
      ':hover': 'var(--vscode-foreground, #e4e4e7)',
    },
    fontSize: '11px',
    cursor: 'pointer',
    transition: 'background-color 120ms ease, color 120ms ease',
  },
  copyBtnCopied: {
    color: 'var(--vscode-testing-iconPassed, #10b981)',
  },
  keepaliveGroup: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '6px',
    margin: '4px 0',
  },
  keepaliveDividerRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    width: '100%',
  },
  keepaliveLine: {
    flex: 1,
    height: '1px',
    backgroundColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 10%, transparent)',
  },
  keepaliveToggle: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    height: '22px',
    padding: '0 10px',
    borderRadius: '999px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: {
      default: 'color-mix(in srgb, var(--vscode-foreground, #888) 14%, transparent)',
      ':hover': 'color-mix(in srgb, var(--vscode-foreground, #888) 26%, transparent)',
    },
    backgroundColor: {
      default: 'color-mix(in srgb, var(--vscode-foreground, #888) 4%, transparent)',
      ':hover': 'color-mix(in srgb, var(--vscode-foreground, #888) 8%, transparent)',
    },
    color: 'var(--vscode-descriptionForeground, #71717a)',
    fontSize: '11px',
    fontVariantNumeric: 'tabular-nums',
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    transition: 'background-color 120ms ease, border-color 120ms ease',
  },
  keepaliveDot: {
    width: '6px',
    height: '6px',
    borderRadius: '999px',
    backgroundColor: 'var(--vscode-testing-iconPassed, #10b981)',
    opacity: 0.85,
    flexShrink: 0,
  },
  keepaliveTitle: {
    fontWeight: 500,
    color: 'var(--vscode-foreground, #e4e4e7)',
    opacity: 0.82,
  },
  keepaliveMeta: {
    opacity: 0.78,
  },
  cacheDropPill: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    height: '22px',
    padding: '0 10px',
    borderRadius: '999px',
    borderWidth: '1px',
    borderStyle: 'solid',
    fontSize: '11px',
    fontVariantNumeric: 'tabular-nums',
    whiteSpace: 'nowrap',
  },
  cacheDropWarn: {
    borderColor: 'color-mix(in srgb, var(--vscode-editorWarning-foreground, #f59e0b) 42%, transparent)',
    backgroundColor: 'color-mix(in srgb, var(--vscode-editorWarning-foreground, #f59e0b) 10%, transparent)',
    color: 'var(--vscode-editorWarning-foreground, #f59e0b)',
  },
  cacheDropDanger: {
    borderColor: 'color-mix(in srgb, var(--vscode-errorForeground, #ef4444) 42%, transparent)',
    backgroundColor: 'color-mix(in srgb, var(--vscode-errorForeground, #ef4444) 10%, transparent)',
    color: 'var(--vscode-errorForeground, #ef4444)',
  },
  cacheDropDotWarn: {
    backgroundColor: 'var(--vscode-editorWarning-foreground, #f59e0b)',
  },
  cacheDropDotDanger: {
    backgroundColor: 'var(--vscode-errorForeground, #ef4444)',
  },
  keepaliveList: {
    display: 'flex',
    flexDirection: 'column',
    gap: '3px',
    padding: '6px 10px',
    borderRadius: '8px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 12%, transparent)',
    backgroundColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 4%, transparent)',
    fontSize: '11px',
    fontVariantNumeric: 'tabular-nums',
    color: 'var(--vscode-descriptionForeground, #71717a)',
    maxWidth: '100%',
  },
  keepaliveEntryRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    whiteSpace: 'nowrap',
  },
  keepaliveEntryIndex: {
    minWidth: '34px',
    opacity: 0.78,
  },
  keepaliveEntryReply: {
    color: 'var(--vscode-foreground, #e4e4e7)',
    opacity: 0.85,
  },
});

const KEEPALIVE_PROMPT_RE = /^reply ok \((\d+)\/(\d+) (\d{2}:\d{2}:\d{2})\)$/;

interface KeepalivePingEntry {
  id: string;
  count: number;
  maxCount: number;
  time: string;
  replyText: string;
  durationMs: number | null;
  isStreaming: boolean;
}

type TimelineItem =
  | { kind: 'turn'; turn: ChatTurn; index: number }
  | { kind: 'keepaliveGroup'; id: string; entries: KeepalivePingEntry[] };

function parseKeepalivePrompt(turn: ChatTurn): { count: number; maxCount: number; time: string } | null {
  if (turn.role !== 'user' || (turn.images && turn.images.length > 0)) {
    return null;
  }
  const match = KEEPALIVE_PROMPT_RE.exec(turn.text.trim());
  if (!match) {
    return null;
  }
  return {
    count: Number(match[1]),
    maxCount: Number(match[2]),
    time: match[3],
  };
}

function isSimpleKeepaliveReply(turn: ChatTurn | undefined): turn is ChatTurn {
  if (!turn || turn.role !== 'assistant') {
    return false;
  }
  if (turn.error || (turn.toolCalls && turn.toolCalls.length > 0)) {
    return false;
  }
  const trimmed = turn.text.trim();
  return Boolean(turn.isStreaming) || trimmed === '' || /^ok\.?$/i.test(trimmed);
}

function groupTimelineItems(turns: ChatTurn[]): TimelineItem[] {
  const items: TimelineItem[] = [];
  let pendingPings: KeepalivePingEntry[] = [];

  const flushPings = () => {
    if (pendingPings.length > 0) {
      items.push({
        kind: 'keepaliveGroup',
        id: pendingPings[0].id,
        entries: pendingPings,
      });
      pendingPings = [];
    }
  };

  for (let i = 0; i < turns.length; i++) {
    const turn = turns[i];
    const ping = parseKeepalivePrompt(turn);
    if (ping) {
      const next = turns[i + 1];
      if (isSimpleKeepaliveReply(next)) {
        const durationMs =
          next.completedAt && next.createdAt && next.completedAt >= next.createdAt
            ? next.completedAt - next.createdAt
            : null;
        pendingPings.push({
          id: turn.id,
          count: ping.count,
          maxCount: ping.maxCount,
          time: ping.time,
          replyText: next.isStreaming && !next.text.trim() ? '…' : next.text.trim() || 'ok',
          durationMs,
          isStreaming: Boolean(next.isStreaming),
        });
        i += 1;
        continue;
      }
      if (!next) {
        pendingPings.push({
          id: turn.id,
          count: ping.count,
          maxCount: ping.maxCount,
          time: ping.time,
          replyText: '…',
          durationMs: null,
          isStreaming: true,
        });
        continue;
      }
    }
    flushPings();
    items.push({ kind: 'turn', turn, index: i });
  }
  flushPings();
  return items;
}

function formatPingDuration(ms: number | null): string {
  if (ms === null || ms <= 0) {
    return '';
  }
  return `${(ms / 1000).toFixed(1)}s`;
}

function formatCacheDropTokens(value: number): string {
  if (!Number.isFinite(value) || value <= 0) {
    return '0';
  }
  if (value >= 1_000_000) {
    const m = value / 1_000_000;
    return Number.isInteger(m) ? `${m}M` : `${m.toFixed(1)}M`;
  }
  if (value >= 1_000) {
    const k = value / 1_000;
    return k >= 100 ? `${Math.round(k)}k` : `${k.toFixed(1)}k`;
  }
  return String(Math.round(value));
}

function CacheDropDivider(props: { info: CacheDropInfo }) {
  const isDanger = () => props.info.severity === 'danger';
  return (
    <div {...stylex.props(styles.keepaliveGroup)} data-cache-drop-divider={props.info.severity}>
      <div {...stylex.props(styles.keepaliveDividerRow)}>
        <span {...stylex.props(styles.keepaliveLine)} />
        <span
          {...stylex.props(
            styles.cacheDropPill,
            isDanger() ? styles.cacheDropDanger : styles.cacheDropWarn
          )}
          title={`Prompt cache dropped from ${props.info.prevHitPercent}% to ${props.info.hitPercent}% (${formatCacheDropTokens(props.info.missedTokens)} uncached / ${formatCacheDropTokens(props.info.promptTokens)} prompt)`}
        >
          <span
            {...stylex.props(
              styles.keepaliveDot,
              isDanger() ? styles.cacheDropDotDanger : styles.cacheDropDotWarn
            )}
          />
          <span>
            Cache drop {props.info.prevHitPercent}% → {props.info.hitPercent}%
          </span>
          <span {...stylex.props(styles.keepaliveMeta)}>
            {formatCacheDropTokens(props.info.missedTokens)} uncached
          </span>
        </span>
        <span {...stylex.props(styles.keepaliveLine)} />
      </div>
    </div>
  );
}

function KeepaliveGroupView(props: {
  entries: KeepalivePingEntry[];
  onToggle?: () => void;
}) {
  const [expanded, setExpanded] = createSignal(false);
  const first = () => props.entries[0];
  const last = () => props.entries[props.entries.length - 1];
  const isSingle = () => props.entries.length === 1;
  const label = () =>
    isSingle()
      ? `Keepalive ${first().count}/${first().maxCount}`
      : `Keepalive ×${props.entries.length}`;
  const timeRange = () =>
    isSingle() ? first().time : `${first().time} – ${last().time}`;

  return (
    <div {...stylex.props(styles.keepaliveGroup)} data-keepalive-group="true">
      <div {...stylex.props(styles.keepaliveDividerRow)}>
        <span {...stylex.props(styles.keepaliveLine)} />
        <button
          type="button"
          aria-expanded={expanded()}
          title="Click to expand or collapse keep-alive pings"
          {...stylex.props(styles.keepaliveToggle)}
          onClick={() => {
            props.onToggle?.();
            setExpanded((prev) => !prev);
          }}
        >
          <span {...stylex.props(styles.keepaliveDot)} />
          <span {...stylex.props(styles.keepaliveTitle)}>{label()}</span>
          <span {...stylex.props(styles.keepaliveMeta)}>{timeRange()}</span>
          <span {...stylex.props(styles.keepaliveMeta)}>{expanded() ? '▴' : '▾'}</span>
        </button>
        <span {...stylex.props(styles.keepaliveLine)} />
      </div>
      <Show when={expanded()}>
        <div {...stylex.props(styles.keepaliveList)}>
          <For each={props.entries}>
            {(entry) => (
              <div {...stylex.props(styles.keepaliveEntryRow)}>
                <span {...stylex.props(styles.keepaliveEntryIndex)}>
                  {entry.count}/{entry.maxCount}
                </span>
                <span>{entry.time}</span>
                <span>→</span>
                <span {...stylex.props(styles.keepaliveEntryReply)}>{entry.replyText}</span>
                <Show when={entry.durationMs !== null}>
                  <span {...stylex.props(styles.keepaliveMeta)}>
                    · {formatPingDuration(entry.durationMs)}
                  </span>
                </Show>
              </div>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}

function formatTurnTime(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) {
    return '';
  }
  const d = new Date(ts);
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return time;
  }
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${time}`;
}

async function copyToClipboard(text: string): Promise<boolean> {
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

function formatTurnDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) {
    return '';
  }
  if (ms < 60_000) {
    return `${(ms / 1000).toFixed(1)}s`;
  }
  const totalSec = Math.floor(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}m ${secs}s`;
}

function TurnMetaBar(props: {
  createdAt: number;
  durationMs?: number;
  copyText?: string;
  onEdit?: () => void;
  onRetry?: () => void;
  alignRight?: boolean;
}) {
  const [copied, setCopied] = createSignal(false);
  let resetTimer: ReturnType<typeof setTimeout> | undefined;

  onCleanup(() => {
    if (resetTimer) {
      clearTimeout(resetTimer);
    }
  });

  const handleCopy = async () => {
    const text = props.copyText ?? '';
    if (!text) {
      return;
    }
    const ok = await copyToClipboard(text);
    if (!ok) {
      return;
    }
    setCopied(true);
    if (resetTimer) {
      clearTimeout(resetTimer);
    }
    resetTimer = setTimeout(() => setCopied(false), 1500);
  };

  const formattedTime = () => formatTurnTime(props.createdAt);
  const formattedDuration = () =>
    props.durationMs !== undefined ? formatTurnDuration(props.durationMs) : '';

  return (
    <div {...stylex.props(styles.turnMeta, props.alignRight && styles.turnMetaRight)}>
      <Show when={formattedTime()}>
        <time
          {...stylex.props(styles.turnTime)}
          title={new Date(props.createdAt).toLocaleString()}
        >
          {formattedTime()}
        </time>
      </Show>
      <Show when={formattedDuration()}>
        <span {...stylex.props(styles.turnDuration)} title="Turn duration">
          · {formattedDuration()}
        </span>
      </Show>
      <Show when={props.copyText && props.copyText.length > 0}>
        <button
          type="button"
          title={copied() ? 'Copied' : 'Copy message'}
          aria-label={copied() ? 'Copied' : 'Copy message'}
          {...stylex.props(styles.copyBtn, copied() && styles.copyBtnCopied)}
          onClick={() => void handleCopy()}
        >
          <Show when={copied()} fallback={<CopyIcon size={11} />}>
            <CheckIcon size={11} />
          </Show>
          <span>{copied() ? 'Copied' : 'Copy'}</span>
        </button>
      </Show>
      <Show when={props.onEdit}>
        <button
          type="button"
          title="Edit in composer"
          aria-label="Edit message in composer"
          {...stylex.props(styles.copyBtn)}
          onClick={() => props.onEdit?.()}
        >
          <EditIcon size={11} />
          <span>Edit</span>
        </button>
      </Show>
      <Show when={props.onRetry}>
        <button
          type="button"
          title="Retry prompt"
          aria-label="Retry prompt"
          {...stylex.props(styles.copyBtn)}
          onClick={() => props.onRetry?.()}
        >
          <RefreshIcon size={11} />
          <span>Retry</span>
        </button>
      </Show>
    </div>
  );
}

function parseUserMessageSegments(
  text: string
): Array<{ kind: 'quote' | 'text'; content: string }> {
  const lines = text.split('\n');
  const segments: Array<{ kind: 'quote' | 'text'; content: string }> = [];
  let currentKind: 'quote' | 'text' | null = null;
  let buffer: string[] = [];

  const flush = () => {
    if (!currentKind) return;
    const joined = buffer.join('\n').trim();
    if (joined) {
      segments.push({ kind: currentKind, content: joined });
    }
    buffer = [];
  };

  for (const line of lines) {
    const isQuote = /^>\s?/.test(line);
    const nextKind: 'quote' | 'text' = isQuote ? 'quote' : 'text';
    if (currentKind && currentKind !== nextKind) {
      flush();
    }
    currentKind = nextKind;
    buffer.push(isQuote ? line.replace(/^>\s?/, '') : line);
  }
  flush();
  return segments;
}

function AssistantTurnView(props: {
  turn: ChatTurn;
  toolCallsDefaultState: SectionDisplayMode;
  thoughtDefaultState: SectionDisplayMode;
  canRetry?: boolean;
  onRetry?: () => void;
  onUserExpand?: () => void;
  onOpenToolDetails?: (index: number) => void;
}) {
  const [thoughtOpen, setThoughtOpen] = createSignal(props.thoughtDefaultState === 'expanded');
  const [nowMs, setNowMs] = createSignal(Date.now());

  createEffect(() => {
    if (!props.turn.isStreaming) {
      return;
    }
    setNowMs(Date.now());
    const timer = setInterval(() => setNowMs(Date.now()), 200);
    onCleanup(() => clearInterval(timer));
  });

  createEffect(() => {
    if (props.thoughtDefaultState === 'expanded') {
      setThoughtOpen(true);
    } else if (props.thoughtDefaultState === 'collapsed') {
      setThoughtOpen(false);
    }
  });

  const liveElapsedText = () => formatTurnDuration(Math.max(0, nowMs() - props.turn.createdAt));
  const completedDurationMs = () =>
    props.turn.completedAt !== undefined && props.turn.completedAt >= props.turn.createdAt
      ? props.turn.completedAt - props.turn.createdAt
      : undefined;

  return (
    <div {...stylex.props(styles.assistantRow)} data-turn-role="assistant">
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
            onClick={() => {
              const next = !thoughtOpen();
              setThoughtOpen(next);
              if (next) {
                props.onUserExpand?.();
              }
            }}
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
          onToggleOpen={(nextOpen) => {
            if (nextOpen) {
              props.onUserExpand?.();
            }
          }}
          onSelectToolCall={(index) => props.onOpenToolDetails?.(index)}
        />
      </Show>

      <Show when={props.turn.text.length > 0}>
        <MarkdownRenderer text={props.turn.text} />
      </Show>

      <Show when={props.turn.toolCalls && props.turn.toolCalls.length > 0}>
        <ChangedFilesBar toolCalls={props.turn.toolCalls!} />
      </Show>

      <Show when={props.turn.error}>
        <div {...stylex.props(styles.errorBanner)}>{props.turn.error}</div>
      </Show>

      <Show when={props.turn.isStreaming}>
        <div {...stylex.props(styles.turnMeta)}>
          <Show when={props.turn.text.length === 0}>
            <span {...stylex.props(styles.streamingBadge)}>Thinking...</span>
          </Show>
          <span {...stylex.props(styles.turnDuration)} title="Elapsed time">
            {liveElapsedText()}
          </span>
        </div>
      </Show>

      <Show when={!props.turn.isStreaming}>
        <TurnMetaBar
          createdAt={props.turn.completedAt ?? props.turn.createdAt}
          durationMs={completedDurationMs()}
          copyText={props.turn.text || props.turn.error || ''}
          onRetry={props.canRetry ? props.onRetry : undefined}
        />
      </Show>
    </div>
  );
}

export function ChatTimeline(props: {
  turns: ChatTurn[];
  isStreaming?: boolean;
  toolCallsDefaultState: SectionDisplayMode;
  thoughtDefaultState: SectionDisplayMode;
  onQuote: (text: string) => void;
  onEditPrompt: (text: string) => void;
  onRetryPrompt: (text: string) => void;
}) {
  let scrollerRef: HTMLDivElement | undefined;
  let trackRef: HTMLDivElement | undefined;
  let pinnedToBottom = true;
  let lastTurnCount = 0;
  let pendingRaf: number | null = null;
  const [showScrollBottom, setShowScrollBottom] = createSignal(false);
  const [previewState, setPreviewState] = createSignal<{
    images: PreviewImageItem[];
    index: number;
  } | null>(null);
  const [toolDetailState, setToolDetailState] = createSignal<{
    turnId: string;
    index: number;
  } | null>(null);
  const [selectionQuote, setSelectionQuote] = createSignal<{
    role: 'user' | 'assistant';
    text: string;
    x: number;
    y: number;
  } | null>(null);

  const updateSelectionPopup = () => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0 || !scrollerRef) {
      setSelectionQuote(null);
      return;
    }
    const text = sel.toString().trim();
    if (!text) {
      setSelectionQuote(null);
      return;
    }
    const range = sel.getRangeAt(0);
    const common = range.commonAncestorContainer;
    const el = common.nodeType === Node.ELEMENT_NODE ? (common as Element) : common.parentElement;
    if (!el || !scrollerRef.contains(el)) {
      setSelectionQuote(null);
      return;
    }
    const turnEl = el.closest('[data-turn-role]');
    const roleAttr = turnEl?.getAttribute('data-turn-role');
    if (roleAttr !== 'user' && roleAttr !== 'assistant') {
      setSelectionQuote(null);
      return;
    }
    const rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      setSelectionQuote(null);
      return;
    }
    const x = Math.min(Math.max(rect.left + rect.width / 2, 56), window.innerWidth - 56);
    const y = Math.max(rect.top - 8, 44);
    setSelectionQuote({ role: roleAttr, text, x, y });
  };

  const scrollToBottom = () => {
    if (pendingRaf !== null) {
      return;
    }
    pendingRaf = requestAnimationFrame(() => {
      pendingRaf = null;
      if (!scrollerRef || !pinnedToBottom) {
        return;
      }
      scrollerRef.scrollTop = scrollerRef.scrollHeight;
    });
  };

  onMount(() => {
    const onSelectionChange = () => updateSelectionPopup();
    const onScroll = () => {
      setSelectionQuote(null);
      if (!scrollerRef) {
        return;
      }
      const distanceFromBottom =
        scrollerRef.scrollHeight - scrollerRef.scrollTop - scrollerRef.clientHeight;
      pinnedToBottom = distanceFromBottom <= 36;
      setShowScrollBottom(distanceFromBottom > 80);
    };
    document.addEventListener('selectionchange', onSelectionChange);
    scrollerRef?.addEventListener('scroll', onScroll, { passive: true });

    let resizeObserver: ResizeObserver | undefined;
    if (trackRef && typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        if (!scrollerRef) {
          return;
        }
        if (pinnedToBottom && props.isStreaming) {
          scrollToBottom();
          return;
        }
        const distanceFromBottom =
          scrollerRef.scrollHeight - scrollerRef.scrollTop - scrollerRef.clientHeight;
        if (distanceFromBottom > 36) {
          pinnedToBottom = false;
        }
        setShowScrollBottom(distanceFromBottom > 80);
      });
      resizeObserver.observe(trackRef);
    }

    onCleanup(() => {
      document.removeEventListener('selectionchange', onSelectionChange);
      scrollerRef?.removeEventListener('scroll', onScroll);
      resizeObserver?.disconnect();
      if (pendingRaf !== null) {
        cancelAnimationFrame(pendingRaf);
        pendingRaf = null;
      }
    });
  });

  createEffect(() => {
    const count = props.turns.length;
    const last = props.turns[count - 1];
    void last?.text.length;
    void last?.thought?.length;
    void last?.toolCalls?.length;
    void last?.isStreaming;

    if (count > lastTurnCount) {
      const prev = props.turns[count - 2];
      if (last?.role === 'user' || prev?.role === 'user') {
        pinnedToBottom = true;
      }
    }
    lastTurnCount = count;

    if (pinnedToBottom) {
      setShowScrollBottom(false);
      scrollToBottom();
    }
  });

  const findPrecedingUserText = (index: number): string | null => {
    for (let i = index - 1; i >= 0; i--) {
      const candidate = props.turns[i];
      if (candidate?.role === 'user' && candidate.text.trim()) {
        return candidate.text.trim();
      }
    }
    return null;
  };

  const timelineItems = createMemo(() => groupTimelineItems(props.turns));

  return (
    <div {...stylex.props(styles.stage)}>
      <div ref={scrollerRef} {...stylex.props(styles.scroller)}>
        <div ref={trackRef} {...stylex.props(styles.track)}>
          <For each={timelineItems()}>
            {(item) => (
              <Show
                when={item.kind === 'turn'}
                fallback={
                  <KeepaliveGroupView
                    entries={
                      item.kind === 'keepaliveGroup' ? item.entries : []
                    }
                    onToggle={() => {
                      pinnedToBottom = false;
                    }}
                  />
                }
              >
                {(() => {
                  const turn = (item as { kind: 'turn'; turn: ChatTurn; index: number }).turn;
                  const idx = () => (item as { kind: 'turn'; turn: ChatTurn; index: number }).index;
                  return (
                    <Show
                      when={turn.role === 'user'}
                      fallback={
                        <>
                          <AssistantTurnView
                            turn={turn}
                            toolCallsDefaultState={props.toolCallsDefaultState}
                            thoughtDefaultState={props.thoughtDefaultState}
                            canRetry={!props.isStreaming && Boolean(findPrecedingUserText(idx()))}
                            onRetry={() => {
                              const prevText = findPrecedingUserText(idx());
                              if (prevText) {
                                props.onRetryPrompt(prevText);
                              }
                            }}
                            onUserExpand={() => {
                              pinnedToBottom = false;
                            }}
                            onOpenToolDetails={(toolIndex) => {
                              setToolDetailState({ turnId: turn.id, index: toolIndex });
                            }}
                          />
                          <Show when={turn.cacheDrop}>
                            {(info) => <CacheDropDivider info={info()} />}
                          </Show>
                        </>
                      }
                    >
                      <div {...stylex.props(styles.userRow)} data-turn-role="user">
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
                  <Show when={turn.text.length > 0}>
                    <div {...stylex.props(styles.userContentStack)}>
                      <For each={parseUserMessageSegments(turn.text)}>
                        {(seg) => (
                          <Show
                            when={seg.kind === 'quote'}
                            fallback={<div>{seg.content}</div>}
                          >
                            <div {...stylex.props(styles.userQuoteBlock)}>{seg.content}</div>
                          </Show>
                        )}
                      </For>
                    </div>
                  </Show>
                </div>
                <TurnMetaBar
                  createdAt={turn.createdAt}
                  copyText={turn.text}
                  onEdit={
                    turn.text.trim().length > 0
                      ? () => props.onEditPrompt(turn.text.trim())
                      : undefined
                  }
                  alignRight
                />
              </div>
                    </Show>
                  );
                })()}
              </Show>
            )}
          </For>
        </div>
      </div>

      <Show when={showScrollBottom()}>
        <button
          type="button"
          aria-label="Scroll to bottom"
          title="回到底部"
          {...stylex.props(styles.scrollBottomBtn)}
          onClick={() => {
            pinnedToBottom = true;
            setShowScrollBottom(false);
            if (scrollerRef) {
              scrollerRef.scrollTo({
                top: scrollerRef.scrollHeight,
                behavior: 'smooth',
              });
            }
          }}
        >
          <Show when={props.isStreaming}>
            <span {...stylex.props(styles.scrollBottomDot)} />
          </Show>
          <ArrowDownIcon size={12} />
          <Show when={props.isStreaming}>
            <span>回到底部</span>
          </Show>
        </button>
      </Show>

      <Show when={selectionQuote()}>
        {(sel) => (
          <button
            type="button"
            title="Quote selected text"
            {...stylex.props(styles.selectionFloatBtn)}
            style={{ left: `${sel().x}px`, top: `${sel().y}px` }}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              props.onQuote(sel().text);
              window.getSelection()?.removeAllRanges();
              setSelectionQuote(null);
            }}
          >
            <QuoteIcon size={12} />
            <span>Quote</span>
          </button>
        )}
      </Show>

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

      <Show when={toolDetailState()}>
        {(state) => {
          const items = () =>
            props.turns.find((t) => t.id === state().turnId)?.toolCalls ?? [];
          return (
            <Show when={items().length > 0}>
              <ToolCallDetailModal
                items={items()}
                index={Math.min(state().index, items().length - 1)}
                onChangeIndex={(next) =>
                  setToolDetailState((prev) => (prev ? { ...prev, index: next } : null))
                }
                onClose={() => setToolDetailState(null)}
              />
            </Show>
          );
        }}
      </Show>
    </div>
  );
}
