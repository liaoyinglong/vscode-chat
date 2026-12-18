import type { ChatTurn } from '../types';
import { parseStructuredToolData, type StructuredStepsData } from './toolCallFormat';

export interface ActiveStepsState {
  data: StructuredStepsData;
  turnIndex: number;
  turnId: string;
  toolCallId: string;
  /** True when the user has sent at least one newer turn after the turn containing these steps. */
  hasLaterUserTurn: boolean;
  /** True when the turn containing these steps is still actively streaming. */
  isTurnStreaming: boolean;
}

/**
 * Scan chat turns from newest to oldest for the latest `StructuredStepsData` tool call.
 * Returns null if no non-empty steps payload exists in the session.
 */
export function findLatestActiveSteps(turns: readonly ChatTurn[]): ActiveStepsState | null {
  let hasLaterUserTurn = false;

  for (let i = turns.length - 1; i >= 0; i -= 1) {
    const turn = turns[i];
    const calls = turn.toolCalls;
    if (calls && calls.length > 0) {
      for (let j = calls.length - 1; j >= 0; j -= 1) {
        const call = calls[j];
        const parsed = parseStructuredToolData(call);
        if (parsed?.kind === 'steps' && parsed.steps.length > 0) {
          return {
            data: parsed,
            turnIndex: i,
            turnId: turn.id,
            toolCallId: call.toolCallId,
            hasLaterUserTurn,
            isTurnStreaming: Boolean(turn.isStreaming),
          };
        }
      }
    }

    if (turn.role === 'user') {
      hasLaterUserTurn = true;
    }
  }

  return null;
}
