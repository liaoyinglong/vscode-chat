import { describe, expect, it, vi } from 'vitest';
import type { SessionUpdate } from '@agentclientprotocol/sdk';
import type { PersistedTurn } from '@vscode-chat/shared/protocol';
import { AgyAcpClient, type AcpEvent } from '../src/acpClient.js';

interface AgyTestAccess {
  appendReplayUpdate(sessionId: string, turns: PersistedTurn[], update: SessionUpdate): void;
  emitSessionUpdate(sessionId: string, update: SessionUpdate): void;
  applyPromptResponseUsage(
    sessionId: string,
    raw?: {
      inputTokens?: number;
      outputTokens?: number;
      cachedReadTokens?: number;
      totalTokens?: number;
    }
  ): void;
}

function createClient() {
  const client = new AgyAcpClient({ cwd: '/repo', command: 'agy' });
  const events: AcpEvent[] = [];
  client.onEvent((evt) => events.push(evt));
  return {
    client,
    access: client as unknown as AgyTestAccess,
    events,
  };
}

describe('AgyAcpClient protocol parsing', () => {
  it('replays user, assistant, thought, and merged tool_call updates into turns', () => {
    const { client, access } = createClient();
    const turns: PersistedTurn[] = [];

    access.appendReplayUpdate('s1', turns, {
      sessionUpdate: 'user_message_chunk',
      content: { type: 'text', text: 'Hello ' },
    });
    access.appendReplayUpdate('s1', turns, {
      sessionUpdate: 'user_message_chunk',
      content: { type: 'text', text: 'world' },
    });
    access.appendReplayUpdate('s1', turns, {
      sessionUpdate: 'agent_thought_chunk',
      content: { type: 'text', text: 'thinking' },
    });
    access.appendReplayUpdate('s1', turns, {
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: 'Done.' },
    });
    access.appendReplayUpdate('s1', turns, {
      sessionUpdate: 'tool_call',
      toolCallId: 'tc-1',
      title: 'Edit file',
      status: 'pending',
    });
    access.appendReplayUpdate('s1', turns, {
      sessionUpdate: 'tool_call_update',
      toolCallId: 'tc-1',
      status: 'completed',
      content: [
        { type: 'diff', path: '/repo/a.ts', oldText: 'old', newText: 'new' },
      ],
      locations: [{ path: '/repo/a.ts', line: 10 }],
    });

    expect(turns).toHaveLength(2);
    expect(turns[0].text).toBe('Hello world');
    expect(turns[1].thought).toBe('thinking');
    expect(turns[1].text).toBe('Done.');
    expect(turns[1].toolCalls).toHaveLength(1);
    expect(turns[1].toolCalls?.[0].status).toBe('completed');
    expect(turns[1].toolCalls?.[0].diff).toEqual({
      path: '/repo/a.ts',
      oldText: 'old',
      newText: 'new',
    });
    expect(turns[1].toolCalls?.[0].locations).toEqual([{ path: '/repo/a.ts', line: 10 }]);
    client.dispose();
  });

  it('normalizes available_commands_update and distinguishes skill: entries', () => {
    const { client, access, events } = createClient();

    access.emitSessionUpdate('s1', {
      sessionUpdate: 'available_commands_update',
      availableCommands: [
        { name: '/new', description: 'New thread' },
        { name: 'skill:review', description: 'Review changes' },
        { name: '   ', description: 'ignored' },
      ],
    });

    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({
      type: 'acp/availableCommands',
      payload: {
        agentId: 'agy',
        items: [
          {
            name: 'new',
            description: 'New thread',
            kind: 'command',
            insertText: '/new',
            source: 'acp',
          },
          {
            name: 'review',
            description: 'Review changes',
            kind: 'skill',
            insertText: '/skill:review',
            source: 'acp',
          },
        ],
      },
    });
    expect(client.getAvailableCommands()).toHaveLength(2);
    client.dispose();
  });

  it('distinguishes live speed and prompt totals from fresh context usage', () => {
    const { client, access } = createClient();
    const now = vi.spyOn(Date, 'now').mockReturnValue(1000);
    try {
      access.emitSessionUpdate('s1', {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: 'First chunk' },
      });
      now.mockReturnValue(2000);
      access.emitSessionUpdate('s1', {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: 'Second chunk' },
      });
      expect(client.getSessionUsage('s1')).toMatchObject({
        usedTokens: 0, contextTokensFresh: false,
      });
      access.applyPromptResponseUsage('s1', { totalTokens: 65535 });
      expect(client.getSessionUsage('s1')).toMatchObject({
        usedTokens: 65535, contextTokensFresh: false,
      });

      access.emitSessionUpdate('s1', { sessionUpdate: 'usage_update', used: 2000, size: 1000000 });
      access.applyPromptResponseUsage('s1', { totalTokens: 70000 });
      expect(client.getSessionUsage('s1')).toMatchObject({
        usedTokens: 2000, contextTokensFresh: true,
      });

      // Another turn has no context update or prompt usage: retain the display value, not freshness.
      access.applyPromptResponseUsage('s1');
      expect(client.getSessionUsage('s1')).toMatchObject({
        usedTokens: 2000, contextTokensFresh: false,
      });
    } finally {
      now.mockRestore();
      client.dispose();
    }
  });

  it('tracks cumulative usage and detects cache drops across turns', () => {
    const { client, access } = createClient();

    // First turn establishes high cache hit baseline (90%).
    access.applyPromptResponseUsage('s1', {
      inputTokens: 3_000,
      outputTokens: 200,
      cachedReadTokens: 27_000,
      totalTokens: 30_200,
    });
    expect(client.getSessionUsage('s1')?.lastCacheHitPercent).toBe(90);
    expect(client.getSessionUsage('s1')?.lastCacheDrop).toBeNull();

    // Second turn drops to 30% on 30k prompt -> danger (drop = 60 >= 50).
    access.applyPromptResponseUsage('s1', {
      inputTokens: 21_000,
      outputTokens: 300,
      cachedReadTokens: 9_000,
      totalTokens: 30_300,
    });
    const usage = client.getSessionUsage('s1')!;
    expect(usage.inputTokens).toBe(24_000);
    expect(usage.outputTokens).toBe(500);
    expect(usage.cacheReadTokens).toBe(36_000);
    expect(usage.lastCacheHitPercent).toBe(30);
    expect(usage.lastCacheDrop).toEqual({
      prevHitPercent: 90,
      hitPercent: 30,
      missedTokens: 21_000,
      promptTokens: 30_000,
      severity: 'danger',
    });
    client.dispose();
  });
});
