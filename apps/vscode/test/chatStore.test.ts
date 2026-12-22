import { beforeEach, describe, expect, it, vi } from 'vitest';

const postToExtension = vi.fn();

vi.mock('../src/webview/vscodeApi', () => ({
  postToExtension,
}));

const {
  chatState,
  enqueueUserPrompt,
  getActiveSession,
  handleExtensionMessage,
  isTurnStreaming,
  removeQueuedPrompt,
  sendUserPrompt,
} = await import('../src/webview/state/chatStore');

describe('chatStore', () => {
  beforeEach(() => {
    postToExtension.mockReset();
    handleExtensionMessage({
      type: 'host/init',
      payload: {
        placement: 'sidebar',
        workspaceName: 'vscode-chat',
        agentId: 'agy',
        availableAgents: [
          { id: 'agy', name: 'Antigravity', shortName: 'agy' },
          { id: 'pi', name: 'Pi', shortName: 'pi' },
        ],
        connectionState: 'ready',
        activeSessionId: 's-1',
        sessions: [
          {
            id: 's-1',
            title: 'Session 1',
            turns: [],
            createdAt: 1,
            updatedAt: 2,
          },
        ],
        reviewComments: [],
      },
    });
  });

  it('streams chunks, upserts tool calls, attaches cacheDrop, and finishes turn', () => {
    sendUserPrompt('Hello');
    expect(postToExtension).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'acp/sendPrompt',
        payload: expect.objectContaining({ sessionId: 's-1', text: 'Hello' }),
      })
    );
    expect(isTurnStreaming()).toBe(true);

    handleExtensionMessage({
      type: 'acp/agentThoughtChunk',
      payload: { sessionId: 's-1', text: 'thinking' },
    });
    handleExtensionMessage({
      type: 'acp/agentMessageChunk',
      payload: { sessionId: 's-1', text: 'Hi!' },
    });
    handleExtensionMessage({
      type: 'acp/toolCall',
      payload: {
        sessionId: 's-1',
        toolCallId: 'tc-1',
        title: 'Run tests',
        status: 'pending',
      },
    });
    handleExtensionMessage({
      type: 'acp/toolCall',
      payload: {
        sessionId: 's-1',
        toolCallId: 'tc-1',
        title: 'Run tests',
        status: 'completed',
        rawOutput: 'ok',
      },
    });

    const cacheDrop = {
      prevHitPercent: 90,
      hitPercent: 30,
      missedTokens: 25_000,
      promptTokens: 35_000,
      severity: 'danger' as const,
    };
    handleExtensionMessage({
      type: 'acp/usageUpdate',
      payload: {
        agentId: 'agy',
        sessionId: 's-1',
        usage: {
          usedTokens: 35_000,
          contextWindow: 200_000,
          inputTokens: 25_000,
          outputTokens: 500,
          cacheReadTokens: 10_000,
          lastCacheDrop: cacheDrop,
        },
      },
    });

    handleExtensionMessage({
      type: 'acp/turnFinished',
      payload: { sessionId: 's-1', stopReason: 'end_turn' },
    });

    const session = getActiveSession()!;
    const asst = session.turns[session.turns.length - 1];
    expect(isTurnStreaming()).toBe(false);
    expect(asst.thought).toBe('thinking');
    expect(asst.text).toBe('Hi!');
    expect(asst.toolCalls).toHaveLength(1);
    expect(asst.toolCalls?.[0].status).toBe('completed');
    expect(asst.cacheDrop).toEqual(cacheDrop);
    expect(asst.stopReason).toBe('end_turn');
  });

  it('does not re-attach the same carried-over cacheDrop to the next assistant turn', () => {
    const cacheDrop = {
      prevHitPercent: 97,
      hitPercent: 49,
      missedTokens: 95_800,
      promptTokens: 188_000,
      severity: 'warn' as const,
    };

    sendUserPrompt('Turn 1');
    handleExtensionMessage({
      type: 'acp/agentMessageChunk',
      payload: { sessionId: 's-1', text: 'Reply 1' },
    });
    handleExtensionMessage({
      type: 'acp/usageUpdate',
      payload: {
        agentId: 'agy',
        sessionId: 's-1',
        usage: {
          usedTokens: 188_000,
          contextWindow: 1_048_576,
          inputTokens: 95_800,
          outputTokens: 500,
          cacheReadTokens: 92_200,
          lastCacheDrop: cacheDrop,
        },
      },
    });
    handleExtensionMessage({
      type: 'acp/turnFinished',
      payload: { sessionId: 's-1', stopReason: 'end_turn' },
    });

    sendUserPrompt('Turn 2');
    handleExtensionMessage({
      type: 'acp/agentMessageChunk',
      payload: { sessionId: 's-1', text: 'Reply 2' },
    });
    // Mid-turn usage_update / speed update carries over previous turn's lastCacheDrop.
    handleExtensionMessage({
      type: 'acp/usageUpdate',
      payload: {
        agentId: 'agy',
        sessionId: 's-1',
        usage: {
          usedTokens: 190_000,
          contextWindow: 1_048_576,
          inputTokens: 95_800,
          outputTokens: 600,
          cacheReadTokens: 92_200,
          lastCacheDrop: cacheDrop,
        },
      },
    });

    const assistantTurns = getActiveSession()!.turns.filter((t) => t.role === 'assistant');
    expect(assistantTurns).toHaveLength(2);
    expect(assistantTurns[0].cacheDrop).toEqual(cacheDrop);
    expect(assistantTurns[1].cacheDrop).toBeUndefined();

    // Clearing lastCacheDrop on a clean turn allows a later drop with identical metrics.
    handleExtensionMessage({
      type: 'acp/usageUpdate',
      payload: {
        agentId: 'agy',
        sessionId: 's-1',
        usage: {
          usedTokens: 192_000,
          contextWindow: 1_048_576,
          inputTokens: 97_000,
          outputTokens: 800,
          cacheReadTokens: 180_000,
          lastCacheDrop: null,
        },
      },
    });
    handleExtensionMessage({
      type: 'acp/turnFinished',
      payload: { sessionId: 's-1', stopReason: 'end_turn' },
    });

    sendUserPrompt('Turn 3');
    handleExtensionMessage({
      type: 'acp/agentMessageChunk',
      payload: { sessionId: 's-1', text: 'Reply 3' },
    });
    handleExtensionMessage({
      type: 'acp/usageUpdate',
      payload: {
        agentId: 'agy',
        sessionId: 's-1',
        usage: {
          usedTokens: 195_000,
          contextWindow: 1_048_576,
          inputTokens: 192_800,
          outputTokens: 900,
          cacheReadTokens: 272_200,
          lastCacheDrop: cacheDrop,
        },
      },
    });

    const afterThird = getActiveSession()!.turns.filter((t) => t.role === 'assistant');
    expect(afterThird).toHaveLength(3);
    expect(afterThird[2].cacheDrop).toEqual(cacheDrop);
  });

  it('queues prompts while streaming, allows removal, and flushes next on turnFinished', async () => {
    sendUserPrompt('First');
    enqueueUserPrompt('Second');
    enqueueUserPrompt('Third');
    expect(chatState.queuedPrompts).toHaveLength(2);

    const thirdId = chatState.queuedPrompts[1].id;
    removeQueuedPrompt(thirdId);
    expect(chatState.queuedPrompts).toHaveLength(1);

    postToExtension.mockClear();
    handleExtensionMessage({
      type: 'acp/turnFinished',
      payload: { sessionId: 's-1', stopReason: 'end_turn' },
    });
    await Promise.resolve();

    expect(chatState.queuedPrompts).toHaveLength(0);
    expect(postToExtension).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'acp/sendPrompt',
        payload: expect.objectContaining({ sessionId: 's-1', text: 'Second' }),
      })
    );
  });

  it('stops streaming and records error on acp/error', () => {
    sendUserPrompt('Will fail');
    handleExtensionMessage({
      type: 'acp/error',
      payload: { sessionId: 's-1', message: 'network down' },
    });

    expect(isTurnStreaming()).toBe(false);
    const asst = getActiveSession()!.turns[1];
    expect(asst.error).toBe('network down');
  });

  it('preserves rendered turns when host/sessionsUpdated sends empty summary turns', () => {
    sendUserPrompt('Keep me visible');
    handleExtensionMessage({
      type: 'acp/agentMessageChunk',
      payload: { sessionId: 's-1', text: 'Reply kept' },
    });
    handleExtensionMessage({
      type: 'acp/turnFinished',
      payload: { sessionId: 's-1', stopReason: 'end_turn' },
    });

    handleExtensionMessage({
      type: 'host/sessionsUpdated',
      payload: {
        sessions: [
          {
            id: 's-1',
            title: 'Session 1',
            turns: [],
            createdAt: 1,
            updatedAt: 10,
          },
        ],
      },
    });

    const session = getActiveSession()!;
    expect(session.turns).toHaveLength(2);
    expect(session.turns[0].text).toBe('Keep me visible');
    expect(session.turns[1].text).toBe('Reply kept');
  });

  it('updates an earlier assistant turn tool call in place instead of duplicating it into the next turn', () => {
    sendUserPrompt('Ask me');
    handleExtensionMessage({
      type: 'acp/toolCall',
      payload: {
        sessionId: 's-1',
        toolCallId: 'tc-ask',
        title: 'Run ask_question',
        status: 'in_progress',
      },
    });
    // User answers while the tool call is still in_progress.
    sendUserPrompt('Option 1');
    handleExtensionMessage({
      type: 'acp/toolCall',
      payload: {
        sessionId: 's-1',
        toolCallId: 'tc-ask',
        title: 'Run ask_question',
        status: 'completed',
        rawOutput: 'A1: Option 1',
      },
    });

    const turns = getActiveSession()?.turns ?? [];
    const firstAssistant = turns[1];
    const laterTurns = turns.slice(2);
    expect(firstAssistant?.toolCalls).toHaveLength(1);
    expect(firstAssistant?.toolCalls?.[0].status).toBe('completed');
    expect(firstAssistant?.toolCalls?.[0].rawOutput).toBe('A1: Option 1');
    expect(
      laterTurns.some((t) => t.toolCalls?.some((c) => c.toolCallId === 'tc-ask'))
    ).toBe(false);
  });

  it('merges a completed ask_question with a new toolCallId into the earlier open matching ask_question', () => {
    const rawInput = { questions: [{ question: 'Ready?', options: ['Yes', 'No'] }] };
    sendUserPrompt('Ask me');
    handleExtensionMessage({
      type: 'acp/toolCall',
      payload: {
        sessionId: 's-1',
        toolCallId: 'tc-ask-1',
        title: 'Run ask_question',
        status: 'in_progress',
        rawInput,
      },
    });
    sendUserPrompt('Yes');
    handleExtensionMessage({
      type: 'acp/toolCall',
      payload: {
        sessionId: 's-1',
        toolCallId: 'tc-ask-2',
        title: 'Run ask_question',
        status: 'in_progress',
        rawInput,
      },
    });
    handleExtensionMessage({
      type: 'acp/toolCall',
      payload: {
        sessionId: 's-1',
        toolCallId: 'tc-ask-2',
        title: 'Run ask_question',
        status: 'completed',
        rawOutput: 'A1: Yes',
      },
    });

    const turns = getActiveSession()?.turns ?? [];
    expect(turns[1]?.toolCalls).toHaveLength(1);
    expect(turns[1]?.toolCalls?.[0].status).toBe('completed');
    expect(turns[1]?.toolCalls?.[0].rawOutput).toBe('A1: Yes');
    expect(
      turns.slice(2).some((t) => (t.toolCalls?.length ?? 0) > 0)
    ).toBe(false);
  });

  it('preserves streaming assistant turn and prepends user turn from host/sessionsUpdated', () => {
    handleExtensionMessage({
      type: 'acp/agentMessageChunk',
      payload: { sessionId: 's-1', text: 'working on it' },
    });
    handleExtensionMessage({
      type: 'acp/toolCall',
      payload: {
        sessionId: 's-1',
        toolCallId: 'tc-stream-1',
        title: 'Run check',
        status: 'in_progress',
      },
    });
    handleExtensionMessage({
      type: 'host/sessionsUpdated',
      payload: {
        sessions: [
          {
            id: 's-1',
            title: 'User prompt',
            turns: [
              {
                id: 'u-1',
                role: 'user',
                text: 'User prompt',
                createdAt: 10,
              },
            ],
            createdAt: 1,
            updatedAt: 10,
          },
        ],
      },
    });

    const turns = getActiveSession()?.turns ?? [];
    expect(turns).toHaveLength(2);
    expect(turns[0]).toMatchObject({ role: 'user', text: 'User prompt' });
    expect(turns[1]).toMatchObject({
      role: 'assistant',
      text: 'working on it',
      isStreaming: true,
    });
    expect(turns[1].toolCalls).toHaveLength(1);
  });
});
