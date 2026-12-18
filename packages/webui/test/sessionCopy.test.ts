import { describe, expect, it } from 'vitest';
import { buildSessionReadPrompt } from '../src/chat/utils/sessionCopy.js';

describe('buildSessionReadPrompt', () => {
  it('includes both session read and session send commands with title', () => {
    const prompt = buildSessionReadPrompt('sess-123', 'Daemon Refactor');
    expect(prompt).toContain('duneagent session read sess-123');
    expect(prompt).toContain('duneagent session send sess-123');
    expect(prompt).toContain('Daemon Refactor');
  });

  it('omits generic New Thread title', () => {
    const prompt = buildSessionReadPrompt('sess-456', 'New Thread');
    expect(prompt).toContain('duneagent session read sess-456');
    expect(prompt).toContain('duneagent session send sess-456');
    expect(prompt).not.toContain('New Thread');
  });
});
