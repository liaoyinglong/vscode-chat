import type { ContentBlock } from '@agentclientprotocol/sdk';
import type { AgentId, PersistedTurn } from '@vscode-chat/shared/protocol';

const KEEPALIVE_USER_TEXT_PATTERN = /^\[keepalive\s+\d+\/\d+\s+\d{2}:\d{2}:\d{2}\]/i;
const DEFAULT_MAX_HISTORY_CHARS = 24_000;
const TRUNCATION_NOTICE = '...[earlier history truncated to fit context budget]...';

export interface CleanHistoryTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface ReferencedHistorySessionInput {
  title: string;
  agentId: AgentId;
  turns: PersistedTurn[];
}

export function isKeepaliveUserText(text: string): boolean {
  const trimmed = text.trim();
  return trimmed === '[keepalive]' || KEEPALIVE_USER_TEXT_PATTERN.test(trimmed);
}

/**
 * Extracts only clean User and Assistant text turns, stripping toolCalls,
 * thought blocks, and keepalive ping/pong pairs.
 */
export function extractCleanHistoryTurns(turns: PersistedTurn[]): CleanHistoryTurn[] {
  const cleaned: CleanHistoryTurn[] = [];
  let skipNextAssistant = false;

  for (const turn of turns) {
    if (turn.role === 'user') {
      if (isKeepaliveUserText(turn.text)) {
        skipNextAssistant = true;
        continue;
      }
      skipNextAssistant = false;
      const text = turn.text.trim();
      if (text) {
        cleaned.push({ role: 'user', text });
      }
      continue;
    }

    if (skipNextAssistant) {
      skipNextAssistant = false;
      continue;
    }

    const text = turn.text.trim();
    if (text) {
      cleaned.push({ role: 'assistant', text });
    }
  }

  return cleaned;
}

function escapeXmlAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function formatSingleSession(session: ReferencedHistorySessionInput, charBudget: number): string {
  const cleanTurns = extractCleanHistoryTurns(session.turns);
  const formattedTurns = cleanTurns.map(
    (t) => `${t.role === 'user' ? 'User' : 'Assistant'}: ${t.text}`
  );

  const header = `<referenced_session title="${escapeXmlAttr(session.title || 'New Thread')}" agent="${session.agentId}">`;
  const footer = '</referenced_session>';

  if (formattedTurns.length === 0) {
    return `${header}\n(no text turns)\n${footer}`;
  }

  const overhead = header.length + footer.length + 2;
  const bodyBudget = Math.max(200, charBudget - overhead);

  // Keep the most recent turns first when truncating from the front.
  const kept: string[] = [];
  let used = 0;
  let truncated = false;

  for (let i = formattedTurns.length - 1; i >= 0; i--) {
    const entry = formattedTurns[i];
    const separator = kept.length > 0 ? 2 : 0;
    if (used + separator + entry.length <= bodyBudget) {
      kept.unshift(entry);
      used += separator + entry.length;
    } else {
      truncated = true;
      if (kept.length === 0) {
        const tailBudget = Math.max(80, bodyBudget - TRUNCATION_NOTICE.length - 2);
        kept.unshift(entry.slice(-tailBudget));
      }
      break;
    }
  }

  const body = truncated ? `${TRUNCATION_NOTICE}\n\n${kept.join('\n\n')}` : kept.join('\n\n');
  return `${header}\n${body}\n${footer}`;
}

export function formatHistoryRefsContext(
  sessions: ReferencedHistorySessionInput[],
  maxTotalChars = DEFAULT_MAX_HISTORY_CHARS
): string {
  if (sessions.length === 0) {
    return '';
  }

  const wrapperStart = '<referenced_sessions>\n';
  const wrapperEnd = '\n</referenced_sessions>';
  const available = Math.max(400, maxTotalChars - wrapperStart.length - wrapperEnd.length);
  const perSessionBudget = Math.floor(available / sessions.length);

  const blocks = sessions.map((session) => formatSingleSession(session, perSessionBudget));
  return `${wrapperStart}${blocks.join('\n\n')}${wrapperEnd}`;
}

export function prependHistoryContextToPrompt(
  prompt: string | ContentBlock[],
  historyContext: string
): string | ContentBlock[] {
  const trimmed = historyContext.trim();
  if (!trimmed) {
    return prompt;
  }
  if (typeof prompt === 'string') {
    return `${trimmed}\n\n${prompt}`;
  }
  return [{ type: 'text', text: trimmed }, ...prompt];
}
