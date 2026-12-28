// Local loopback WebSocket RPC client for the duneagent daemon.
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import type {
  DaemonBroadcastEvent,
  DaemonClientMessage,
  DaemonRpcMethod,
  DaemonRpcRequestMap,
  DaemonRpcResponseMap,
  DaemonServerMessage,
  DaemonStateFile,
} from '@vscode-chat/shared/daemonProtocol';
import type { AgentId } from '@vscode-chat/shared/protocol';

const TIMEOUT = 30_000;

export interface DaemonEventEnvelope {
  workspaceKey: string;
  agentId: AgentId;
  event: DaemonBroadcastEvent;
}

export interface WebSocketLike {
  readonly readyState: number;
  addEventListener(type: string, listener: (event: unknown) => void, options?: { once?: boolean }): void;
  send(data: string): void;
  close(): void;
}

export type WebSocketConstructor = new (url: URL | string) => WebSocketLike;

export interface DaemonClientOptions {
  url?: () => Promise<URL>;
  Socket?: WebSocketConstructor;
  onEvent?: (msg: DaemonEventEnvelope) => void;
  onClose?: () => void;
}

interface PendingRpc {
  resolve: (data: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export async function daemonUrl(): Promise<URL> {
  const dir = process.env.DUNEAGENT_HOME?.trim() || join(homedir(), '.config', 'duneagent');
  let state: Partial<DaemonStateFile>;
  try {
    state = JSON.parse(await readFile(join(resolve(dir), 'daemon.json'), 'utf8')) as Partial<DaemonStateFile>;
  } catch {
    throw new Error('Dune daemon is not running. Run duneagent daemon start, then Retry.');
  }
  // Never forward the local daemon token to an arbitrary remote host.
  const hostMap: Record<string, string> = {
    '0.0.0.0': '127.0.0.1',
    localhost: '127.0.0.1',
    '::': '::1',
  };
  const rawHost = typeof state.host === 'string' ? state.host : '';
  const host = hostMap[rawHost] ?? rawHost;
  if (
    !['127.0.0.1', 'localhost', '::1'].includes(host) ||
    !Number.isInteger(state.port) ||
    (state.port ?? 0) < 1 ||
    (state.port ?? 0) > 65535 ||
    typeof state.token !== 'string' ||
    !state.token
  ) {
    throw new Error('Invalid local duneagent state. Restart the daemon.');
  }
  return new URL(
    `ws://${host === '::1' ? '[::1]' : host}:${state.port}/ws?token=${encodeURIComponent(state.token)}`
  );
}

export function ensureLoopbackNoProxy(): void {
  const existing = (process.env.NO_PROXY || process.env.no_proxy || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const host of ['127.0.0.1', 'localhost', '::1']) {
    if (!existing.includes(host)) existing.push(host);
  }
  const value = existing.join(',');
  process.env.NO_PROXY = value;
  process.env.no_proxy = value;
}

function extractErrorDetail(event: unknown): string | undefined {
  if (!event || typeof event !== 'object') return undefined;
  const record = event as {
    message?: unknown;
    error?: { code?: unknown; message?: unknown; cause?: { code?: unknown; message?: unknown } };
  };
  const candidates = [
    record.error?.code,
    record.error?.cause?.code,
    record.error?.message,
    record.error?.cause?.message,
    record.message,
  ];
  return candidates.find((v): v is string => typeof v === 'string' && v.trim().length > 0);
}

function extractCloseReason(event: unknown): { code: string; reason: string } {
  if (!event || typeof event !== 'object') return { code: 'unknown', reason: '' };
  const record = event as { code?: unknown; reason?: unknown };
  const code = record.code !== undefined ? String(record.code) : 'unknown';
  const reason = typeof record.reason === 'string' && record.reason.trim() ? `: ${record.reason}` : '';
  return { code, reason };
}

export class DaemonClient {
  private readonly url: () => Promise<URL>;
  private readonly Socket: WebSocketConstructor;
  private readonly onEvent: (msg: DaemonEventEnvelope) => void;
  private readonly onClose: () => void;
  public ws: WebSocketLike | null = null;
  private readonly pending = new Map<string, PendingRpc>();
  private generation = 0;

  constructor({
    url = daemonUrl,
    Socket = globalThis.WebSocket as unknown as WebSocketConstructor,
    onEvent = () => {},
    onClose = () => {},
  }: DaemonClientOptions = {}) {
    this.url = url;
    this.Socket = Socket;
    this.onEvent = onEvent;
    this.onClose = onClose;
  }

  async connect(): Promise<void> {
    this.close();
    const generation = this.generation;
    const url = await this.url();
    if (generation !== this.generation) throw new Error('Connection superseded.');
    if (typeof this.Socket !== 'function') throw new Error('Node.js 22 or newer is required.');
    ensureLoopbackNoProxy();
    const ws = new this.Socket(url);
    this.ws = ws;
    await new Promise<void>((resolveOpen, reject) => {
      const timer = setTimeout(() => {
        reject(new Error('Dune connection timed out.'));
        ws.close();
      }, TIMEOUT);
      const finish = (err?: Error) => {
        clearTimeout(timer);
        if (err) reject(err);
        else resolveOpen();
      };
      const target = `${url.protocol}//${url.host}${url.pathname}`;
      ws.addEventListener('open', () => finish(), { once: true });
      ws.addEventListener(
        'error',
        (event) => {
          const detail = extractErrorDetail(event);
          finish(
            new Error(
              `Cannot connect to local duneagent (${target}, node ${process.version})${detail ? `: ${detail}` : '.'}`
            )
          );
        },
        { once: true }
      );
      ws.addEventListener(
        'close',
        (event) => {
          const { code, reason } = extractCloseReason(event);
          finish(new Error(`Dune connection closed (${target}, code ${code})${reason}`));
        },
        { once: true }
      );
    });
    if (generation !== this.generation || this.ws !== ws) {
      ws.close();
      throw new Error('Connection superseded.');
    }
    ws.addEventListener('message', (event) => {
      const data = event && typeof event === 'object' ? (event as { data?: unknown }).data : undefined;
      if (this.ws !== ws || typeof data !== 'string') return;
      let message: DaemonServerMessage;
      try {
        message = JSON.parse(data) as DaemonServerMessage;
      } catch {
        return;
      }
      if (message.type === 'res') {
        const pending = this.pending.get(message.id);
        if (!pending) return;
        this.pending.delete(message.id);
        clearTimeout(pending.timer);
        if (message.ok) pending.resolve(message.data);
        else pending.reject(new Error(String(message.error ?? 'Dune RPC failed.')));
      } else if (message.type === 'event') {
        this.onEvent({
          workspaceKey: message.workspaceKey,
          agentId: message.agentId,
          event: message.event,
        });
      }
    });
    ws.addEventListener('close', () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.rejectPending();
      this.onClose();
    });
    // Never log WebSocket errors: their URL may contain an authentication token.
    ws.addEventListener('error', () => {});
  }

  send(message: DaemonClientMessage): void {
    if (!this.ws || this.ws.readyState !== 1) throw new Error('Dune is disconnected.');
    this.ws.send(JSON.stringify(message));
  }

  rpc<M extends DaemonRpcMethod>(
    method: M,
    params: DaemonRpcRequestMap[M]
  ): Promise<DaemonRpcResponseMap[M]> {
    const id = randomUUID();
    return new Promise<DaemonRpcResponseMap[M]>((resolveRpc, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} timed out.`));
      }, TIMEOUT);
      this.pending.set(id, {
        resolve: resolveRpc as (data: unknown) => void,
        reject,
        timer,
      });
      try {
        this.send({ type: 'req', id, method, params });
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  private rejectPending(): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error('Dune connection closed.'));
    }
    this.pending.clear();
  }

  close(): void {
    ++this.generation;
    const ws = this.ws;
    this.ws = null;
    this.rejectPending();
    if (ws && ws.readyState < 2) ws.close();
  }
}
