import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from '@effect/platform-node/NodeWS';
import { Deferred, Effect, Fiber } from 'effect';
import type { AgentEvent } from '../src/agentBackend.js';
import { makeDaemonMainLayer, runDaemonWithSignal } from '../src/mainRuntime.js';
import type { StartedDaemonInfo } from '../src/server.js';
import { WsGatewayService } from '../src/wsGateway.js';

const mocks = vi.hoisted(() => ({
  backends: new Map<
    string,
    {
      eventBus: {
        subscribe: (listener: (event: AgentEvent) => void) => () => void;
        emit: (event: AgentEvent) => void;
      };
      liveSessions: Set<string>;
      sendPrompt: ReturnType<typeof vi.fn>;
      cancelTurn: ReturnType<typeof vi.fn>;
    }
  >(),
}));

function createFakeBackend(key: string) {
  const listeners = new Set<(event: AgentEvent) => void>();
  const eventBus = {
    subscribe: (listener: (event: AgentEvent) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    emit: (event: AgentEvent) => {
      for (const l of listeners) l(event);
    },
  };
  const liveSessions = new Set<string>();
  const inst = {
    eventBus,
    liveSessions,
    onEvent: (listener: (event: AgentEvent) => void) => eventBus.subscribe(listener),
    createSession: vi.fn(async () => {
      const id = `int-sess-${liveSessions.size + 1}`;
      liveSessions.add(id);
      return id;
    }),
    loadSession: vi.fn(async (id: string) => {
      liveSessions.add(id);
      return [];
    }),
    deleteSession: vi.fn(async (id: string) => {
      liveSessions.delete(id);
    }),
    listSessions: vi.fn(async () => []),
    sendPrompt: vi.fn(async () => {}),
    cancelTurn: vi.fn(async () => {}),
    setConfigOption: vi.fn(async () => null),
    setDefaultConfig: vi.fn(),
    getSessionConfig: vi.fn(() => null),
    getSessionUsage: vi.fn(() => null),
    getAvailableCommands: vi.fn(() => []),
    hasLiveSession: vi.fn((id: string) => liveSessions.has(id)),
    dispose: vi.fn(),
  };
  mocks.backends.set(key, inst);
  return inst;
}

vi.mock('../src/acpClient.js', () => ({
  AgyAcpClient: class {
    constructor() {
      return createFakeBackend('agy');
    }
  },
}));

vi.mock('../src/piBackend.js', () => ({
  PiBackend: class {
    constructor() {
      return createFakeBackend('pi');
    }
  },
}));

const PNG_1X1_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dune-int-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  mocks.backends.clear();
  while (tempDirs.length > 0) {
    try {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    } catch {
      // ignore transient Windows handle release delays
    }
  }
});

async function openWs(url: string): Promise<WebSocket> {
  const ws = new WebSocket(url);
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });
  return ws;
}

function sendRpc(
  ws: WebSocket,
  id: string,
  method: string,
  params: unknown
): Promise<{ ok: boolean; data?: unknown; error?: string }> {
  return new Promise((resolve, reject) => {
    const onMessage = (raw: WebSocket.RawData) => {
      const msg = JSON.parse(String(raw)) as {
        type: string;
        id?: string;
        ok?: boolean;
        data?: unknown;
        error?: string;
      };
      if (msg.type === 'res' && msg.id === id) {
        ws.off('message', onMessage);
        resolve({ ok: Boolean(msg.ok), data: msg.data, error: msg.error });
      }
    };
    ws.on('message', onMessage);
    ws.once('error', reject);
    ws.send(JSON.stringify({ type: 'req', id, method, params }));
  });
}

function waitForEvent(
  ws: WebSocket,
  predicate: (env: { type: string; event?: { type?: string; payload?: Record<string, unknown> } }) => boolean,
  timeoutMs = 2000
): Promise<{ type: string; event?: { type?: string; payload?: Record<string, unknown> } }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', onMessage);
      reject(new Error(`Timed out waiting for WS event after ${timeoutMs}ms`));
    }, timeoutMs);
    const onMessage = (raw: WebSocket.RawData) => {
      const msg = JSON.parse(String(raw)) as {
        type: string;
        event?: { type?: string; payload?: Record<string, unknown> };
      };
      if (predicate(msg)) {
        clearTimeout(timer);
        ws.off('message', onMessage);
        resolve(msg);
      }
    };
    ws.on('message', onMessage);
  });
}

