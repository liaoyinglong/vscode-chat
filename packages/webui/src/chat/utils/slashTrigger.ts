import type { SlashCommandItem } from '@vscode-chat/shared/protocol';

export interface SlashTriggerMatch {
  trigger: '/' | '$';
  query: string;
  rangeStart: number;
  rangeEnd: number;
  isAtPromptStart: boolean;
}

const SCRIPT_PUNCTUATION = /[，。！？；：、（）【】《》「」『』“”‘’]/;
const CURRENCY_AMOUNT = /^\.?[0-9][0-9,._]*(?:[kK]|[mMbBtT]n?|[eE][0-9]+)?(?:[-–][0-9,._]*)?(?:\+[A-Za-z]*|%)?(?:\/[A-Za-z0-9.]*)*$/;

function isBoundaryBefore(char: string | undefined): boolean {
  if (!char) {
    return true;
  }
  return /\s/.test(char) || SCRIPT_PUNCTUATION.test(char);
}

/**
 * Detects an active `/` or `$` trigger at the caret position.
 * - `/` triggers at prompt start (commands + skills) or mid-sentence after whitespace / CJK punctuation (skills only).
 * - Rejects path words containing a second `/` or `\` (e.g. `/src/a.ts`).
 * - `$` triggers anywhere after whitespace / CJK punctuation for skills, rejecting currency amounts like `$10k`.
 */
export function detectSlashTrigger(text: string, cursorInput: number): SlashTriggerMatch | null {
  const cursor = Math.max(0, Math.min(text.length, Math.floor(cursorInput)));
  if (cursor <= 0) {
    return null;
  }

  let tokenStart = cursor - 1;
  while (tokenStart >= 0 && !isBoundaryBefore(text[tokenStart])) {
    tokenStart -= 1;
  }
  tokenStart += 1;

  const token = text.slice(tokenStart, cursor);
  if (!token) {
    return null;
  }

  const triggerChar = token[0];
  if (triggerChar !== '/' && triggerChar !== '$') {
    return null;
  }

  // Check the rest of the word after cursor too, so `/src/a.ts` never triggers even when caret is before the second `/`.
  let wordEnd = cursor;
  while (wordEnd < text.length && !isBoundaryBefore(text[wordEnd])) {
    wordEnd += 1;
  }
  const fullRest = text.slice(tokenStart + 1, wordEnd);
  if (triggerChar === '/' && /[/\\]/.test(fullRest)) {
    return null;
  }

  const query = token.slice(1);
  if (triggerChar === '$' && query.length > 0 && CURRENCY_AMOUNT.test(query)) {
    return null;
  }

  const isAtPromptStart = text.slice(0, tokenStart).trim().length === 0;
  return {
    trigger: triggerChar,
    query,
    rangeStart: tokenStart,
    rangeEnd: cursor,
    isAtPromptStart,
  };
}

function scoreItem(item: SlashCommandItem, rawQuery: string): number | null {
  const q = rawQuery.trim().toLowerCase();
  if (!q) {
    return item.kind === 'command' ? 0 : 1;
  }

  const normalizedQuery = q.startsWith('skill:') ? q.slice('skill:'.length) : q;
  if (q.startsWith('skill:') && item.kind !== 'skill') {
    return null;
  }
  if (!normalizedQuery) {
    return item.kind === 'skill' ? 0 : null;
  }

  const name = item.name.toLowerCase();
  const desc = (item.description ?? '').toLowerCase();

  if (name === normalizedQuery) return 0;
  if (name.startsWith(normalizedQuery)) return 1;
  if (name.split(/[-:_ /]/).some((part) => part.startsWith(normalizedQuery))) return 2;
  if (name.includes(normalizedQuery)) return 3;
  if (desc.includes(normalizedQuery)) return 4;

  // Subsequence fuzzy match on name.
  let qi = 0;
  for (let i = 0; i < name.length && qi < normalizedQuery.length; i += 1) {
    if (name[i] === normalizedQuery[qi]) {
      qi += 1;
    }
  }
  if (qi === normalizedQuery.length) return 5;

  if (item.kind === 'skill' && 'skill'.startsWith(q)) return 6;
  return null;
}

export const BUILTIN_SLASH_COMMANDS: SlashCommandItem[] = [
  {
    name: 'new',
    description: 'Start a new conversation thread',
    kind: 'command',
    insertText: '/new',
    source: 'builtin',
  },
];

export function filterAndRankSlashItems(
  items: SlashCommandItem[],
  trigger: SlashTriggerMatch,
  limit = 20
): SlashCommandItem[] {
  const allowCommands = trigger.trigger === '/' && trigger.isAtPromptStart;
  const candidates = allowCommands ? items : items.filter((item) => item.kind === 'skill');

  const scored: Array<{ item: SlashCommandItem; rank: number }> = [];
  for (const item of candidates) {
    const rank = scoreItem(item, trigger.query);
    if (rank !== null) {
      scored.push({ item, rank });
    }
  }

  scored.sort(
    (a, b) =>
      a.rank - b.rank ||
      (a.item.kind === b.item.kind ? 0 : a.item.kind === 'command' ? -1 : 1) ||
      a.item.name.length - b.item.name.length ||
      a.item.name.localeCompare(b.item.name)
  );

  return scored.slice(0, limit).map((entry) => entry.item);
}

/**
 * Matches an inline code token (e.g. `/fstack-build`, `/skill:fstack-build`, `$fstack-build`)
 * against supported slash commands and skills. Returns the item and its composer insert text.
 */
export function matchSlashCodeToken(
  codeText: string,
  items: SlashCommandItem[]
): { item: SlashCommandItem; insertText: string } | null {
  const trimmed = codeText.trim();
  if (!trimmed || /\s/.test(trimmed)) {
    return null;
  }

  const trigger = trimmed[0];
  if (trigger !== '/' && trigger !== '$') {
    return null;
  }

  const rest = trimmed.slice(1);
  if (!rest || /[/\\]/.test(rest)) {
    return null;
  }

  const isExplicitSkill = trigger === '/' && /^skill:/i.test(rest);
  const rawName = isExplicitSkill ? rest.slice('skill:'.length) : rest;
  const normalizedTarget = rawName.toLowerCase();
  if (!normalizedTarget) {
    return null;
  }

  const allowCommands = trigger === '/' && !isExplicitSkill;
  const allItems = [...BUILTIN_SLASH_COMMANDS, ...items];

  const matched = allItems.find((item) => {
    if (!allowCommands && item.kind !== 'skill') {
      return false;
    }
    const cleanName = item.name.replace(/^\/+/, '').replace(/^skill:/i, '').toLowerCase();
    return cleanName === normalizedTarget;
  });

  if (!matched) {
    return null;
  }

  const insertText =
    matched.insertText ??
    (matched.kind === 'skill' ? `/skill:${matched.name}` : `/${matched.name}`);
  return { item: matched, insertText };
}
