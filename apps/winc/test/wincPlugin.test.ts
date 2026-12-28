import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Socket } from 'node:net';
import type {
  DaemonClientMessage,
  DaemonRpcMethod,
  DaemonRpcRequestMap,
  DaemonRpcResponseMap,
  PersonalApprovalItem,
} from '@vscode-chat/shared/daemonProtocol';
import type { AgentId } from '@vscode-chat/shared/protocol';
import { describe, expect, it } from 'vitest';
import {
  Chat,
  DaemonClient,
  daemonUrl,
  frame,
  parser,
  type DaemonClientLike,
  type DaemonClientOptions,
  type DaemonEventEnvelope,
  type WincNode,
} from '../src/main.js';

const tick = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

class FakeDune implements DaemonClientLike {
  public onEvent: (msg: DaemonEventEnvelope) => void;
  public onClose: () => void;
  public requests: Array<{ method: string; params: Record<string, unknown> }> = [];
  public sent: DaemonClientMessage[] = [];
  public closed = false;
  public rpcOverride?: (method: string, params: Record<string, unknown>) => Promise<unknown>;

  constructor(options: DaemonClientOptions) {
    this.onEvent = options.onEvent ?? (() => {});
    this.onClose = options.onClose ?? (() => {});
  }

  async connect(): Promise<void> {}

  send(msg: DaemonClientMessage): void {
    if (this.closed) throw new Error('closed');
    this.sent.push(msg);
  }

  close(): void {
    this.closed = true;
  }

  emit(type: string, payload: Record<string, unknown>, workspaceKey = '/project', agentId: AgentId = 'pi'): void {
    this.onEvent({
      workspaceKey,
      agentId,
      event: { type, payload } as DaemonEventEnvelope['event'],
    });
  }

  async rpc<M extends DaemonRpcMethod>(
    method: M,
    params: DaemonRpcRequestMap[M]
  ): Promise<DaemonRpcResponseMap[M]> {
    const p = params as Record<string, unknown>;
    if (this.rpcOverride) {
      return (await this.rpcOverride(method, p)) as DaemonRpcResponseMap[M];
    }
    return (await this.defaultRpc(method, p)) as DaemonRpcResponseMap[M];
  }

  async defaultRpc(method: string, params: Record<string, unknown>): Promise<unknown> {
    this.requests.push({ method, params });
    if (method === 'workspace/init') {
      return {
        workspaceKey: params.cwd,
        agentId: (params.agentId as AgentId | undefined) ?? 'pi',
        sessions: [{ id: 'old', title: 'History', turns: [{ id: 'u', role: 'user', text: 'Earlier question' }] }],
      };
    }
    if (method === 'sessions/create') {
      return { session: { id: 'new', title: 'New', turns: [] } };
    }
    if (method === 'sessions/load') {
      return {
        session: {
          id: params.sessionId,
          title: 'History',
          turns: [{ id: 'u', role: 'user', text: 'Earlier question' }],
        },
      };
    }
    if (method === 'prompt/send') {
      this.emit(
        'daemon/userTurnAppended',
        { sessionId: params.sessionId, prompt: params.displayPrompt },
        params.cwd as string,
        params.agentId as AgentId
      );
      return { ok: true };
    }
    if (method === 'prompt/cancel') return { ok: true };
    throw new Error('unexpected RPC ' + method);
  }
}

function setup() {
  const pages: Array<{ method: string; params: Record<string, unknown> }> = [];
  const clients: FakeDune[] = [];
  const chat = new Chat(
    (method, params) => pages.push({ method, params }),
    (options) => {
      const client = new FakeDune(options);
      clients.push(client);
      return client;
    }
  );
  chat.handle('winc/initialize', { workspace: { path: '/project', remote: null } });
  chat.handle('winc/pageOpened', { page: 'chat', tab: 12 });
  return { chat, pages, clients };
}

const flatten = (nodes: WincNode[]): WincNode[] =>
  nodes.flatMap((n) => [n, ...flatten(n.children ?? [])]);

const tinyPng =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X/wAAAABJRU5ErkJggg==';