describe('Daemon full-stack integration (MainLive + :memory: SQLite + FakeBackend)', () => {
  it('completes init -> create -> prompt(image) -> stream -> reload -> cancel over WebSocket', async () => {
    const homeDir = makeTempDir();
    const cwd = makeTempDir();
    const layer = makeDaemonMainLayer({ homeDir, dbPath: ':memory:', useFileLogger: false });

    const program = Effect.scoped(
      Effect.gen(function* () {
        const started = yield* Deferred.make<StartedDaemonInfo>();
        const shutdown = yield* Deferred.make<string>();

        const fiber = yield* runDaemonWithSignal(
          {
            host: '127.0.0.1',
            port: 0,
            homeDir,
            token: 'tok-int-1',
            writeStateFile: false,
            onStarted: (info) => {
              Effect.runFork(Deferred.succeed(started, info));
            },
          },
          shutdown
        ).pipe(Effect.forkScoped);

        const info = yield* Deferred.await(started);
        const ws = yield* Effect.promise(() => openWs(`ws://${info.host}:${info.port}/ws`));

        try {
          const initRes = yield* Effect.promise(() =>
            sendRpc(ws, 'init', 'workspace/init', { cwd, agentId: 'agy' })
          );
          expect(initRes.ok).toBe(true);

          const createRes = yield* Effect.promise(() =>
            sendRpc(ws, 'create', 'sessions/create', { cwd, agentId: 'agy' })
          );
          expect(createRes.ok).toBe(true);
          const sessionId = (createRes.data as { session: { id: string } }).session.id;

          ws.send(
            JSON.stringify({
              type: 'subscribe',
              clientPanelId: 'p1',
              cwd,
              agentId: 'agy',
              sessionId,
              unreadCount: 0,
            })
          );
          yield* Effect.sleep('30 millis');

          const chunkPromise = waitForEvent(
            ws,
            (msg) => msg.type === 'event' && msg.event?.type === 'acp/agentMessageChunk'
          );

          const promptRes = yield* Effect.promise(() =>
            sendRpc(ws, 'prompt', 'prompt/send', {
              cwd,
              agentId: 'agy',
              sessionId,
              displayPrompt: 'check [#image1]',
              prompt: [
                { type: 'text', text: 'check [#image1]' },
                { type: 'image', mimeType: 'image/png', data: PNG_1X1_BASE64 },
              ],
            })
          );
          expect(promptRes.ok).toBe(true);

          const agy = mocks.backends.get('agy')!;
          yield* Effect.promise(() =>
            vi.waitFor(() => {
              expect(agy.sendPrompt).toHaveBeenCalledTimes(1);
            })
          );

          agy.eventBus.emit({
            type: 'acp/agentMessageChunk',
            payload: { sessionId, text: 'Image looks sharp.' },
          });
          agy.eventBus.emit({
            type: 'acp/turnFinished',
            payload: { sessionId, stopReason: 'end_turn' },
          });

          const chunk = yield* Effect.promise(() => chunkPromise);
          expect(chunk.event?.payload?.text).toBe('Image looks sharp.');

          const loadRes = yield* Effect.promise(() =>
            sendRpc(ws, 'load', 'sessions/load', { cwd, agentId: 'agy', sessionId })
          );
          expect(loadRes.ok).toBe(true);
          const session = (
            loadRes.data as {
              session: {
                turns: Array<{
                  role: string;
                  text: string;
                  images?: Array<{ token: string; dataUrl: string }>;
                }>;
              };
            }
          ).session;
          expect(session.turns[0]?.text).toBe('check [#image1]');
          expect(session.turns[0]?.images?.[0]?.token).toBe('[#image1]');
          expect(session.turns[0]?.images?.[0]?.dataUrl).toContain('data:image/png;base64,');
          expect(session.turns.some((t) => t.role === 'assistant' && t.text.includes('Image looks sharp.'))).toBe(
            true
          );

          const cancelRes = yield* Effect.promise(() =>
            sendRpc(ws, 'cancel', 'prompt/cancel', { cwd, agentId: 'agy', sessionId })
          );
          expect(cancelRes.ok).toBe(true);
          expect(agy.cancelTurn).toHaveBeenCalledTimes(1);
        } finally {
          ws.close();
          yield* Deferred.succeed(shutdown, 'int-roundtrip-done');
          yield* Fiber.join(fiber);
        }
      })
    ).pipe(Effect.provide(layer));

    await Effect.runPromise(program);
  });

  it('isolates multi-client subscriptions on disconnect and routes HTTP session send', async () => {
    const homeDir = makeTempDir();
    const cwd = makeTempDir();
    const layer = makeDaemonMainLayer({ homeDir, dbPath: ':memory:', useFileLogger: false });

    const program = Effect.scoped(
      Effect.gen(function* () {
        const wsGateway = yield* WsGatewayService;
        const started = yield* Deferred.make<StartedDaemonInfo>();
        const shutdown = yield* Deferred.make<string>();

        const fiber = yield* runDaemonWithSignal(
          {
            host: '127.0.0.1',
            port: 0,
            homeDir,
            token: 'tok-int-2',
            writeStateFile: false,
            onStarted: (info) => {
              Effect.runFork(Deferred.succeed(started, info));
            },
          },
          shutdown
        ).pipe(Effect.forkScoped);

        const info = yield* Deferred.await(started);
        const ws1 = yield* Effect.promise(() => openWs(`ws://${info.host}:${info.port}/ws`));
        const ws2 = yield* Effect.promise(() => openWs(`ws://${info.host}:${info.port}/ws`));

        try {
          yield* Effect.promise(() => sendRpc(ws1, 'init', 'workspace/init', { cwd, agentId: 'agy' }));
          const createRes = yield* Effect.promise(() =>
            sendRpc(ws1, 'create', 'sessions/create', { cwd, agentId: 'agy' })
          );
          const sessionId = (createRes.data as { session: { id: string } }).session.id;

          for (const [sock, panelId] of [
            [ws1, 'panel-a'],
            [ws2, 'panel-b'],
          ] as const) {
            sock.send(
              JSON.stringify({
                type: 'subscribe',
                clientPanelId: panelId,
                cwd,
                agentId: 'agy',
                sessionId,
                unreadCount: 0,
              })
            );
          }
          yield* Effect.sleep('40 millis');
          expect(yield* wsGateway.getStats).toEqual({ activeClients: 2, activeSubscriptions: 2 });

          // Close ws1; ws2 must remain subscribed and keep receiving live events
          const ws1Closed = new Promise<void>((resolve) => ws1.once('close', () => resolve()));
          ws1.close();
          yield* Effect.promise(() => ws1Closed);
          yield* Effect.sleep('40 millis');
          expect(yield* wsGateway.getStats).toEqual({ activeClients: 1, activeSubscriptions: 1 });

          const ws2Chunk = waitForEvent(
            ws2,
            (msg) => msg.type === 'event' && msg.event?.type === 'acp/agentMessageChunk'
          );
          const agy = mocks.backends.get('agy')!;
          agy.eventBus.emit({
            type: 'acp/agentMessageChunk',
            payload: { sessionId, text: 'still streaming to ws2' },
          });
          expect((yield* Effect.promise(() => ws2Chunk)).event?.payload?.text).toBe(
            'still streaming to ws2'
          );

          // While turn is still streaming, HTTP session send rejects with 409 Conflict
          const sendBusy = yield* Effect.promise(() =>
            fetch(`http://${info.host}:${info.port}/api/sessions/${sessionId}/send`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ message: 'too early' }),
            })
          );
          expect(sendBusy.status).toBe(409);

          // Finish turn so session accepts cross-session HTTP send
          agy.eventBus.emit({
            type: 'acp/turnFinished',
            payload: { sessionId, stopReason: 'end_turn' },
          });
          yield* Effect.sleep('20 millis');

          // Cross-session HTTP send: valid, 404 unknown session, and maxHops guard
          const sendOk = yield* Effect.promise(() =>
            fetch(`http://${info.host}:${info.port}/api/sessions/${sessionId}/send`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                message: 'ping from sibling session',
                fromSessionId: 'sibling-1',
                fromTitle: 'Sibling',
                hop: 1,
                maxHops: 3,
              }),
            })
          );
          expect(sendOk.status).toBe(200);
          expect(agy.sendPrompt).toHaveBeenCalledTimes(1);

          const send404 = yield* Effect.promise(() =>
            fetch(`http://${info.host}:${info.port}/api/sessions/no-such-session/send`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ message: 'hello' }),
            })
          );
          expect(send404.status).toBe(404);

          const sendHopErr = yield* Effect.promise(() =>
            fetch(`http://${info.host}:${info.port}/api/sessions/${sessionId}/send`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ message: 'loop', hop: 4, maxHops: 3 }),
            })
          );
          expect(sendHopErr.status).toBe(429);
        } finally {
          if (ws1.readyState === WebSocket.OPEN) ws1.close();
          ws2.close();
          yield* Deferred.succeed(shutdown, 'int-multi-done');
          yield* Fiber.join(fiber);
        }
      })
    ).pipe(Effect.provide(layer));

    await Effect.runPromise(program);
  });
});
