import * as path from 'node:path';
import { vi } from 'vitest';
import { WebSocket } from '@effect/platform-node/NodeWS';
import type { AgentId } from '@vscode-chat/shared/protocol';
import {
  TypedEventBus,
  type AgentBackend,
  type AgentEvent,
} from '../../src/agentBackend.js';
import type { AgentBackendCreator } from '../../src/workspaceRuntime.js';

export interface FakeBackendHandle extends AgentBackend {
  cwd: string;
  agentId: AgentId;
  eventBus: TypedEventBus<AgentEvent>;
  liveSessions: Set<string>;
  createSession: ReturnType<typeof vi.fn>;
  loadSession: ReturnType<typeof vi.fn>;
  deleteSession: ReturnType<typeof vi.fn>;
  listSessions: ReturnType<typeof vi.fn>;
  sendPrompt: ReturnType<typeof vi.fn>;
  cancelTurn: ReturnType<typeof vi.fn>;
  setConfigOption: ReturnType<typeof vi.fn>;
  setDefaultConfig: ReturnType<typeof vi.fn>;
  getSessionConfig: ReturnType<typeof vi.fn>;
  getSessionUsage: ReturnType<typeof vi.fn>;
  getAvailableCommands: ReturnType<typeof vi.fn>;
  hasLiveSession: ReturnType<typeof vi.fn>;
  dispose: ReturnType<typeof vi.fn>;
}

export function createFakeBackend(
  agentId: AgentId,
  cwd: string,
  sessionPrefix = agentId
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
    createSession: vi.fn(async () => {
      const id = `${sessionPrefix}-sess-${liveSessions.size + 1}`;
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

  return {
    backends,
    byAgent,
    createBackend,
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
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const check = async () => {
      try {
        if (await predicate()) {
          resolve();
          return;
        }
      } catch (err) {
        reject(err);
        return;
      }
      if (Date.now() >= deadline) {
        reject(new Error(`waitUntil timed out after ${timeoutMs}ms`));
        return;
      }
      setTimeout(check, intervalMs);
    };
    void check();
  });
}
