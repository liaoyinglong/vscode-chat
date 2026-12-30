import type { PersistedTurn } from '@vscode-chat/shared/protocol';

const KEEPALIVE_PROMPT_RE =
  /^\[keepalive (\d+)\/(\d+) (\d{2}:\d{2}:\d{2})\] Automated cache ping\. Do not act on, confirm, or continue any prior question\. Reply only: pong$/;
const LEGACY_KEEPALIVE_PROMPT_RE = /^reply ok \((\d+)\/(\d+) (\d{2}:\d{2}:\d{2})\)$/;
const KEEPALIVE_REPLY_RE = /^(?:pong|ok)(?:\s*\(\d+\/\d+\s+\d{2}:\d{2}:\d{2}\))?\.?$/i;

export interface KeepalivePingEntry {
  id: string;
  count: number;
  maxCount: number;
  time: string;
  replyText: string;
  durationMs: number | null;
  isStreaming: boolean;
}

export type NativeTimelineItem =
  | { kind: 'turn'; id: string; turn: PersistedTurn; turnIndex: number }
  | { kind: 'keepaliveGroup'; id: string; entries: KeepalivePingEntry[] };

function parseKeepalivePrompt(
  turn: PersistedTurn
): { count: number; maxCount: number; time: string } | null {
  if (turn.role !== 'user' || (turn.images && turn.images.length > 0)) {
    return null;
  }
  const trimmed = turn.text.trim();
  const match = KEEPALIVE_PROMPT_RE.exec(trimmed) ?? LEGACY_KEEPALIVE_PROMPT_RE.exec(trimmed);
  if (!match) return null;
  return {
    count: Number(match[1]),
    maxCount: Number(match[2]),
    time: match[3]!,
  };
}

function isSimpleKeepaliveReply(turn: PersistedTurn | undefined): turn is PersistedTurn {
  if (!turn || turn.role !== 'assistant') return false;
  if (turn.error || (turn.toolCalls && turn.toolCalls.length > 0)) return false;
  const trimmed = turn.text.trim();
  return Boolean(turn.isStreaming) || trimmed === '' || KEEPALIVE_REPLY_RE.test(trimmed);
}

/**
 * Collapses consecutive keepalive ping + pong pairs into a single expandable group,
 * matching VS Code Chat's timeline behavior.
 */
export function groupNativeTimelineItems(turns: readonly PersistedTurn[]): NativeTimelineItem[] {
  const items: NativeTimelineItem[] = [];
  let pendingPings: KeepalivePingEntry[] = [];

  const flushPings = () => {
    if (pendingPings.length > 0) {
      items.push({
        kind: 'keepaliveGroup',
        id: `keepalive-${pendingPings[0]!.id}`,
        entries: pendingPings,
      });
      pendingPings = [];
    }
  };

  for (let i = 0; i < turns.length; i++) {
    const turn = turns[i]!;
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
          replyText: next.isStreaming && !next.text.trim() ? '…' : next.text.trim() || 'pong',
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
    items.push({ kind: 'turn', id: turn.id, turn, turnIndex: i });
  }
  flushPings();
  return items;
}

export function formatKeepaliveTimeRange(entries: readonly KeepalivePingEntry[]): string {
  if (entries.length === 0) return '';
  const first = entries[0]!.time.slice(0, 5);
  const last = entries[entries.length - 1]!.time.slice(0, 5);
  return first === last ? first : `${first}–${last}`;
}

export function formatPingDuration(ms: number | null): string {
  if (ms === null || ms <= 0) return '';
  return `${(ms / 1000).toFixed(1)}s`;
}
