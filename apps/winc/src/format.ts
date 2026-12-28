// Stable native control identifiers and bounded presentation of protocol data.
import { createHash } from 'node:crypto';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import type {
  AcpToolCallPayload,
  ContextUsageState,
  PersistedTurnSkillRef,
  SlashCommandItem,
} from '@vscode-chat/shared/protocol';

export const cap = (s: unknown, n = 24_000): string => String(s ?? '').slice(0, n);

export const stableId = (...parts: unknown[]): string =>
  createHash('sha256').update(parts.map(String).join('\0')).digest('hex').slice(0, 20);

export function pretty(value: unknown, max = 120_000): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return cap(value, max);
  try {
    return cap(JSON.stringify(value, null, 2), max);
  } catch {
    return '[unavailable]';
  }
}

export interface WincToolCall {
  toolCallId: string;
  title: string;
  status: string;
  kind: string;
  rawInput?: string;
  rawOutput?: string;
  locations: Array<{ path: string; line: number | null }>;
  diff?: { path: string; oldText: string; newText: string };
}

export function toolUpdate(
  previous: WincToolCall | AcpToolCallPayload | null,
  payload: Partial<AcpToolCallPayload> & { toolCallId: string }
): WincToolCall {
  const merged = { ...(previous ?? {}), ...payload };
  const tool: WincToolCall = {
    toolCallId: cap(merged.toolCallId, 300),
    title: cap(merged.title || 'Tool', 500),
    status: cap(merged.status, 100),
    kind: cap(merged.kind, 100),
    rawInput: merged.rawInput == null ? undefined : pretty(merged.rawInput),
    rawOutput: merged.rawOutput == null ? undefined : pretty(merged.rawOutput),
    locations: Array.isArray(merged.locations)
      ? merged.locations.slice(0, 20).map((l) => ({
          path: cap(l.path, 4096),
          line: Number.isInteger(l.line) && (l.line ?? 0) > 0 ? (l.line as number) : null,
        }))
      : [],
  };
  if (merged.diff) {
    tool.diff = {
      path: cap(merged.diff.path, 4096),
      oldText: cap(merged.diff.oldText, 250_000),
      newText: cap(merged.diff.newText, 250_000),
    };
  }
  return tool;
}

export function compactUsage(usage: ContextUsageState | null | undefined): string[] {
  if (!usage) return [];
  const formatNum = (n: number | null | undefined): string =>
    typeof n === 'number' && Number.isFinite(n) ? n.toLocaleString('en-US') : '–';
  const lines: string[] = [];
  if (
    Number.isFinite(usage.contextWindow) &&
    usage.contextWindow > 0 &&
    Number.isFinite(usage.usedTokens)
  ) {
    lines.push(
      `Context: ${formatNum(usage.usedTokens)} / ${formatNum(usage.contextWindow)} (${Math.round(
        (usage.usedTokens / usage.contextWindow) * 100
      )}%)`
    );
  }
  lines.push(
    `In ${formatNum(usage.inputTokens)} · Out ${formatNum(usage.outputTokens)} · Cache ${formatNum(
      usage.cacheReadTokens
    )}`
  );
  const extra: string[] = [];
  if (typeof usage.lastCacheHitPercent === 'number' && Number.isFinite(usage.lastCacheHitPercent)) {
    extra.push(`Cache hit ${Math.round(usage.lastCacheHitPercent)}%`);
  }
  if (typeof usage.tokensPerSecond === 'number' && Number.isFinite(usage.tokensPerSecond)) {
    extra.push(`${usage.tokensPerSecond.toFixed(1)} t/s`);
  }
  if (typeof usage.lastTurnDurationMs === 'number' && Number.isFinite(usage.lastTurnDurationMs)) {
    extra.push(`${(usage.lastTurnDurationMs / 1000).toFixed(1)}s`);
  }
  if (typeof usage.costUsd === 'number' && Number.isFinite(usage.costUsd)) {
    extra.push(`$${usage.costUsd.toFixed(4)}`);
  }
  if (extra.length) lines.push(extra.join(' · '));
  if (usage.lastCacheDrop) {
    lines.push(
      `Cache drop: ${formatNum(usage.lastCacheDrop.prevHitPercent)}% → ${formatNum(
        usage.lastCacheDrop.hitPercent
      )}%`
    );
  }
  return lines;
}

export const MAX_REVIEWS = 50;

export type ReviewSide = 'editor' | 'before' | 'after';

export interface ReviewAnchor {
  document: number;
  revision: number;
  sideRevision: number;
  side: ReviewSide;
  line: number;
}

export interface WincReviewComment {
  id: string;
  path: string;
  startLine: number;
  endLine: number;
  codeSnippet: string;
  comment: string;
  anchor: ReviewAnchor | null;
}

