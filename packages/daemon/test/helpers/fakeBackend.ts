import * as path from 'node:path';
import { vi, type Mock } from 'vitest';
import { WebSocket } from '@effect/platform-node/NodeWS';
import type { AgentId } from '@vscode-chat/shared/protocol';
import { Effect, Schedule } from 'effect';
import {
  acquireScopedAgentBackend,
  makeAgentBackendFactoryLayer,
  TypedEventBus,
  type AgentBackend,
  type AgentEvent,
} from '../../src/agentBackend.js';
import type { AgentBackendCreator } from '../../src/workspaceRuntime.js';
import type { WsGatewayServiceApi, WsGatewayStats } from '../../src/wsGateway.js';

export interface FakeBackendHandle extends AgentBackend {
  cwd: string;
  agentId: AgentId;
  eventBus: TypedEventBus<AgentEvent>;
  liveSessions: Set<string>;
  createSession: Mock<AgentBackend['createSession']>;
  loadSession: Mock<AgentBackend['loadSession']>;
  deleteSession: Mock<NonNullable<AgentBackend['deleteSession']>>;
  listSessions: Mock<AgentBackend['listSessions']>;
  sendPrompt: Mock<AgentBackend['sendPrompt']>;
  cancelTurn: Mock<AgentBackend['cancelTurn']>;
  setConfigOption: Mock<AgentBackend['setConfigOption']>;
  setDefaultConfig: Mock<AgentBackend['setDefaultConfig']>;
  getSessionConfig: Mock<AgentBackend['getSessionConfig']>;
  getSessionUsage: Mock<AgentBackend['getSessionUsage']>;
  getAvailableCommands: Mock<AgentBackend['getAvailableCommands']>;
  hasLiveSession: Mock<AgentBackend['hasLiveSession']>;
  dispose: Mock<AgentBackend['dispose']>;
}

export function createFakeBackend(
  agentId: AgentId,
  cwd: string,
  sessionPrefix: string = agentId
): FakeBackendHandle {
  const eventBus = new TypedEventBus<AgentEvent>();
  const liveSessions = new Set<string>();
  return {
    cwd,
    agentId,
    connectionState: 'ready',
    connectionError: undefined,
    sessionConfig: null,
    eventBus,
    liveSessions,
    onEvent: (listener: (event: AgentEvent) => void) => eventBus.subscribe(listener),
    createSession: vi.fn<AgentBackend['createSession']>(async () => {
      const id = `${sessionPrefix}-sess-${liveSessions.size + 1}`;
      liveSessions.add(id);
      return id;
    }),
    loadSession: vi.fn<AgentBackend['loadSession']>(async (id: string) => {
      liveSessions.add(id);
      return [];
    }),
    deleteSession: vi.fn<NonNullable<AgentBackend['deleteSession']>>(async (id: string) => {
      liveSessions.delete(id);
    }),
    listSessions: vi.fn<AgentBackend['listSessions']>(async () => []),
    sendPrompt: vi.fn<AgentBackend['sendPrompt']>(async () => {}),
    cancelTurn: vi.fn<AgentBackend['cancelTurn']>(async () => {}),
    setConfigOption: vi.fn<AgentBackend['setConfigOption']>(async () => {}),
    setDefaultConfig: vi.fn<AgentBackend['setDefaultConfig']>(() => {}),
    getSessionConfig: vi.fn<AgentBackend['getSessionConfig']>(() => null),
    getSessionUsage: vi.fn<AgentBackend['getSessionUsage']>(() => null),
    getAvailableCommands: vi.fn<AgentBackend['getAvailableCommands']>(() => []),
    hasLiveSession: vi.fn<AgentBackend['hasLiveSession']>((id: string) => liveSessions.has(id)),
    dispose: vi.fn<AgentBackend['dispose']>(() => {}),
  };
}

export function createFakeBackendRegistry(sessionPrefix?: string) {
  const backends: FakeBackendHandle[] = [];
  const byAgent = new Map<AgentId, FakeBackendHandle>();

  const createBackend: AgentBackendCreator = (agentId, opts) => {
    const inst = createFakeBackend(agentId, opts.cwd, sessionPrefix ?? agentId);
    backends.push(inst);
    byAgent.set(agentId, inst);
    return inst;
  };

  const layer = makeAgentBackendFactoryLayer((agentId, opts) =>
    acquireScopedAgentBackend(() =>
      createBackend(agentId, {
        cwd: opts.cwd,
        command: opts.command,
        onLog: () => {},
      })
    )
  );

  return {
    backends,
    byAgent,
    createBackend,
    layer,
    find: (agentId: AgentId, cwd: string) =>
      backends.find(
        (b) => b.agentId === agentId && path.resolve(b.cwd) === path.resolve(cwd)
      ),
    clear: () => {
      backends.length = 0;
      byAgent.clear();
    },
  };
}

export async function openWs(url: string): Promise<WebSocket> {
  const ws = new WebSocket(url);
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });
  return ws;
}

export function sendWsRpc<T = unknown>(
  ws: WebSocket,
  id: string,
  method: string,
  params: unknown
): Promise<{ ok: boolean; data?: T; error?: string }> {
  return new Promise((resolve, reject) => {
    const onError = (err: Error) => {
      ws.off('message', onMessage);
      reject(err);
    };
    const onMessage = (raw: WebSocket.RawData) => {
      const msg = JSON.parse(String(raw)) as {
        type: string;
        id?: string;
        ok?: boolean;
        data?: T;
        error?: string;
      };
      if (msg.type === 'res' && msg.id === id) {
        ws.off('message', onMessage);
        ws.off('error', onError);
        resolve({ ok: Boolean(msg.ok), data: msg.data, error: msg.error });
      }
    };
    ws.on('message', onMessage);
    ws.once('error', onError);
    ws.send(JSON.stringify({ type: 'req', id, method, params }));
  });
}

export function waitUntil(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 2000,
  intervalMs = 5
): Promise<void> {
  return vi.waitFor(
    async () => {
      if (!(await predicate())) {
        throw new Error('Condition not yet met');
      }
    },
    { timeout: timeoutMs, interval: intervalMs }
  );
}

export function waitForGatewayStats(
  wsGateway: WsGatewayServiceApi,
  predicate: (stats: WsGatewayStats) => boolean,
  timeoutMs = 2000
): Effect.Effect<WsGatewayStats, Error> {
  return wsGateway.getStats.pipe(
    Effect.repeat({
      until: predicate,
      schedule: Schedule.spaced('5 millis'),
    }),
    Effect.timeout(timeoutMs),
    Effect.mapError(() => new Error(`Timed out waiting for WsGateway stats after ${timeoutMs}ms`))
  );
}