describe('@vscode-chat/winc plugin', () => {
  it('handles workspace scope, subscribe, create, streaming, stop and session history', async () => {
    const { chat, clients } = setup();
    await tick();
    const ws = clients[0];
    expect(chat.agent).toBe('pi');
    expect(chat.status).toBe('connected');
    expect(ws.sent[0].type).toBe('subscribe');
    expect((ws.sent[0] as { cwd?: string }).cwd).toBe('/project');
    chat.draft = 'Explain src/main.ts';
    await chat.send();
    expect(ws.requests.map((x) => x.method)).toEqual(['workspace/init', 'sessions/create', 'prompt/send']);
    expect(ws.requests.at(-1)?.params).toEqual({
      cwd: '/project',
      agentId: 'pi',
      sessionId: 'new',
      prompt: 'Explain src/main.ts',
      displayPrompt: 'Explain src/main.ts',
    });
    expect(chat.draft).toBe('');
    expect(chat.turns.length).toBe(1);
    ws.emit('acp/agentMessageChunk', { sessionId: 'new', text: 'ignore' }, '/other');
    ws.emit('acp/agentMessageChunk', { sessionId: 'old', text: 'ignore' });
    ws.emit('acp/agentMessageChunk', { sessionId: 'new', text: 'Hello' });
    ws.emit('acp/agentMessageChunk', { sessionId: 'new', text: ' world' });
    expect(chat.turns.at(-1)?.text).toBe('Hello world');
    await chat.cancel();
    expect(ws.requests.at(-1)?.method).toBe('prompt/cancel');
    ws.emit('acp/turnFinished', { sessionId: 'new', stopReason: 'end_turn' });
    await chat.load('old');
    expect(chat.turns[0].text).toBe('Earlier question');
    chat.handle('winc/pageClosed', { page: 'chat', tab: 12 });
    expect(ws.sent.at(-1)?.type).toBe('unsubscribe');
    expect(ws.closed).toBe(true);
  });

  it('drops old session, draft and late old events on workspace switch; rejects remote', async () => {
    const { chat, clients } = setup();
    await tick();
    await chat.newSession();
    chat.draft = 'old draft';
    chat.handle('winc/workspaceChanged', { path: '/new-root', remote: null });
    await tick();
    expect(chat.cwd).toBe('/new-root');
    expect(chat.sessionId).toBeNull();
    expect(chat.draft).toBe('');
    expect(clients[0].closed).toBe(true);
    clients[0].emit('daemon/sessionsUpdated', { sessions: [{ id: 'wrong', turns: [] }] });
    expect(chat.sessions[0].id).toBe('old');
    chat.handle('winc/workspaceChanged', { path: null, remote: { host: 'remote', path: '/project' } });
    expect(chat.cwd).toBeNull();
    expect(chat.client).toBeNull();
  });

  it('does not launch or resend a prompt on failed or closed connection', async () => {
    const { chat, clients } = setup();
    await tick();
    clients[0].onClose();
    await chat.send('do not resend');
    expect(clients[0].requests.length).toBe(1);
    expect(chat.status).toBe('disconnected');
    chat.resetConnection();
  });

  it('handles split and concatenated multibyte frames', () => {
    const messages: Record<string, unknown>[] = [];
    const read = parser((x) => messages.push(x));
    const all = Buffer.concat([frame({ type: 'a', text: '你好' }), frame({ type: 'b' })]);
    for (let i = 0; i < all.length; i += 3) read(all.subarray(i, i + 3));
    expect(messages).toEqual([{ type: 'a', text: '你好' }, { type: 'b' }]);
  });

  it('correlates WebSocket RPC envelopes, responses and events', async () => {
    class MockSocket extends EventTarget {
      public url: URL | string;
      public sent: Array<Record<string, unknown>> = [];
      public readyState = 0;
      constructor(url: URL | string) {
        super();
        this.url = url;
        queueMicrotask(() => {
          this.readyState = 1;
          this.dispatchEvent(new Event('open'));
        });
      }
      send(raw: string): void {
        this.sent.push(JSON.parse(raw) as Record<string, unknown>);
      }
      incoming(data: unknown): void {
        this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(data) }));
      }
      close(): void {
        this.readyState = 3;
        this.dispatchEvent(new Event('close'));
      }
    }
    const events: DaemonEventEnvelope[] = [];
    const client = new DaemonClient({
      Socket: MockSocket as unknown as new (url: URL | string) => MockSocket,
      url: async () => new URL('ws://127.0.0.1:12345/ws?token=fixture'),
      onEvent: (m) => events.push(m),
    });
    await client.connect();
    const socket = client.ws as unknown as MockSocket;
    const response = client.rpc('workspace/init', { cwd: '/project' });
    const req = socket.sent[0];
    expect(req.type).toBe('req');
    expect(req.method).toBe('workspace/init');
    socket.incoming({ type: 'res', id: req.id, ok: true, data: { ok: true } });
    expect(await response).toEqual({ ok: true });
    socket.incoming({ type: 'event', workspaceKey: '/project', agentId: 'agy', event: { type: 'acp/turnFinished' } });
    expect(events.length).toBe(1);
    const pending = client.rpc('sessions/sync', { cwd: '/project', agentId: 'agy' });
    client.close();
    await expect(pending).rejects.toThrow(/closed/);
  });

  it('completes a real loopback WebSocket handshake and framed RPC against a mock daemon', async () => {
    const server = createServer();
    const sockets = new Set<Socket>();
    let seen: string | undefined;
    const upgraded = new Promise<void>((resolveUpgrade) => {
      server.on('upgrade', (req, socket) => {
        const netSocket = socket as Socket;
        seen = req.url;
        sockets.add(netSocket);
        netSocket.on('close', () => sockets.delete(netSocket));
        const accept = createHash('sha1')
          .update(String(req.headers['sec-websocket-key']) + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
          .digest('base64');
        netSocket.write(
          'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' +
            accept +
            '\r\n\r\n'
        );
        let buffered = Buffer.alloc(0);
        netSocket.on('data', (chunk) => {
          buffered = Buffer.concat([buffered, chunk]);
          while (buffered.length >= 2) {
            const opcode = buffered[0] & 15;
            const length = buffered[1] & 127;
            if (length >= 126 || !(buffered[1] & 128)) {
              netSocket.destroy();
              return;
            }
            if (buffered.length < 6 + length) return;
            const mask = buffered.subarray(2, 6);
            const data = Buffer.from(buffered.subarray(6, 6 + length));
            for (let i = 0; i < data.length; i++) data[i] ^= mask[i % 4];
            buffered = buffered.subarray(6 + length);
            if (opcode === 8) {
              netSocket.end(Buffer.from([0x88, 0]));
              return;
            }
            if (opcode !== 1) continue;
            const rpc = JSON.parse(data.toString()) as { id: string };
            const reply = Buffer.from(JSON.stringify({ type: 'res', id: rpc.id, ok: true, data: { ok: true } }));
            netSocket.write(Buffer.concat([Buffer.from([0x81, reply.length]), reply]));
          }
        });
        resolveUpgrade();
      });
    });
    await new Promise<void>((resolveListen, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolveListen());
    });
    const addr = server.address() as AddressInfo;
    const client = new DaemonClient({
      url: async () => new URL(`ws://127.0.0.1:${addr.port}/ws?token=fixture`),
    });
    try {
      await client.connect();
      await upgraded;
      expect(seen).toBe('/ws?token=fixture');
      expect(await client.rpc('workspace/init', { cwd: '/p' })).toEqual({ ok: true });
    } finally {
      client.close();
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    }
  });

  it('allows daemon token only for local loopback addresses', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dune-state-test-'));
    const old = process.env.DUNEAGENT_HOME;
    process.env.DUNEAGENT_HOME = dir;
    try {
      await writeFile(join(dir, 'daemon.json'), JSON.stringify({ host: '0.0.0.0', port: 65432, token: 'fixture & token' }));
      const url = await daemonUrl();
      expect(url.hostname).toBe('127.0.0.1');
      expect(url.searchParams.get('token')).toBe('fixture & token');
      await writeFile(join(dir, 'daemon.json'), JSON.stringify({ host: '10.0.0.2', port: 65432, token: 'fixture-secret' }));
      await expect(daemonUrl()).rejects.toSatisfy(
        (err: Error) => /Invalid local/.test(err.message) && !err.message.includes('fixture-secret')
      );
    } finally {
      if (old === undefined) delete process.env.DUNEAGENT_HOME;
      else process.env.DUNEAGENT_HOME = old;
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('sends pasted image as an ACP ContentBlock with inline token and retained history preview', async () => {
    const { chat, clients, pages } = setup();
    await tick();
    chat.handle('winc/paste', { page: 'chat', tab: 12, id: 'prompt-1', mime: 'image/png', data: tinyPng });
    expect(chat.images.length).toBe(1);
    expect(chat.draft).toMatch(/\[#image1\]/);
    expect(pages.some((p) => p.method === 'winc/putImage' && p.params.data === tinyPng)).toBe(true);
    await chat.send();
    const prompt = clients[0].requests.at(-1)!;
    expect(prompt.method).toBe('prompt/send');
    expect(prompt.params.displayPrompt).toBe('[#image1]');
    expect(prompt.params.prompt).toEqual([
      { type: 'text', text: '[#image1]' },
      { type: 'image', mimeType: 'image/png', data: tinyPng },
    ]);
    expect(chat.images.length).toBe(0);
    expect(chat.turns[0].imagesPending).toBe(true);
    expect(chat.turns[0].images).toBeUndefined();
    clients[0].emit('daemon/sessionsUpdated', {
      sessions: [
        {
          id: 'new',
          turns: [{ id: 'u', role: 'user', text: '[#image1]', images: [{ token: '[#image1]', dataUrl: 'data:image/png;base64,' + tinyPng }] }],
        },
      ],
    });
    expect(chat.turns[0].images?.[0].dataUrl).toBe('data:image/png;base64,' + tinyPng);
    chat.resetConnection();
  });

  it('handles mixed drop by adding ordinary file path text and encoding real images', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dune-attach-'));
    const { chat, clients } = setup();
    await tick();
    const image = join(dir, 'screen.png');
    const file = join(dir, 'notes with spaces.md');
    try {
      await writeFile(image, Buffer.from(tinyPng, 'base64'));
      await writeFile(file, 'PRIVATE_CONTENT_ONLY_PATH_SHOULD_BE_SENT');
      chat.handle('winc/drop', { page: 'chat', tab: 12, id: 'attachment-drop', paths: [file, image] });
      await chat.send();
      const request = clients[0].requests.at(-1)!;
      expect(request.method).toBe('prompt/send');
      expect(String(request.params.displayPrompt)).toContain(JSON.stringify(file));
      expect(String(request.params.displayPrompt)).toContain('[#image1]');
      expect(JSON.stringify(request)).not.toContain('PRIVATE_CONTENT_ONLY_PATH_SHOULD_BE_SENT');
      expect((request.params.prompt as Array<{ data?: string }>)[1].data).toBe(tinyPng);
    } finally {
      chat.resetConnection();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('chooses files via host picker and clears token/block when removing an image', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dune-choose-'));
    const path = join(dir, 'image.png');
    const { chat, clients } = setup();
    await tick();
    try {
      await writeFile(path, Buffer.from(tinyPng, 'base64'));
      chat.hostRequest = async (method, params) => {
        expect(method).toBe('winc/chooseFile');
        expect(params.multiple).toBe(true);
        return { paths: [path] };
      };
      await chat.chooseAttachments();
      expect(chat.images.length).toBe(1);
      chat.removeImage(chat.images[0].token);
      expect(chat.images.length).toBe(0);
      expect(chat.draft).not.toContain('[#image');
      await chat.send('Just text');
      expect(clients[0].requests.at(-1)?.params.prompt).toBe('Just text');
    } finally {
      chat.resetConnection();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('supports model/effort options, usage events, thinking, tool details and native diff', async () => {
    const { chat, clients, pages } = setup();
    await tick();
    const ws = clients[0];
    ws.rpcOverride = async (method, params) => {
      if (method === 'config/setOption') {
        ws.requests.push({ method, params });
        return { sessionConfig: { ...chat.sessionConfig, modelId: params.value } };
      }
      return ws.defaultRpc(method, params);
    };
    await chat.newSession();
    chat.sessionConfig = {
      modelId: 'm1',
      modelConfigId: 'model',
      availableModels: [{ value: 'm1', name: 'Model 1' }, { value: 'm2', name: 'Model 2' }],
      effortId: 'low',
      effortConfigId: 'effort',
      availableEfforts: [{ value: 'low', name: 'Low' }, { value: 'high', name: 'High' }],
    };
    await chat.setOption('model', 'm2');
    expect(ws.requests.at(-1)?.params.configId).toBe('model');
    expect(chat.sessionConfig.modelId).toBe('m2');
    await chat.setOption('effort', 'high');
    expect(ws.requests.at(-1)?.params.configId).toBe('effort');
    ws.emit('acp/usageUpdate', { sessionId: 'new', usage: { usedTokens: 2000, contextWindow: 4000, inputTokens: 150, outputTokens: 15, cacheReadTokens: 100 } });
    ws.emit('acp/agentThoughtChunk', { sessionId: 'new', text: 'Inspecting files.' });
    ws.emit('acp/toolCall', { sessionId: 'new', toolCallId: 't1', title: 'Edit file', status: 'in_progress', rawInput: { path: '/project/short.rs' }, diff: { path: '/project/short.rs', oldText: 'old', newText: 'new' } });
    ws.emit('acp/toolCall', { sessionId: 'new', toolCallId: 't1', status: 'completed', rawOutput: 'done' });
    ws.emit('acp/turnFinished', { sessionId: 'new', stopReason: 'end_turn' });
    expect(chat.turns.at(-1)?.toolCalls?.[0].title).toBe('Edit file');
    expect(chat.turns.at(-1)?.toolCalls?.[0].rawOutput).toBe('done');
    const find = (label: string) => flatten(chat.nodes()).find((n) => n.type === 'button' && n.text?.includes(label));
    let node = find('Thinking');
    expect(node).toBeDefined();
    chat.actions.get(node!.id!)?.();
    expect(flatten(chat.nodes()).some((n) => n.type === 'markdown' && n.source === 'Inspecting files.')).toBe(true);
    node = find('Used 1 tool');
    chat.actions.get(node!.id!)?.();
    node = find('Edit file');
    chat.actions.get(node!.id!)?.();
    let diff: { method: string; params: Record<string, unknown> } | undefined;
    chat.hostRequest = async (method, params) => {
      diff = { method, params };
      return {};
    };
    node = find('Open native diff');
    chat.actions.get(node!.id!)?.();
    await tick();
    expect(diff?.method).toBe('winc/showDiff');
    expect((diff?.params.left as { text: string }).text).toBe('old');
    expect((diff?.params.right as { text: string }).text).toBe('new');
    expect(JSON.stringify(pages.at(-1))).toContain('Context 50%');
    chat.resetConnection();
  });

  it('submits queued prompt only after previous turn completes', async () => {
    const { chat, clients } = setup();
    await tick();
    await chat.send('first');
    await chat.send('second');
    expect(chat.queue.length).toBe(1);
    expect(clients[0].requests.filter((r) => r.method === 'prompt/send').length).toBe(1);
    clients[0].emit('acp/turnFinished', { sessionId: 'new', stopReason: 'end_turn' });
    if (chat.queueTimer) clearTimeout(chat.queueTimer);
    await chat.sendQueued();
    expect(chat.queue.length).toBe(0);
    expect(clients[0].requests.filter((r) => r.method === 'prompt/send').length).toBe(2);
    expect(clients[0].requests.at(-1)?.params.displayPrompt).toBe('second');
    chat.resetConnection();
  });

  it('never borrows the current draft thumbnail for queued or sibling-view images', async () => {
    const { chat, clients } = setup();
    const sibling = setup();
    await tick();
    await chat.send('first');
    await sibling.chat.newSession();
    const imageB =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    chat.handle('winc/paste', { page: 'chat', tab: 12, id: `prompt-${chat.inputVersion}`, mime: 'image/png', data: tinyPng });
    expect(chat.images[0].token).toBe('[#image1]');
    await chat.send();
    expect(chat.queue.length).toBe(1);
    chat.handle('winc/paste', { page: 'chat', tab: 12, id: `prompt-${chat.inputVersion}`, mime: 'image/png', data: imageB });
    sibling.chat.handle('winc/paste', { page: 'chat', tab: 12, id: `prompt-${sibling.chat.inputVersion}`, mime: 'image/png', data: imageB });
    expect(chat.images[0].token).toBe('[#image1]');
    expect(sibling.chat.images[0].token).toBe('[#image1]');
    clients[0].emit('acp/turnFinished', { sessionId: 'new', stopReason: 'end_turn' });
    if (chat.queueTimer) clearTimeout(chat.queueTimer);
    await chat.sendQueued();
    const request = clients[0].requests.at(-1)!;
    expect((request.params.prompt as Array<{ data?: string }>)[1].data).toBe(tinyPng);
    expect(chat.queue.length).toBe(0);
    sibling.clients[0].emit('daemon/userTurnAppended', { sessionId: 'new', prompt: '[#image1]' });
    for (const view of [chat, sibling.chat]) {
      expect(view.turns.at(-1)?.imagesPending).toBe(true);
      expect(view.turns.at(-1)?.images).toBeUndefined();
      expect(view.images[0].data).toBe(imageB);
    }
    const sessions = [
      {
        id: 'new',
        turns: [{ id: 'u', role: 'user', text: '[#image1]', images: [{ token: '[#image1]', dataUrl: 'data:image/png;base64,' + tinyPng }] }],
      },
    ];
    clients[0].emit('daemon/sessionsUpdated', { sessions });
    sibling.clients[0].emit('daemon/sessionsUpdated', { sessions });
    for (const view of [chat, sibling.chat]) {
      expect(view.turns.at(-1)?.images?.[0].dataUrl).toBe('data:image/png;base64,' + tinyPng);
      expect(view.images[0].data).toBe(imageB);
      view.resetConnection();
    }
  });

  it('preserves queue and pauses dispatch when a queued send is rejected', async () => {
    const { chat, clients } = setup();
    await tick();
    await chat.send('first');
    await chat.send('second');
    const ws = clients[0];
    ws.rpcOverride = (method, params) =>
      method === 'prompt/send' ? Promise.resolve({ ok: false }) : ws.defaultRpc(method, params);
    ws.emit('acp/turnFinished', { sessionId: 'new', stopReason: 'end_turn' });
    if (chat.queueTimer) clearTimeout(chat.queueTimer);
    await chat.sendQueued();
    expect(chat.queue.length).toBe(1);
    expect(chat.queuePaused).toBe(true);
    expect(chat.error).toMatch(/did not accept/);
    chat.resetConnection();
  });

  it('scopes approvals to the project and requires explicit confirmation', async () => {
    const { chat, clients } = setup();
    await tick();
    const ws = clients[0];
    const local: PersonalApprovalItem = {
      id: 'local',
      personalAgentId: 'pa',
      kind: 'project_session_dispatch',
      status: 'pending',
      title: 'Review work',
      summary: '',
      payload: { workspaceCwd: '/project', prompt: 'Inspect project' },
      decisionNote: null,
      result: null,
      createdAt: 0,
      decidedAt: null,
    };
    ws.rpcOverride = async (method, params) => {
      if (method === 'personalAgent/get') {
        return {
          approvals: [
            local,
            { ...local, id: 'elsewhere', payload: { workspaceCwd: '/other' } },
            { ...local, id: 'unrelated', kind: 'reply_draft' },
          ],
        };
      }
      if (method === 'personalAgent/approvals/decide') {
        ws.requests.push({ method, params });
        return { approval: { ...local, status: 'dispatched' } };
      }
      return ws.defaultRpc(method, params);
    };
    await chat.refreshApprovals();
    expect(chat.approvals.map((a) => a.id)).toEqual(['local']);
    chat.hostRequest = async () => ({ index: 0 });
    await chat.decideApproval(local, 'approve');
    expect(ws.requests.some((r) => r.method === 'personalAgent/approvals/decide')).toBe(false);
    chat.hostRequest = async () => ({ index: 1 });
    await chat.decideApproval(local, 'approve');
    expect(ws.requests.at(-1)?.params).toEqual({ id: 'local', decision: 'approve', force: false });
    chat.resetConnection();
  });

  it('uses shared prompt protocol for slash skills, editor review and history refs', async () => {
    const { chat, clients } = setup();
    await tick();
    chat.agent = 'agy';
    chat.slashCommands = [{ name: 'review', description: '', kind: 'skill', filePath: '/project/skills/review.md' }];
    chat.hostRequest = async (method) => {
      if (method === 'winc/getEditor') {
        return { path: '/project/main.rs', text: 'line one\nline two', selections: [{ start: { line: 2, column: 1 }, end: { line: 2, column: 4 } }] };
      }
      return { value: 'Please review this code' };
    };
    await chat.addReview();
    chat.historyRefs = [{ sessionId: 'some', agentId: 'pi', title: 'Prior chat' }];
    chat.draft = '/review';
    await chat.send();
    const args = clients[0].requests.at(-1)!.params;
    expect(args.skillRefs).toEqual([{ name: 'review', filePath: '/project/skills/review.md' }]);
    expect((args.historyRefs as Array<{ sessionId: string }>)[0].sessionId).toBe('some');
    expect(String(args.prompt)).toMatch(/line two/);
    expect(String(args.prompt)).toMatch(/Referenced skills/);
    chat.resetConnection();
  });

  it('keeps conversation-first layout with one header and a fixed compact composer', async () => {
    const { chat, clients } = setup();
    await tick();
    await chat.newSession();
    chat.sessionConfig = {
      modelId: 'example',
      availableModels: [{ value: 'example', name: 'Example Model' }],
      effortId: 'medium',
      availableEfforts: [{ value: 'medium', name: 'Medium' }],
    };
    const ws = clients[0];
    ws.emit('daemon/userTurnAppended', { sessionId: 'new', prompt: 'Explain this project' });
    ws.emit('acp/agentMessageChunk', { sessionId: 'new', text: 'Here is the summary.' });
    const nodes = chat.nodes();
    const transcript = nodes.find((n) => n.id === 'transcript')!;
    const composer = nodes.find((n) => n.id === 'attachment-drop')!;
    expect(nodes.indexOf(transcript)).toBe(1);
    expect(transcript.grow).toBe(true);
    expect(transcript.anchor).toBe('end');
    expect(transcript.gap).toBe(16);
    expect(nodes.at(-1)).toBe(composer);
    expect(flatten(transcript.children ?? []).some((n) => n.type === 'markdown' && n.role === 'reading' && n.source === 'Here is the summary.')).toBe(true);
    expect(transcript.children?.some((n) => n.style === 'card')).toBe(true);
    const input = composer.children?.find((n) => n.type === 'input')!;
    expect(input.multiline && input.images && input.files && input.submit === 'enter').toBe(true);
    const toolbar = composer.children?.find((n) => n.direction === 'row')!;
    expect(toolbar.children?.map((n) => n.id)).toEqual(['attach', 'model-menu', 'stop', 'send']);
    expect(toolbar.children?.at(-1)?.tooltip).toBe('Queue prompt');
    expect(toolbar.children?.[1].fill && toolbar.children?.[1].quiet).toBe(true);
    expect(toolbar.children?.[1].text).toMatch(/Medium/);
    expect(nodes[0].children?.[0].fill && nodes[0].children?.[0].quiet).toBe(true);
    expect(transcript.children?.every((n) => n.type !== 'box' || n.children?.[0].role === 'metadata')).toBe(true);
    const globalControls = flatten(nodes.filter((n) => n !== transcript));
    for (const id of ['retry', 'quota', 'keepalive', 'sync', 'delete-session', 'review', 'history-ref', 'approvals']) {
      expect(globalControls.some((n) => n.id === id)).toBe(false);
    }
    expect(globalControls.filter((n) => n.type === 'select').length).toBe(0);
    chat.resetConnection();
  });

  it('reaches protocol actions from compact model picker and overflow menu', async () => {
    const { chat, clients } = setup();
    await tick();
    await chat.newSession();
    const ws = clients[0];
    chat.sessionConfig = {
      modelId: 'm1',
      modelConfigId: 'model',
      availableModels: [{ value: 'm1', name: 'Model 1' }, { value: 'm2', name: 'Model 2' }],
      effortId: 'low',
      effortConfigId: 'effort',
      availableEfforts: [{ value: 'low', name: 'Low' }, { value: 'high', name: 'High' }],
    };
    ws.rpcOverride = async (method, params) => {
      if (method === 'config/setOption') {
        ws.requests.push({ method, params });
        return { sessionConfig: { ...chat.sessionConfig, [params.configId === 'model' ? 'modelId' : 'effortId']: params.value } };
      }
      return ws.defaultRpc(method, params);
    };
    let opened: { agent: AgentId | null; sessionId: string | null } | undefined;
    chat.openEditor = (args) => {
      opened = args;
    };
    let pick = 'Model 2';
    let menu: { items: Array<{ label: string }> } | undefined;
    chat.hostRequest = async (method, params) => {
      expect(method).toBe('winc/showPick');
      menu = params as { items: Array<{ label: string }> };
      return { index: menu.items.findIndex((i) => i.label === pick) };
    };
    await chat.pickModel();
    expect(ws.requests.at(-1)?.params.value).toBe('m2');
    pick = 'High';
    await chat.pickModel();
    expect(ws.requests.at(-1)?.params.configId).toBe('effort');
    expect(ws.requests.at(-1)?.params.value).toBe('high');
    pick = 'Open in editor tab';
    await chat.pickMore();
    expect(opened).toEqual({ agent: 'pi', sessionId: 'new' });
    for (const label of [
      'Commands and skills',
      'Review selected editor code',
      'Reference another session',
      'Usage, quota and keep-alive',
      'Project approvals',
      'Delete current session…',
    ]) {
      expect(menu?.items.some((i) => i.label === label)).toBe(true);
    }
    chat.busy = true;
    pick = 'No choice';
    await chat.pickMore();
    expect(menu?.items.some((i) => i.label === 'Delete current session…')).toBe(false);
    chat.resetConnection();
  });

  it('captures, edits, reveals, removes and sends review center comments alone', async () => {
    const { chat, clients, pages } = setup();
    await tick();
    const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
    chat.hostRequest = async (method, params) => {
      calls.push({ method, params });
      return null;
    };
    const event = {
      page: 'chat',
      tab: 12,
      document: 7,
      revision: 3,
      sideRevision: 0,
      side: 'editor',
      line: 2,
      path: '/project/src/main.rs',
      codeSnippet: '    greet();',
    };
    chat.handle('winc/reviewLine', event);
    expect(chat.reviewDraft).toBeNull();
    chat.handle('winc/click', { page: 'chat', tab: 12, id: 'review-center' });
    chat.handle('winc/reviewLine', event);
    expect(chat.reviewDraft?.startLine).toBe(2);
    expect(chat.reviewDraft?.codeSnippet).toBe('    greet();');
    const draftId = chat.reviewDraft!.id;
    chat.handle('winc/input', { page: 'chat', tab: 12, id: 'review-draft:' + draftId, value: 'Keep this function pure.' });
    chat.handle('winc/reviewLine', { ...event, line: 3 });
    expect(chat.reviewDraft?.id).toBe(draftId);
    chat.handle('winc/click', { page: 'chat', tab: 12, id: 'review-save' });
    expect(chat.reviewComments.length).toBe(1);
    expect(chat.reviewComments[0].comment).toBe('Keep this function pure.');
    expect(pages.filter((x) => x.method === 'winc/render').at(-1)?.params.reviewMarks).toEqual([
      chat.reviewComments[0].anchor,
    ]);
    chat.handle('winc/click', { page: 'chat', tab: 12, id: 'review-edit:' + draftId });
    chat.handle('winc/input', { page: 'chat', tab: 12, id: 'review-draft:' + draftId, value: 'Keep the public API unchanged.' });
    chat.handle('winc/click', { page: 'chat', tab: 12, id: 'review-save' });
    chat.handle('winc/click', { page: 'chat', tab: 12, id: 'review-jump:' + draftId });
    expect(calls.at(-1)).toEqual({
      method: 'winc/revealReviewLine',
      params: { document: 7, revision: 3, sideRevision: 0, side: 'editor', line: 2 },
    });
    chat.handle('winc/reviewLine', { ...event, line: 4, codeSnippet: '    return true;' });
    chat.handle('winc/input', {
      page: 'chat',
      tab: 12,
      id: 'review-draft:' + chat.reviewDraft!.id,
      value: 'Remove this note before sending.',
    });
    chat.saveReview();
    chat.handle('winc/click', { page: 'chat', tab: 12, id: 'review-remove:' + chat.reviewComments[1].id });
    expect(chat.reviewComments.length).toBe(1);
    const ws = clients[0];
    ws.rpcOverride = async (method, params) =>
      method === 'prompt/send' ? { ok: false } : ws.defaultRpc(method, params);
    await chat.send();
    expect(chat.reviewComments.length).toBe(1);
    ws.rpcOverride = undefined;
    await chat.send();
    const send = ws.requests.at(-1)!.params;
    expect(String(send.prompt)).toContain(`${resolve('/project', 'src/main.rs')}:2`);
    expect(String(send.prompt)).toMatch(/Keep the public API unchanged/);
    expect(String(send.prompt)).toMatch(/greet\(\)/);
    expect(String(send.prompt)).toMatch(/Please address these review comments/);
    expect(chat.reviewComments.length).toBe(0);
    expect(chat.reviewOpen).toBe(false);
    chat.resetConnection();
  });

  it('keeps independent snapshots and correct project path on both sides of an Agent diff', async () => {
    const { chat, pages } = setup();
    await tick();
    chat.hostRequest = async (method) => (method === 'winc/showDiff' ? { tab: 99 } : {});
    await chat.showDiff({
      title: 'Edit',
      diff: { path: 'src/main.rs', oldText: 'old()', newText: 'new()' },
    });
    chat.openReview();
    const base = { page: 'chat', tab: 12, document: 99, revision: 1, sideRevision: 0, line: 1, path: null };
    for (const [side, codeSnippet] of [
      ['before', 'old()'],
      ['after', 'new()'],
    ] as const) {
      chat.handle('winc/reviewLine', { ...base, side, codeSnippet });
      chat.reviewDraft!.comment = side === 'before' ? 'Retain the old behavior.' : 'Add a regression test.';
      chat.saveReview();
    }
    expect(chat.reviewComments.length).toBe(2);
    expect(chat.reviewComments[0].path).toBe(resolve('/project', 'src/main.rs'));
    expect(chat.reviewComments[0].id).not.toBe(chat.reviewComments[1].id);
    const p = String(chat.preparePrompt('Review this', []).prompt);
    expect(p).toMatch(/before \/ original line/);
    expect(p).toMatch(/after \/ modified line/);
    expect(p).toMatch(/old\(\)/);
    expect(p).toMatch(/new\(\)/);
    chat.handle('winc/reviewLine', { ...base, path: '/other/private.rs', side: 'editor', codeSnippet: 'secret' });
    expect(chat.reviewDraft).toBeNull();
    chat.handle('winc/workspaceChanged', { path: '/other', remote: null });
    expect(chat.reviewComments.length).toBe(0);
    expect(chat.reviewDiffs.size).toBe(0);
    expect(pages.filter((x) => x.method === 'winc/render').at(-1)?.params.reviewLines).toBe(false);
    await tick();
    chat.resetConnection();
  });

  it('prevents queuing an unsaved review draft and queues saved notes without extra text', async () => {
    const { chat } = setup();
    await tick();
    await chat.newSession();
    chat.busy = true;
    chat.openReview();
    chat.lineReview({
      document: 5,
      revision: 1,
      sideRevision: 0,
      side: 'editor',
      line: 1,
      path: '/project/a.ts',
      codeSnippet: 'const x = 1;',
    });
    chat.reviewDraft!.comment = 'Check the boundary.';
    await chat.send();
    expect(chat.queue.length).toBe(0);
    expect(chat.reviewDraft).toBeTruthy();
    chat.saveReview();
    await chat.send();
    expect(chat.queue.length).toBe(1);
    expect(chat.queue[0].payload.displayPrompt).toMatch(/Check the boundary/);
    expect(chat.reviewComments.length).toBe(0);
    expect(chat.reviewOpen).toBe(false);
    chat.resetConnection();
  });
});
