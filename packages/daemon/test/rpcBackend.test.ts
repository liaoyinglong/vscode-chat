import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { PersistedTurn } from '@vscode-chat/shared/protocol';
import type { AgentEvent } from '../src/agentBackend.js';
import { encodeRpcSessionDirName, getRpcSessionRoot, RpcBackend } from '../src/rpcBackend.js';

interface RpcTestAccess {
  activeSessionId: string | null;
  child: { stdin: { write: (data: string) => void }; killed: boolean; kill: () => void } | null;
  pending: Map<string, { resolve: (data: Record<string, unknown>) => void; reject: (err: Error) => void }>;
  handleStdoutLine(line: string): void;
  convertRpcMessagesToTurns(sessionId: string, messages: Array<Record<string, unknown>>): PersistedTurn[];
}

function createBackend(agentId: 'pi' | 'omp' = 'pi') {
  const backend = new RpcBackend({ agentId, cwd: '/repo', command: agentId });
  const events: AgentEvent[] = [];
  backend.onEvent((evt) => events.push(evt));
  return {
    backend,
    access: backend as unknown as RpcTestAccess,
    events,
  };
}

describe('RpcBackend protocol parsing', () => {
  it('ignores invalid JSON and settles pending RPC responses', async () => {
    const { backend, access } = createBackend();
    access.handleStdoutLine('{not-json');

    const okPromise = new Promise<Record<string, unknown>>((resolve, reject) => {
      access.pending.set('rpc-1', { resolve, reject });
    });
    access.handleStdoutLine(
      JSON.stringify({ type: 'response', id: 'rpc-1', success: true, data: { value: 42 } })
    );
    await expect(okPromise).resolves.toEqual({ value: 42 });

    const errPromise = new Promise<Record<string, unknown>>((resolve, reject) => {
      access.pending.set('rpc-2', { resolve, reject });
    });
    access.handleStdoutLine(
      JSON.stringify({ type: 'response', id: 'rpc-2', success: false, error: 'boom' })
    );
    await expect(errPromise).rejects.toThrow('boom');
    backend.dispose();
  });

  it('auto-replies to extension_ui_request confirm and cancels input requests', () => {
    const { backend, access } = createBackend();
    const written: string[] = [];
    access.child = { stdin: { write: (data) => written.push(data) }, killed: false, kill: () => {} };

    access.handleStdoutLine(
      JSON.stringify({ type: 'extension_ui_request', id: 'ui-1', method: 'confirm' })
    );
    access.handleStdoutLine(
      JSON.stringify({ type: 'extension_ui_request', id: 'ui-2', method: 'input' })
    );

    expect(written).toEqual([
      JSON.stringify({ type: 'extension_ui_response', id: 'ui-1', confirmed: true }) + '\n',
      JSON.stringify({ type: 'extension_ui_response', id: 'ui-2', cancelled: true }) + '\n',
    ]);
    backend.dispose();
  });

  it('emits streaming text, thought, tool calls, usage with cache drop, and agent_end', () => {
    const { backend, access, events } = createBackend();
    access.activeSessionId = 'pi-1';

    access.handleStdoutLine(
      JSON.stringify({
        type: 'message_update',
        assistantMessageEvent: { type: 'thinking_delta', delta: 'hmm' },
      })
    );
    access.handleStdoutLine(
      JSON.stringify({
        type: 'message_update',
        assistantMessageEvent: { type: 'text_delta', delta: 'answer' },
      })
    );
    access.handleStdoutLine(
      JSON.stringify({
        type: 'tool_execution_start',
        toolCallId: 'tc-1',
        toolName: 'bash',
        args: { cmd: 'ls' },
      })
    );
    access.handleStdoutLine(
      JSON.stringify({
        type: 'tool_execution_end',
        toolCallId: 'tc-1',
        toolName: 'bash',
        isError: true,
        result: 'failed',
      })
    );
    access.handleStdoutLine(
      JSON.stringify({
        type: 'message_end',
        message: {
          role: 'assistant',
          usage: { input: 2_000, output: 100, cacheRead: 28_000, totalTokens: 30_100 },
        },
      })
    );
    access.handleStdoutLine(
      JSON.stringify({
        type: 'message_end',
        message: {
          role: 'assistant',
          usage: { input: 15_000, output: 120, cacheRead: 15_000, totalTokens: 30_120 },
        },
      })
    );
    access.handleStdoutLine(JSON.stringify({ type: 'agent_end' }));

    expect(events[0]).toEqual({
      type: 'acp/agentThoughtChunk',
      payload: { sessionId: 'pi-1', text: 'hmm' },
    });
    expect(events[1]).toEqual({
      type: 'acp/agentMessageChunk',
      payload: { sessionId: 'pi-1', text: 'answer' },
    });
    expect(events[2]).toMatchObject({
      type: 'acp/toolCall',
      payload: { toolCallId: 'tc-1', status: 'in_progress' },
    });
    expect(events[3]).toMatchObject({
      type: 'acp/toolCall',
      payload: { toolCallId: 'tc-1', status: 'failed', rawOutput: 'failed' },
    });
    expect(backend.getSessionUsage('pi-1')?.lastCacheDrop).toEqual({
      prevHitPercent: 93,
      hitPercent: 50,
      missedTokens: 15_000,
      promptTokens: 30_000,
      severity: 'warn',
    });
    expect(events[events.length - 1]).toEqual({
      type: 'acp/turnFinished',
      payload: { sessionId: 'pi-1', stopReason: 'end_turn' },
    });
    backend.dispose();
  });

  it('converts persisted Pi messages into normalized turns', () => {
    const { backend, access } = createBackend();
    const turns = access.convertRpcMessagesToTurns('pi-1', [
      { role: 'user', timestamp: 1000, content: 'hello' },
      {
        role: 'assistant',
        timestamp: 2000,
        content: [
          { type: 'thinking', thinking: 'plan' },
          { type: 'text', text: 'done' },
          { type: 'toolCall', id: 'tc-9', name: 'read', arguments: { path: 'a.ts' } },
        ],
      },
    ]);

    expect(turns).toHaveLength(2);
    expect(turns[0]).toMatchObject({ role: 'user', text: 'hello', createdAt: 1000 });
    expect(turns[1]).toMatchObject({
      role: 'assistant',
      thought: 'plan',
      text: 'done',
      isStreaming: false,
      createdAt: 2000,
    });
    expect(turns[1].toolCalls).toEqual([
      {
        sessionId: 'pi-1',
        toolCallId: 'tc-9',
        title: 'read',
        status: 'completed',
        rawInput: { path: 'a.ts' },
      },
    ]);
    backend.dispose();
  });

  it('attaches toolResult output and expands codemode nestedCalls when converting history', () => {
    const { backend, access } = createBackend();
    const turns = access.convertRpcMessagesToTurns('pi-2', [
      {
        role: 'assistant',
        timestamp: 2000,
        content: [
          {
            type: 'toolCall',
            id: 'cm-1',
            name: 'codemode',
            arguments: { code: 'await tools.read({path:"a.ts"})' },
          },
        ],
      },
      {
        role: 'toolResult',
        toolCallId: 'cm-1',
        toolName: 'codemode',
        isError: false,
        content: [{ type: 'text', text: 'file contents' }],
        details: { calls: [{ id: 'cm-1/1', name: 'read', status: 'ok' }] },
        nestedCalls: {
          calls: [
            { id: 'cm-1/1', name: 'read', status: 'ok', arguments: { path: 'a.ts' } },
          ],
        },
      },
    ]);

    expect(turns).toHaveLength(1);
    expect(turns[0].toolCalls).toEqual([
      {
        sessionId: 'pi-2',
        toolCallId: 'cm-1',
        title: 'codemode',
        status: 'completed',
        rawInput: { code: 'await tools.read({path:"a.ts"})' },
        rawOutput: {
          content: [{ type: 'text', text: 'file contents' }],
          details: { calls: [{ id: 'cm-1/1', name: 'read', status: 'ok' }] },
        },
      },
      {
        sessionId: 'pi-2',
        toolCallId: 'cm-1/1',
        title: 'read',
        status: 'completed',
        rawInput: { path: 'a.ts' },
      },
    ]);
    backend.dispose();
  });

  it('extracts user prompt title even when preceded by a large system message', async () => {
    const tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), 'pi-home-'));
    const prevHome = process.env.HOME;
    const prevUserProfile = process.env.USERPROFILE;
    process.env.HOME = tmpHome;
    process.env.USERPROFILE = tmpHome;
    try {
      const repoCwd = path.resolve('/repo');
      const sessionDir = path.join(
        getRpcSessionRoot('pi', tmpHome),
        encodeRpcSessionDirName('pi', repoCwd)
      );
      await fs.mkdir(sessionDir, { recursive: true });
      const lines = [
        JSON.stringify({ type: 'session', id: 'sess-big-sys', cwd: repoCwd }),
        JSON.stringify({
          type: 'message',
          message: { role: 'system', content: 'x'.repeat(70_000) },
        }),
        JSON.stringify({
          type: 'message',
          message: {
            role: 'user',
            content: [{ type: 'text', text: 'Fix pi session title extraction\nwith details' }],
          },
        }),
      ];
      await fs.writeFile(path.join(sessionDir, 'sess-big-sys.jsonl'), lines.join('\n') + '\n');

      const backend = new RpcBackend({ agentId: 'pi', cwd: repoCwd, command: 'pi' });
      const summaries = await backend.listSessions(repoCwd);
      expect(summaries).toHaveLength(1);
      expect(summaries[0]).toMatchObject({
        sessionId: 'sess-big-sys',
        title: 'Fix pi session title extraction with details',
      });
      backend.dispose();
    } finally {
      if (prevHome === undefined) {
        delete process.env.HOME;
      } else {
        process.env.HOME = prevHome;
      }
      if (prevUserProfile === undefined) {
        delete process.env.USERPROFILE;
      } else {
        process.env.USERPROFILE = prevUserProfile;
      }
      await fs.rm(tmpHome, { recursive: true, force: true });
    }
  });

  it('merges consecutive assistant messages between user turns into a single assistant turn', () => {
    const { backend, access } = createBackend();
    const turns = access.convertRpcMessagesToTurns('pi-merge', [
      { role: 'user', timestamp: 1000, content: 'check fnm and mise' },
      {
        role: 'assistant',
        timestamp: 2000,
        content: [
          { type: 'text', text: 'Checking ' },
          { type: 'toolCall', id: 'tc-1', name: 'bash', arguments: { cmd: 'fnm list' } },
        ],
      },
      {
        role: 'toolResult',
        toolCallId: 'tc-1',
        content: [{ type: 'text', text: 'v20' }],
      },
      {
        role: 'assistant',
        timestamp: 3000,
        content: [
          { type: 'thinking', thinking: 'next step' },
          { type: 'toolCall', id: 'tc-2', name: 'codemode', arguments: { code: 'tools.read()' } },
        ],
      },
      {
        role: 'toolResult',
        toolCallId: 'tc-2',
        isError: true,
        content: [{ type: 'text', text: 'err' }],
        nestedCalls: { calls: [{ id: 'tc-2/1', name: 'read', status: 'error' }] },
      },
      {
        role: 'assistant',
        timestamp: 4000,
        content: [{ type: 'text', text: 'done.' }],
      },
      { role: 'user', timestamp: 5000, content: 'follow up' },
      {
        role: 'assistant',
        timestamp: 6000,
        content: [{ type: 'text', text: 'second reply' }],
      },
    ]);

    expect(turns).toHaveLength(4);
    expect(turns[0]).toMatchObject({ role: 'user', text: 'check fnm and mise' });
    expect(turns[1]).toMatchObject({
      role: 'assistant',
      text: 'Checking done.',
      thought: 'next step',
      createdAt: 2000,
      isStreaming: false,
    });
    expect(turns[1].toolCalls?.map((t) => [t.toolCallId, t.status])).toEqual([
      ['tc-1', 'completed'],
      ['tc-2', 'failed'],
      ['tc-2/1', 'failed'],
    ]);
    expect(turns[2]).toMatchObject({ role: 'user', text: 'follow up' });
    expect(turns[3]).toMatchObject({ role: 'assistant', text: 'second reply' });
    backend.dispose();
  });
});

