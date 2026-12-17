import { describe, expect, it } from 'vitest';
import type { PersistedTurn } from '@vscode-chat/shared/protocol';
import {
  extractCleanHistoryTurns,
  formatHistoryRefsContext,
  isKeepaliveUserText,
  prependHistoryContextToPrompt,
} from '../src/historyContext.js';

describe('historyContext', () => {
  it('detects keepalive user messages', () => {
    expect(isKeepaliveUserText('[keepalive 1/24 07:06:44] Automated cache ping. Reply only: pong')).toBe(
      true
    );
    expect(isKeepaliveUserText('[keepalive]')).toBe(true);
    expect(isKeepaliveUserText('Implement feature X')).toBe(false);
  });

  it('extracts clean user/assistant text while stripping toolCalls, thoughts, and keepalive pairs', () => {
    const turns: PersistedTurn[] = [
      {
        id: 'u1',
        role: 'user',
        text: 'Design the auth flow',
        createdAt: 1,
      },
      {
        id: 'a1',
        role: 'assistant',
        text: 'We should use revocable pairing tokens.',
        thought: 'Internal reasoning that should be omitted',
        toolCalls: [
          {
            sessionId: 's1',
            toolCallId: 'tc1',
            title: 'Read config.ts',
            status: 'completed',
            rawOutput: 'huge file contents...',
          },
        ],
        createdAt: 2,
      },
      {
        id: 'u2',
        role: 'user',
        text: '[keepalive 1/24 07:06:44] Automated cache ping. Reply only: pong',
        createdAt: 3,
      },
      {
        id: 'a2',
        role: 'assistant',
        text: 'pong',
        createdAt: 4,
      },
      {
        id: 'u3',
        role: 'user',
        text: 'Sounds good, proceed.',
        createdAt: 5,
      },
      {
        id: 'a3',
        role: 'assistant',
        text: 'Done, tests pass.',
        createdAt: 6,
      },
    ];

    expect(extractCleanHistoryTurns(turns)).toEqual([
      { role: 'user', text: 'Design the auth flow' },
      { role: 'assistant', text: 'We should use revocable pairing tokens.' },
      { role: 'user', text: 'Sounds good, proceed.' },
      { role: 'assistant', text: 'Done, tests pass.' },
    ]);
  });

  it('formats referenced sessions and truncates oldest turns first under budget', () => {
    const formatted = formatHistoryRefsContext(
      [
        {
          title: 'Auth "Design" <v1>',
          agentId: 'pi',
          turns: [
            { id: 'u1', role: 'user', text: 'A'.repeat(180), createdAt: 1 },
            { id: 'a1', role: 'assistant', text: 'B'.repeat(180), createdAt: 2 },
            { id: 'u2', role: 'user', text: 'Latest question', createdAt: 3 },
            { id: 'a2', role: 'assistant', text: 'Latest conclusion', createdAt: 4 },
          ],
        },
      ],
      450
    );

    expect(formatted).toContain('<referenced_session title="Auth &quot;Design&quot; &lt;v1&gt;" agent="pi">');
    expect(formatted).toContain('earlier history truncated');
    expect(formatted).toContain('Latest question');
    expect(formatted).toContain('Latest conclusion');
    expect(formatted).not.toContain('A'.repeat(180));
  });

  it('prepends history context to both string and ContentBlock[] prompts', () => {
    expect(prependHistoryContextToPrompt('Build it', '')).toBe('Build it');
    expect(prependHistoryContextToPrompt('Build it', '<ctx>old</ctx>')).toBe(
      '<ctx>old</ctx>\n\nBuild it'
    );
    expect(
      prependHistoryContextToPrompt([{ type: 'text', text: 'Build it' }], '<ctx>old</ctx>')
    ).toEqual([
      { type: 'text', text: '<ctx>old</ctx>' },
      { type: 'text', text: 'Build it' },
    ]);
  });
});
