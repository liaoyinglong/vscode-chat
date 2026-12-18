import { describe, expect, it } from 'vitest';
import type { ChatTurn } from '../src/chat/types.ts';
import { findLatestActiveSteps } from '../src/chat/utils/activeSteps.ts';

function makeTurn(overrides: Partial<ChatTurn> & { id: string; role: 'user' | 'assistant' }): ChatTurn {
  return {
    text: '',
    createdAt: 1_700_000_000_000,
    ...overrides,
  };
}

describe('findLatestActiveSteps', () => {
  it('returns null when turns are empty or contain no steps tool calls', () => {
    expect(findLatestActiveSteps([])).toBeNull();
    expect(
      findLatestActiveSteps([
        makeTurn({ id: 'u1', role: 'user', text: 'hi' }),
        makeTurn({
          id: 'a1',
          role: 'assistant',
          toolCalls: [{ toolCallId: 'tc-1', title: 'bash', rawInput: { command: 'ls' } }],
        }),
      ])
    ).toBeNull();
  });

  it('ignores empty steps arrays and picks the latest non-empty steps in the same turn', () => {
    const result = findLatestActiveSteps([
      makeTurn({ id: 'u1', role: 'user', text: 'plan' }),
      makeTurn({
        id: 'a1',
        role: 'assistant',
        toolCalls: [
          {
            toolCallId: 'tc-1',
            title: 'update_steps',
            rawInput: { steps: [{ title: 'Step A', status: 'in_progress' }] },
          },
          {
            toolCallId: 'tc-2',
            title: 'update_steps',
            rawInput: {
              steps: [
                { title: 'Step A', status: 'done' },
                { title: 'Step B', status: 'in_progress' },
              ],
            },
          },
          {
            toolCallId: 'tc-3',
            title: 'update_steps',
            rawInput: { steps: [] },
          },
        ],
      }),
    ]);

    expect(result).not.toBeNull();
    expect(result?.turnId).toBe('a1');
    expect(result?.turnIndex).toBe(1);
    expect(result?.toolCallId).toBe('tc-2');
    expect(result?.hasLaterUserTurn).toBe(false);
    expect(result?.isTurnStreaming).toBe(false);
    expect(result?.data.steps).toEqual([
      { title: 'Step A', status: 'done' },
      { title: 'Step B', status: 'in_progress' },
    ]);
  });

  it('tracks isTurnStreaming accurately from the turn emitting the latest steps', () => {
    const streaming = findLatestActiveSteps([
      makeTurn({ id: 'u1', role: 'user', text: 'run' }),
      makeTurn({
        id: 'a1',
        role: 'assistant',
        isStreaming: true,
        toolCalls: [
          {
            toolCallId: 'tc-1',
            title: 'update_steps',
            rawInput: { steps: [{ title: 'Working', status: 'in_progress' }] },
          },
        ],
      }),
    ]);
    expect(streaming?.isTurnStreaming).toBe(true);

    const finished = findLatestActiveSteps([
      makeTurn({ id: 'u1', role: 'user', text: 'run' }),
      makeTurn({
        id: 'a1',
        role: 'assistant',
        isStreaming: false,
        toolCalls: [
          {
            toolCallId: 'tc-1',
            title: 'update_steps',
            rawInput: { steps: [{ title: 'Working', status: 'in_progress' }] },
          },
        ],
      }),
    ]);
    expect(finished?.isTurnStreaming).toBe(false);
  });

  it('marks hasLaterUserTurn true once the user sends a new turn without new steps', () => {
    const result = findLatestActiveSteps([
      makeTurn({ id: 'u1', role: 'user', text: 'first' }),
      makeTurn({
        id: 'a1',
        role: 'assistant',
        toolCalls: [
          {
            toolCallId: 'tc-1',
            title: 'update_steps',
            rawInput: {
              steps: [{ title: 'Do task', status: 'in_progress' }],
            },
          },
        ],
      }),
      makeTurn({ id: 'u2', role: 'user', text: 'unrelated follow-up' }),
      makeTurn({ id: 'a2', role: 'assistant', text: 'answering...' }),
    ]);

    expect(result).not.toBeNull();
    expect(result?.turnId).toBe('a1');
    expect(result?.hasLaterUserTurn).toBe(true);
  });

  it('resets hasLaterUserTurn to false when the newer turn emits fresh steps', () => {
    const result = findLatestActiveSteps([
      makeTurn({ id: 'u1', role: 'user', text: 'first' }),
      makeTurn({
        id: 'a1',
        role: 'assistant',
        toolCalls: [
          {
            toolCallId: 'tc-1',
            title: 'update_steps',
            rawInput: { steps: [{ title: 'Old step', status: 'done' }] },
          },
        ],
      }),
      makeTurn({ id: 'u2', role: 'user', text: 'second' }),
      makeTurn({
        id: 'a2',
        role: 'assistant',
        toolCalls: [
          {
            toolCallId: 'tc-2',
            title: 'update_steps',
            rawInput: { steps: [{ title: 'New step', status: 'in_progress' }] },
          },
        ],
      }),
    ]);

    expect(result).not.toBeNull();
    expect(result?.turnId).toBe('a2');
    expect(result?.toolCallId).toBe('tc-2');
    expect(result?.hasLaterUserTurn).toBe(false);
  });
});