export interface EditorSelection {
  start?: { line?: number; column?: number };
  end?: { line?: number; column?: number };
}

export interface EditorSnapshot {
  path?: string;
  remote?: unknown;
  text?: string;
  selections?: EditorSelection[];
  document?: number;
  revision?: number;
}

export interface ReviewLineEvent {
  document: number;
  revision: number;
  sideRevision: number;
  side: ReviewSide;
  line: number;
  path?: string | null;
  codeSnippet?: string;
}

export function projectPath(cwd: string | null, path: string | null | undefined): string {
  if (typeof path !== 'string' || !path || !cwd) {
    throw new Error('Review requires a project file.');
  }
  const full = resolve(cwd, path);
  const rel = relative(cwd, full);
  if (!rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) {
    throw new Error('Review requires a file inside this project.');
  }
  return full;
}

export function reviewFromEditor(editor: EditorSnapshot | null | undefined, comment: string): WincReviewComment {
  if (!editor || typeof editor.path !== 'string' || !isAbsolute(editor.path) || editor.remote) {
    throw new Error('Select a local editor file first.');
  }
  const pos = editor.selections?.[0];
  if (!pos?.start || !pos?.end) throw new Error('No editor selection available.');
  const text = typeof editor.text === 'string' ? editor.text : '';
  const start = Math.max(1, pos.start.line || 1);
  // A selection ending at column 1 of the next line does not include that line.
  const end = Math.max(
    start,
    (pos.end.line || start) - (pos.end.column === 1 && (pos.end.line ?? 0) > start ? 1 : 0)
  );
  const snippet = text.split(/\r?\n/).slice(start - 1, Math.min(end, start + 99)).join('\n');
  const anchor: ReviewAnchor | null =
    Number.isSafeInteger(editor.document) && Number.isSafeInteger(editor.revision)
      ? {
          document: editor.document as number,
          revision: editor.revision as number,
          sideRevision: 0,
          side: 'editor',
          line: start,
        }
      : null;
  return {
    id: stableId(editor.path, start, end, comment),
    path: editor.path,
    startLine: start,
    endLine: end,
    codeSnippet: cap(snippet, 10_000),
    comment: cap(comment, 2_000),
    anchor,
  };
}

export function reviewFromLine(
  cwd: string | null,
  event: ReviewLineEvent,
  diffs: Map<number, { path: string }>
): WincReviewComment {
  const { document, revision, sideRevision, side, line } = event;
  if (
    ![document, revision, sideRevision, line].every(Number.isSafeInteger) ||
    line < 1 ||
    !['editor', 'before', 'after'].includes(side)
  ) {
    throw new Error('Invalid review location.');
  }
  const diff = side !== 'editor' ? diffs.get(document) : null;
  const path = projectPath(cwd, event.path || diff?.path);
  return {
    id: stableId(path, document, revision, side, sideRevision, line),
    path,
    startLine: line,
    endLine: line,
    codeSnippet: cap(event.codeSnippet, 10_000),
    comment: '',
    anchor: { document, revision, sideRevision, side, line },
  };
}

export const reviewLocation = (item: Pick<WincReviewComment, 'path' | 'startLine' | 'endLine' | 'anchor'>): string =>
  item.path +
  ':' +
  item.startLine +
  (item.endLine !== item.startLine ? '-' + item.endLine : '') +
  (item.anchor?.side === 'before'
    ? ' (before / original line)'
    : item.anchor?.side === 'after'
      ? ' (after / modified line)'
      : '');

export const reviewText = (items: WincReviewComment[]): string =>
  items.length
    ? 'Review comments:\n' +
      items
        .map((x) => {
          // Preserve source snapshots even if the working file changes. Make the fence
          // longer than any backtick run inside the snippet.
          const fence = '`'.repeat(
            Math.max(3, ...Array.from(x.codeSnippet.matchAll(/`+/g), (m) => m[0].length + 1))
          );
          return `- ${reviewLocation(x)}\n  ${x.comment}\n${fence}\n${x.codeSnippet}\n${fence}`;
        })
        .join('\n\n')
    : '';

export const skillContext = (
  text: string,
  commands: SlashCommandItem[] | null | undefined
): PersistedTurnSkillRef[] => {
  const tokens = new Set((text.match(/(?:^|\s)\/[\w.-]+/g) ?? []).map((t) => t.trim().slice(1)));
  return (commands ?? [])
    .filter((s) => s.kind === 'skill' && Boolean(s.filePath) && tokens.has(s.name.replace(/^\//, '')))
    .map((s) => ({ name: s.name, filePath: s.filePath as string }));
};
