import * as stylex from '@stylexjs/stylex';
import { createEffect, createMemo, createSignal, For, onCleanup, onSettled, Show } from 'solid-js';
import { rewriteFileLinksToRelative } from '@vscode-chat/shared/fileLink';
import {
  splitReferencedSkillsSuffix,
  type AgentMessageFrom,
  type CacheDropInfo,
  type HistorySessionRef,
  type PersistedTurnSkillRef,
  type SectionDisplayMode,
  type SlashCommandItem,
} from '@vscode-chat/shared/protocol';
import type { ChatTurn } from '../types';
import {
  parseStructuredToolData,
  stripDuplicateQuestionMarkdown,
  type StructuredQuestionsData,
} from '../utils/toolCallFormat';
import { AskQuestionCard } from './AskQuestionCard';
import { ChangedFilesBar } from './ChangedFilesBar';
import {
  ArrowDownIcon,
  CheckIcon,
  ChevronDownIcon,
  CloseIcon,
  CopyIcon,
  EditIcon,
  QuoteIcon,
  RefreshIcon,
  SparkleIcon,
  TrashIcon,
  ZapIcon,
} from './Icons';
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
    padding: '9px 14px',
    borderRadius: '16px 16px 4px 16px',
    backgroundColor: 'var(--surface-sunken, color-mix(in srgb, var(--vscode-foreground, #888) 7%, transparent))',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 8%, transparent)',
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
  userSkillRefsWrap: {
    maxWidth: '86%',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-end',
    gap: '4px',
  },
  userSkillRefsToggle: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    padding: '2px 7px',
    borderRadius: '999px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 14%, transparent)',
    backgroundColor: {
      default: 'color-mix(in srgb, var(--vscode-foreground, #888) 5%, transparent)',
      ':hover': 'color-mix(in srgb, var(--vscode-foreground, #888) 10%, transparent)',
    },
    color: 'var(--vscode-descriptionForeground, #71717a)',
    fontSize: '11px',
    lineHeight: 1.4,
    cursor: 'pointer',
    fontFamily: 'inherit',
  },
  userSkillRefsChevron: {
    display: 'inline-flex',
    alignItems: 'center',
    transition: 'transform 120ms ease',
  },
  userSkillRefsChevronCollapsed: {
    transform: 'rotate(-90deg)',
  },
  userSkillRefsList: {
    maxWidth: '100%',
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
    padding: '5px 8px',
    borderRadius: '6px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 10%, transparent)',
    backgroundColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 5%, transparent)',
    fontSize: '11px',
    lineHeight: 1.4,
    boxSizing: 'border-box',
  },
  userSkillRefRow: {
    display: 'flex',
    flexDirection: 'column',
    gap: '1px',
  },
  userSkillRefName: {
    color: 'var(--vscode-foreground, inherit)',
    fontWeight: 500,
  },
  userSkillRefPath: {
    fontFamily: 'var(--vscode-editor-font-family, monospace)',
    fontSize: '10.5px',
    color: 'var(--vscode-descriptionForeground, #71717a)',
    wordBreak: 'break-all',
  },
  selectionToolbarWrap: {
    position: 'fixed',
    zIndex: 50,
    transform: 'translate(-50%, -100%)',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
  },
  selectionToolbar: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '2px',
    height: '32px',
    padding: '0 4px',
    borderRadius: '10px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 18%, transparent)',
    backgroundColor:
      'var(--vscode-editorWidget-background, var(--vscode-editor-background, #1e1e22))',
    color: 'var(--vscode-foreground, #e4e4e7)',
    boxShadow: '0 8px 24px rgba(0, 0, 0, 0.22)',
  },
  selectionToolBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '26px',
    height: '24px',
    padding: 0,
    borderRadius: '6px',
    borderWidth: 0,
    borderStyle: 'none',
    backgroundColor: {
      default: 'transparent',
      ':hover': 'color-mix(in srgb, var(--vscode-foreground, #888) 12%, transparent)',
    },
    color: {
      default: 'var(--vscode-foreground, #e4e4e7)',
      ':hover': 'var(--vscode-foreground, #e4e4e7)',
    },
    fontSize: '13px',
    cursor: 'pointer',
    transition: 'background-color 120ms ease, color 120ms ease',
  },
  selectionToolBtnZap: {
    color: '#d97706',
  },
  selectionToolBtnZapActive: {
    backgroundColor: 'color-mix(in srgb, #f59e0b 20%, transparent)',
    color: '#d97706',
  },
  selectionToolBtnQuote: {
    color: 'var(--vscode-textLink-foreground, #0d9488)',
  },
  selectionToolBtnDelete: {
    color: 'var(--vscode-errorForeground, #dc2626)',
  },
  selectionToolBtnCopied: {
    color: 'var(--vscode-testing-iconPassed, #16a34a)',
  },
  selectionDivider: {
    width: '1px',
    height: '16px',
    margin: '0 2px',
    backgroundColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 16%, transparent)',
    flexShrink: 0,
  },
  quickMenu: {
    position: 'absolute',
    left: '50%',
    transform: 'translateX(-50%)',
    minWidth: '216px',
    padding: '5px',
    borderRadius: '12px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--vscode-foreground, #888) 16%, transparent)',
    backgroundColor:
      'var(--vscode-editorWidget-background, var(--vscode-editor-background, #1e1e22))',
    boxShadow: '0 12px 32px rgba(0, 0, 0, 0.24)',
    display: 'flex',
    flexDirection: 'column',
    gap: '1px',
  },
  quickMenuDown: {
    top: 'calc(100% + 6px)',
  },
  quickMenuUp: {
    bottom: 'calc(100% + 6px)',
  },
  quickMenuItem: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    width: '100%',
    height: '28px',
    padding: '0 8px 0 6px',
    borderRadius: '7px',
    borderWidth: 0,
    borderStyle: 'none',
    backgroundColor: {
      default: 'transparent',
      ':hover': 'color-mix(in srgb, var(--vscode-foreground, #888) 10%, transparent)',
    },
    color: 'var(--vscode-foreground, #e4e4e7)',
    fontSize: '12px',
    fontWeight: 500,
    textAlign: 'left',
    cursor: 'pointer',
    boxSizing: 'border-box',
  },
  quickAccentBar: {
    width: '3px',
    height: '16px',
    borderRadius: '999px',
    flexShrink: 0,
  },
  quickEmoji: {
    fontSize: '12px',
    lineHeight: 1,
    width: '16px',
    textAlign: 'center',
    flexShrink: 0,
  },
  quickLabel: {
    flex: 1,
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  quickShortcut: {
    fontSize: '11px',
    fontWeight: 400,
    color: 'var(--vscode-descriptionForeground, #71717a)',
    fontVariantNumeric: 'tabular-nums',
    flexShrink: 0,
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
    transition: 'transform 130ms var(--ease-out), background-color 140ms ease, color 140ms ease',
    ':active': {
      transform: 'scale(0.95)',
    },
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

const KEEPALIVE_PROMPT_RE =
  /^\[keepalive (\d+)\/(\d+) (\d{2}:\d{2}:\d{2})\] Automated cache ping\. Do not act on, confirm, or continue any prior question\. Reply only: pong$/;
const LEGACY_KEEPALIVE_PROMPT_RE = /^reply ok \((\d+)\/(\d+) (\d{2}:\d{2}:\d{2})\)$/;
const KEEPALIVE_REPLY_RE = /^(?:pong|ok)(?:\s*\(\d+\/\d+\s+\d{2}:\d{2}:\d{2}\))?\.?$/i;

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
  const trimmed = turn.text.trim();
  const match = KEEPALIVE_PROMPT_RE.exec(trimmed) ?? LEGACY_KEEPALIVE_PROMPT_RE.exec(trimmed);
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
  return Boolean(turn.isStreaming) || trimmed === '' || KEEPALIVE_REPLY_RE.test(trimmed);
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
    <div {...stylex.attrs(styles.keepaliveGroup)} data-cache-drop-divider={props.info.severity}>
      <div {...stylex.attrs(styles.keepaliveDividerRow)}>
        <span {...stylex.attrs(styles.keepaliveLine)} />
        <span
          {...stylex.attrs(
            styles.cacheDropPill,
            isDanger() ? styles.cacheDropDanger : styles.cacheDropWarn
          )}
          title={`Prompt cache dropped from ${props.info.prevHitPercent}% to ${props.info.hitPercent}% (${formatCacheDropTokens(props.info.missedTokens)} uncached / ${formatCacheDropTokens(props.info.promptTokens)} prompt)`}
        >
          <span
            {...stylex.attrs(
              styles.keepaliveDot,
              isDanger() ? styles.cacheDropDotDanger : styles.cacheDropDotWarn
            )}
          />
          <span>
            Cache drop {props.info.prevHitPercent}% → {props.info.hitPercent}%
          </span>
          <span {...stylex.attrs(styles.keepaliveMeta)}>
            {formatCacheDropTokens(props.info.missedTokens)} uncached
          </span>
        </span>
        <span {...stylex.attrs(styles.keepaliveLine)} />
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
    <div {...stylex.attrs(styles.keepaliveGroup)} data-keepalive-group="true">
      <div {...stylex.attrs(styles.keepaliveDividerRow)}>
        <span {...stylex.attrs(styles.keepaliveLine)} />
        <button
          type="button"
          aria-expanded={expanded() ? 'true' : 'false'}
          title="Click to expand or collapse keep-alive pings"
          {...stylex.attrs(styles.keepaliveToggle)}
          onClick={() => {
            props.onToggle?.();
            setExpanded((prev) => !prev);
          }}
        >
          <span {...stylex.attrs(styles.keepaliveDot)} />
          <span {...stylex.attrs(styles.keepaliveTitle)}>{label()}</span>
          <span {...stylex.attrs(styles.keepaliveMeta)}>{timeRange()}</span>
          <span {...stylex.attrs(styles.keepaliveMeta)}>{expanded() ? '▴' : '▾'}</span>
        </button>
        <span {...stylex.attrs(styles.keepaliveLine)} />
      </div>
      <Show when={expanded()}>
        <div {...stylex.attrs(styles.keepaliveList)}>
          <For each={props.entries}>
            {(entry) => (
              <div {...stylex.attrs(styles.keepaliveEntryRow)}>
                <span {...stylex.attrs(styles.keepaliveEntryIndex)}>
                  {entry.count}/{entry.maxCount}
                </span>
                <span>{entry.time}</span>
                <span>→</span>
                <span {...stylex.attrs(styles.keepaliveEntryReply)}>{entry.replyText}</span>
                <Show when={entry.durationMs !== null}>
                  <span {...stylex.attrs(styles.keepaliveMeta)}>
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
    <div {...stylex.attrs(styles.turnMeta, props.alignRight && styles.turnMetaRight)} data-turn-meta="">
      <Show when={formattedTime()}>
        <time
          {...stylex.attrs(styles.turnTime)}
          title={new Date(props.createdAt).toLocaleString()}
        >
          {formattedTime()}
        </time>
      </Show>
      <Show when={formattedDuration()}>
        <span {...stylex.attrs(styles.turnDuration)} title="Turn duration">
          · {formattedDuration()}
        </span>
      </Show>
      <Show when={props.copyText && props.copyText.length > 0}>
        <button
          type="button"
          title={copied() ? 'Copied' : 'Copy message'}
          aria-label={copied() ? 'Copied' : 'Copy message'}
          {...stylex.attrs(styles.copyBtn, copied() && styles.copyBtnCopied)}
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
          {...stylex.attrs(styles.copyBtn)}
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
          {...stylex.attrs(styles.copyBtn)}
          onClick={() => props.onRetry?.()}
        >
          <RefreshIcon size={11} />
          <span>Retry</span>
        </button>
      </Show>
    </div>
  );
}

function AgentMessageFromChip(props: { from: AgentMessageFrom }) {
  const label = () => {
    const title = props.from.title?.trim();
    const base =
      title && title !== 'New Thread'
        ? `来自会话「${title}」(${props.from.sessionId})`
        : `来自会话 ${props.from.sessionId}`;
    return props.from.hop ? `${base} · 第 ${props.from.hop} 跳` : base;
  };
  return (
    <div {...stylex.attrs(styles.userSkillRefsWrap)}>
      <span
        {...stylex.attrs(styles.userSkillRefsToggle)}
        title={`From session: ${props.from.sessionId}`}
      >
        <span>{label()}</span>
      </span>
    </div>
  );
}

function HistoryRefsChip(props: { refs: HistorySessionRef[] }) {
  const [expanded, setExpanded] = createSignal(false);
  const label = () =>
    props.refs.length === 1
      ? `@${props.refs[0].agentId}: ${props.refs[0].title}`
      : `${props.refs.length} history refs`;
  const tooltip = () => props.refs.map((r) => `${r.agentId}: ${r.title}`).join('\n');

  return (
    <div {...stylex.attrs(styles.userSkillRefsWrap)}>
      <button
        type="button"
        {...stylex.attrs(styles.userSkillRefsToggle)}
        title={tooltip()}
        aria-expanded={expanded() ? 'true' : 'false'}
        onClick={() => setExpanded((v) => !v)}
      >
        <span>{label()}</span>
        <span
          {...stylex.attrs(
            styles.userSkillRefsChevron,
            !expanded() && styles.userSkillRefsChevronCollapsed
          )}
        >
          <ChevronDownIcon size={11} />
        </span>
      </button>
      <Show when={expanded()}>
        <div {...stylex.attrs(styles.userSkillRefsList)}>
          <For each={props.refs}>
            {(ref) => (
              <div {...stylex.attrs(styles.userSkillRefRow)}>
                <span {...stylex.attrs(styles.userSkillRefName)}>{ref.agentId}</span>
                <span>{ref.title}</span>
              </div>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}

function SkillRefsChip(props: { refs: PersistedTurnSkillRef[] }) {
  const [expanded, setExpanded] = createSignal(false);
  const label = () =>
    props.refs.length === 1 ? props.refs[0].name : `${props.refs.length} skill refs`;
  const tooltip = () => props.refs.map((r) => `${r.name}: ${r.filePath}`).join('\n');

  return (
    <div {...stylex.attrs(styles.userSkillRefsWrap)}>
      <button
        type="button"
        {...stylex.attrs(styles.userSkillRefsToggle)}
        title={tooltip()}
        aria-expanded={expanded() ? 'true' : 'false'}
        onClick={() => setExpanded((v) => !v)}
      >
        <SparkleIcon size={11} />
        <span>{label()}</span>
        <span
          {...stylex.attrs(
            styles.userSkillRefsChevron,
            !expanded() && styles.userSkillRefsChevronCollapsed
          )}
        >
          <ChevronDownIcon size={11} />
        </span>
      </button>
      <Show when={expanded()}>
        <div {...stylex.attrs(styles.userSkillRefsList)}>
          <For each={props.refs}>
            {(ref) => (
              <div {...stylex.attrs(styles.userSkillRefRow)}>
                <Show when={props.refs.length > 1}>
                  <span {...stylex.attrs(styles.userSkillRefName)}>{ref.name}</span>
                </Show>
                <span {...stylex.attrs(styles.userSkillRefPath)} title={ref.filePath}>
                  {ref.filePath}
                </span>
              </div>
            )}
          </For>
        </div>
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
  workspaceRoot?: string | null;
  slashItems?: SlashCommandItem[];
  onInsertSlash?: (insertText: string) => void;
  toolCallsDefaultState: SectionDisplayMode;
  thoughtDefaultState: SectionDisplayMode;
  hasLaterTurn?: boolean;
  nextUserText?: string | null;
  onAnswerQuestion?: (text: string) => void;
  canRetry?: boolean;
  onRetry?: () => void;
  onUserExpand?: () => void;
  onOpenToolDetails?: (index: number) => void;
}) {
  const [thoughtOpen, setThoughtOpen] = createSignal(props.thoughtDefaultState === 'expanded');
  const [nowMs, setNowMs] = createSignal(Date.now());

  const latestQuestionCall = createMemo<{ data: StructuredQuestionsData; locked: boolean } | null>(
    () => {
      const calls = props.turn.toolCalls;
      if (!calls || calls.length === 0) {
        return null;
      }
      for (let i = calls.length - 1; i >= 0; i -= 1) {
        const call = calls[i];
        const parsed = parseStructuredToolData(call);
        if (parsed?.kind === 'questions') {
          const locked =
            Boolean(props.hasLaterTurn) ||
            call.status === 'completed' ||
            call.status === 'failed' ||
            Boolean(parsed.output);
          return { data: parsed, locked };
        }
      }
      return null;
    }
  );

  const visibleTurnText = createMemo(() => {
    const q = latestQuestionCall();
    if (!q || !props.turn.text) {
      return props.turn.text;
    }
    return stripDuplicateQuestionMarkdown(props.turn.text, q.data.questions);
  });

  createEffect(
    () => props.turn.isStreaming,
    (isStreaming) => {
      if (!isStreaming) {
        return;
      }
      setNowMs(Date.now());
      const timer = setInterval(() => setNowMs(Date.now()), 200);
      return () => clearInterval(timer);
    }
  );

  createEffect(
    () => props.thoughtDefaultState,
    (thoughtDefaultState) => {
      if (thoughtDefaultState === 'expanded') {
        setThoughtOpen(true);
      } else if (thoughtDefaultState === 'collapsed') {
        setThoughtOpen(false);
      }
    }
  );

  const liveElapsedText = () => formatTurnDuration(Math.max(0, nowMs() - props.turn.createdAt));
  const completedDurationMs = () =>
    props.turn.completedAt !== undefined && props.turn.completedAt >= props.turn.createdAt
      ? props.turn.completedAt - props.turn.createdAt
      : undefined;

  return (
    <div {...stylex.attrs(styles.assistantRow)} data-turn-role="assistant">
      <Show
        when={
          props.thoughtDefaultState !== 'hidden' &&
          props.turn.thought &&
          props.turn.thought.length > 0
        }
      >
        <div {...stylex.attrs(styles.thoughtBox)}>
          <button
            type="button"
            {...stylex.attrs(styles.thoughtToggle)}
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
            <div {...stylex.attrs(styles.thoughtBody)}>{props.turn.thought}</div>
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

      <Show when={visibleTurnText().length > 0}>
        <MarkdownRenderer
          text={visibleTurnText()}
          slashItems={props.slashItems}
          onInsertSlash={props.onInsertSlash}
        />
      </Show>

      <Show when={latestQuestionCall()}>
        {(q) => (
          <AskQuestionCard
            data={q().data}
            answered={q().locked}
            answerText={props.nextUserText || q().data.output}
            onSubmit={props.onAnswerQuestion}
          />
        )}
      </Show>

      <Show when={props.turn.toolCalls && props.turn.toolCalls.length > 0}>
        <ChangedFilesBar toolCalls={props.turn.toolCalls!} />
      </Show>

      <Show when={props.turn.error}>
        <div {...stylex.attrs(styles.errorBanner)}>{props.turn.error}</div>
      </Show>

      <Show when={props.turn.isStreaming}>
        <div {...stylex.attrs(styles.turnMeta)}>
          <Show when={props.turn.text.length === 0}>
            <span {...stylex.attrs(styles.streamingBadge)}>Thinking...</span>
          </Show>
          <span {...stylex.attrs(styles.turnDuration)} title="Elapsed time">
            {liveElapsedText()}
          </span>
        </div>
      </Show>

      <Show when={!props.turn.isStreaming}>
        <TurnMetaBar
          createdAt={props.turn.completedAt ?? props.turn.createdAt}
          durationMs={completedDurationMs()}
          copyText={rewriteFileLinksToRelative(
            props.turn.text || props.turn.error || '',
            props.workspaceRoot
          )}
          onRetry={props.canRetry ? props.onRetry : undefined}
        />
      </Show>
    </div>
  );
}

interface QuickQuoteAction {
  key: string;
  label: string;
  emoji: string;
  color: string;
  prompt: string;
}

const QUICK_QUOTE_ACTIONS: QuickQuoteAction[] = [
  { key: '1', label: 'Clarify this', emoji: '❓', color: '#d97706', prompt: '请解释清楚这段内容。' },
  { key: '2', label: 'Missing overview', emoji: '🗺️', color: '#9333ea', prompt: '这里缺少整体概览，请补充说明。' },
  { key: '3', label: 'Verify this', emoji: '🔍', color: '#ea580c', prompt: '请核实这个结论是否正确。' },
  { key: '4', label: 'Give me an example', emoji: '🔬', color: '#0891b2', prompt: '请给一个具体例子说明。' },
  { key: '5', label: 'Match existing patterns', emoji: '🧬', color: '#0d9488', prompt: '请确保符合项目现有模式与规范。' },
  { key: '6', label: 'Consider alternatives', emoji: '🔄', color: '#db2777', prompt: '有没有其他替代方案及取舍？' },
  { key: '7', label: 'Ensure no regression', emoji: '📉', color: '#b45309', prompt: '请确认这里不会引入回归问题。' },
  { key: '8', label: 'Out of scope', emoji: '🚫', color: '#dc2626', prompt: '这部分不在当前范围内，先忽略。' },
  { key: '9', label: 'Needs tests', emoji: '🧪', color: '#2563eb', prompt: '这里需要补充测试。' },
  { key: '0', label: 'Looks good', emoji: '👍', color: '#16a34a', prompt: 'Looks good.' },
];

export function ChatTimeline(props: {
  turns: ChatTurn[];
  isStreaming?: boolean;
  workspaceRoot?: string | null;
  slashItems?: SlashCommandItem[];
  onInsertSlash?: (insertText: string) => void;
  toolCallsDefaultState: SectionDisplayMode;
  thoughtDefaultState: SectionDisplayMode;
  onQuote: (text: string, prompt?: string) => void;
  onEditPrompt: (text: string) => void;
  onRetryPrompt: (text: string) => void;
  onAnswerQuestion?: (text: string) => void;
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
  const [quickMenuOpen, setQuickMenuOpen] = createSignal(false);
  const [selectionCopied, setSelectionCopied] = createSignal(false);

  const dismissSelectionPopup = (clearSelection = false) => {
    if (clearSelection) {
      window.getSelection()?.removeAllRanges();
    }
    setQuickMenuOpen(false);
    setSelectionCopied(false);
    setSelectionQuote(null);
  };

  const triggerQuote = (text: string, prompt?: string) => {
    props.onQuote(text, prompt);
    dismissSelectionPopup(true);
  };

  const updateSelectionPopup = () => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0 || !scrollerRef) {
      dismissSelectionPopup();
      return;
    }
    const text = sel.toString().trim();
    if (!text) {
      dismissSelectionPopup();
      return;
    }
    const range = sel.getRangeAt(0);
    const common = range.commonAncestorContainer;
    const el = common.nodeType === Node.ELEMENT_NODE ? (common as Element) : common.parentElement;
    if (!el || !scrollerRef.contains(el)) {
      dismissSelectionPopup();
      return;
    }
    const turnEl = el.closest('[data-turn-role]');
    const roleAttr = turnEl?.getAttribute('data-turn-role');
    if (roleAttr !== 'user' && roleAttr !== 'assistant') {
      dismissSelectionPopup();
      return;
    }
    const rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      dismissSelectionPopup();
      return;
    }
    const x = Math.min(Math.max(rect.left + rect.width / 2, 108), window.innerWidth - 108);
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

  onSettled(() => {
    const onSelectionChange = () => updateSelectionPopup();
    const onScroll = () => {
      dismissSelectionPopup();
      if (!scrollerRef) {
        return;
      }
      const distanceFromBottom =
        scrollerRef.scrollHeight - scrollerRef.scrollTop - scrollerRef.clientHeight;
      pinnedToBottom = distanceFromBottom <= 36;
      setShowScrollBottom(distanceFromBottom > 80);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const sel = selectionQuote();
      if (!sel) {
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        if (quickMenuOpen()) {
          setQuickMenuOpen(false);
        } else {
          dismissSelectionPopup(true);
        }
        return;
      }
      if (!quickMenuOpen() || e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        return;
      }
      const action = QUICK_QUOTE_ACTIONS.find((item) => item.key === e.key);
      if (action) {
        e.preventDefault();
        triggerQuote(sel.text, action.prompt);
      }
    };
    document.addEventListener('selectionchange', onSelectionChange);
    document.addEventListener('keydown', onKeyDown);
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

    return () => {
      document.removeEventListener('selectionchange', onSelectionChange);
      document.removeEventListener('keydown', onKeyDown);
      scrollerRef?.removeEventListener('scroll', onScroll);
      resizeObserver?.disconnect();
      if (pendingRaf !== null) {
        cancelAnimationFrame(pendingRaf);
        pendingRaf = null;
      }
    };
  });

  createEffect(
    () => {
      const count = props.turns.length;
      const last = props.turns[count - 1];
      const prev = props.turns[count - 2];
      return {
        count,
        lastRole: last?.role,
        prevRole: prev?.role,
        lastTextLen: last?.text.length ?? 0,
        lastThoughtLen: last?.thought?.length ?? 0,
        lastToolCallsLen: last?.toolCalls?.length ?? 0,
        lastIsStreaming: last?.isStreaming ?? false,
      };
    },
    ({ count, lastRole, prevRole }) => {
      if (count > lastTurnCount) {
        if (lastRole === 'user' || prevRole === 'user') {
          pinnedToBottom = true;
        }
      }
      lastTurnCount = count;

      if (pinnedToBottom) {
        setShowScrollBottom(false);
        scrollToBottom();
      }
    }
  );

  const findPrecedingUserText = (index: number): string | null => {
    for (let i = index - 1; i >= 0; i--) {
      const candidate = props.turns[i];
      if (candidate?.role === 'user' && candidate.text.trim()) {
        return candidate.text.trim();
      }
    }
    return null;
  };

  const findFollowingUserText = (index: number): string | null => {
    for (let i = index + 1; i < props.turns.length; i++) {
      const candidate = props.turns[i];
      if (candidate?.role === 'user' && candidate.text.trim()) {
        return candidate.text.trim();
      }
      if (candidate?.role === 'assistant') {
        break;
      }
    }
    return null;
  };

  const timelineItems = createMemo(() => groupTimelineItems(props.turns));

  return (
    <div {...stylex.attrs(styles.stage)}>
      <div ref={scrollerRef} {...stylex.attrs(styles.scroller)}>
        <div ref={trackRef} {...stylex.attrs(styles.track)}>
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
                            workspaceRoot={props.workspaceRoot}
                            slashItems={props.slashItems}
                            onInsertSlash={props.onInsertSlash}
                            toolCallsDefaultState={props.toolCallsDefaultState}
                            thoughtDefaultState={props.thoughtDefaultState}
                            hasLaterTurn={idx() < props.turns.length - 1}
                            nextUserText={findFollowingUserText(idx())}
                            onAnswerQuestion={props.onAnswerQuestion}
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
                      {(() => {
                        const parsed = createMemo(() => splitReferencedSkillsSuffix(turn.text));
                        const displayText = () => parsed().text;
                        const skillRefs = () =>
                          turn.skillRefs && turn.skillRefs.length > 0
                            ? turn.skillRefs
                            : parsed().skillRefs;
                        return (
                          <div {...stylex.attrs(styles.userRow)} data-turn-role="user">
                            <div {...stylex.attrs(styles.userBubble)}>
                              <Show when={turn.images && turn.images.length > 0}>
                                <div {...stylex.attrs(styles.userImages)}>
                                  <For each={turn.images}>
                                    {(img, index) => (
                                      <button
                                        type="button"
                                        aria-label={`Preview ${img.token}`}
                                        {...stylex.attrs(styles.userImageCard)}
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
                                          {...stylex.attrs(styles.userImageThumb)}
                                        />
                                        <span {...stylex.attrs(styles.userImageLabel)}>
                                          {img.token}
                                        </span>
                                      </button>
                                    )}
                                  </For>
                                </div>
                              </Show>
                              <Show when={displayText().length > 0}>
                                <div {...stylex.attrs(styles.userContentStack)}>
                                  <For each={parseUserMessageSegments(displayText())}>
                                    {(seg) => (
                                      <Show
                                        when={seg.kind === 'quote'}
                                        fallback={<div>{seg.content}</div>}
                                      >
                                        <div {...stylex.attrs(styles.userQuoteBlock)}>
                                          {seg.content}
                                        </div>
                                      </Show>
                                    )}
                                  </For>
                                </div>
                              </Show>
                            </div>
                            <Show when={turn.agentMessageFrom}>
                              <AgentMessageFromChip from={turn.agentMessageFrom!} />
                            </Show>
                            <Show when={turn.historyRefs && turn.historyRefs.length > 0}>
                              <HistoryRefsChip refs={turn.historyRefs!} />
                            </Show>
                            <Show when={skillRefs().length > 0}>
                              <SkillRefsChip refs={skillRefs()} />
                            </Show>
                            <TurnMetaBar
                              createdAt={turn.createdAt}
                              copyText={displayText()}
                              onEdit={
                                displayText().trim().length > 0
                                  ? () => props.onEditPrompt(displayText().trim())
                                  : undefined
                              }
                              alignRight
                            />
                          </div>
                        );
                      })()}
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
          {...stylex.attrs(styles.scrollBottomBtn)}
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
            <span {...stylex.attrs(styles.scrollBottomDot)} />
          </Show>
          <ArrowDownIcon size={12} />
          <Show when={props.isStreaming}>
            <span>回到底部</span>
          </Show>
        </button>
      </Show>

      <Show when={selectionQuote()}>
        {(sel) => {
          const openUp = () => window.innerHeight - sel().y < 330;
          return (
            <div
              {...stylex.attrs(styles.selectionToolbarWrap)}
              style={{ left: `${sel().x}px`, top: `${sel().y}px` }}
              onMouseDown={(e) => e.preventDefault()}
            >
              <div {...stylex.attrs(styles.selectionToolbar)}>
                <button
                  type="button"
                  title="Quote selected text"
                  aria-label="Quote selected text"
                  {...stylex.attrs(styles.selectionToolBtn, styles.selectionToolBtnQuote)}
                  onClick={() => triggerQuote(sel().text)}
                >
                  <QuoteIcon size={13} />
                </button>
                <button
                  type="button"
                  title="Quick feedback actions"
                  aria-label="Quick feedback actions"
                  aria-expanded={quickMenuOpen() ? 'true' : 'false'}
                  {...stylex.attrs(
                    styles.selectionToolBtn,
                    styles.selectionToolBtnZap,
                    quickMenuOpen() && styles.selectionToolBtnZapActive
                  )}
                  onClick={() => setQuickMenuOpen((prev) => !prev)}
                >
                  <ZapIcon size={13} />
                </button>
                <button
                  type="button"
                  title="Looks good"
                  aria-label="Looks good"
                  {...stylex.attrs(styles.selectionToolBtn)}
                  onClick={() => triggerQuote(sel().text, 'Looks good.')}
                >
                  👍
                </button>
                <span {...stylex.attrs(styles.selectionDivider)} />
                <button
                  type="button"
                  title="Copy selected text"
                  aria-label="Copy selected text"
                  {...stylex.attrs(
                    styles.selectionToolBtn,
                    selectionCopied() && styles.selectionToolBtnCopied
                  )}
                  onClick={() => {
                    void navigator.clipboard.writeText(sel().text).then(() => {
                      setSelectionCopied(true);
                      setTimeout(() => setSelectionCopied(false), 1200);
                    });
                  }}
                >
                  <Show when={selectionCopied()} fallback={<CopyIcon size={13} />}>
                    <CheckIcon size={13} />
                  </Show>
                </button>
                <button
                  type="button"
                  title="Request deletion"
                  aria-label="Request deletion"
                  {...stylex.attrs(styles.selectionToolBtn, styles.selectionToolBtnDelete)}
                  onClick={() => triggerQuote(sel().text, '请删除这部分内容。')}
                >
                  <TrashIcon size={13} />
                </button>
                <span {...stylex.attrs(styles.selectionDivider)} />
                <button
                  type="button"
                  title="Dismiss"
                  aria-label="Dismiss selection toolbar"
                  {...stylex.attrs(styles.selectionToolBtn)}
                  onClick={() => dismissSelectionPopup(true)}
                >
                  <CloseIcon size={12} />
                </button>
              </div>

              <Show when={quickMenuOpen()}>
                <div
                  {...stylex.attrs(
                    styles.quickMenu,
                    openUp() ? styles.quickMenuUp : styles.quickMenuDown
                  )}
                  role="menu"
                >
                  <For each={QUICK_QUOTE_ACTIONS}>
                    {(action) => (
                      <button
                        type="button"
                        role="menuitem"
                        {...stylex.attrs(styles.quickMenuItem)}
                        onClick={() => triggerQuote(sel().text, action.prompt)}
                      >
                        <span
                          {...stylex.attrs(styles.quickAccentBar)}
                          style={{ 'background-color': action.color }}
                        />
                        <span {...stylex.attrs(styles.quickEmoji)}>{action.emoji}</span>
                        <span {...stylex.attrs(styles.quickLabel)}>{action.label}</span>
                        <span {...stylex.attrs(styles.quickShortcut)}>{action.key}</span>
                      </button>
                    )}
                  </For>
                </div>
              </Show>
            </div>
          );
        }}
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