describe('encodeRpcSessionDirName', () => {
  it('pi wraps the absolute path in double dashes', () => {
    const cwd = process.platform === 'win32'
      ? 'C:\\Users\\long8\\Documents\\work\\vscode-chat'
      : '/home/long8/Documents/work/vscode-chat';
    expect(encodeRpcSessionDirName('pi', cwd)).toBe(
      process.platform === 'win32'
        ? '--C--Users-long8-Documents-work-vscode-chat--'
        : '--home-long8-Documents-work-vscode-chat--'
    );
  });

  it('omp uses a home-relative name when cwd is under the home directory', () => {
    const home = os.homedir();
    const cwd = path.join(home, 'Documents', 'work', 'github', 'vscode-chat');
    expect(encodeRpcSessionDirName('omp', cwd)).toBe('-Documents-work-github-vscode-chat');
  });

  it('omp falls back to the absolute encoding outside the home directory', () => {
    const cwd = process.platform === 'win32' ? 'C:\\Windows\\System32' : '/var/tmp/omp-workspace';
    expect(encodeRpcSessionDirName('omp', cwd)).toBe(
      process.platform === 'win32' ? '--C--Windows-System32--' : '--var-tmp-omp-workspace--'
    );
  });

  it('lists omp sessions from ~/.omp/agent/sessions', async () => {
    const tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), 'omp-home-'));
    const prevHome = process.env.HOME;
    const prevUserProfile = process.env.USERPROFILE;
    process.env.HOME = tmpHome;
    process.env.USERPROFILE = tmpHome;
    try {
      const repoCwd = path.join(tmpHome, 'repo');
      const sessionDir = path.join(
        getRpcSessionRoot('omp', tmpHome),
        encodeRpcSessionDirName('omp', repoCwd)
      );
      await fs.mkdir(sessionDir, { recursive: true });
      await fs.writeFile(
        path.join(sessionDir, 'omp-1.jsonl'),
        JSON.stringify({ type: 'session', id: 'omp-1', cwd: repoCwd }) + '\n' +
          JSON.stringify({ type: 'message', message: { role: 'user', content: 'omp hello' } }) + '\n'
      );
      const backend = new RpcBackend({ agentId: 'omp', cwd: repoCwd, command: 'omp' });
      const summaries = await backend.listSessions(repoCwd);
      expect(summaries).toEqual([
        expect.objectContaining({ sessionId: 'omp-1', title: 'omp hello' }),
      ]);
      backend.dispose();
    } finally {
      if (prevHome === undefined) delete process.env.HOME; else process.env.HOME = prevHome;
      if (prevUserProfile === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = prevUserProfile;
      await fs.rm(tmpHome, { recursive: true, force: true });
    }
  });
});
