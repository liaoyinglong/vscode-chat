import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocketServer } from 'ws';

const ensureDaemonRunning = vi.fn();
const getRunningDaemon = vi.fn();
const requestDaemonShutdown = vi.fn();

vi.mock('@vscode-chat/daemon/client', () => ({
  ensureDaemonRunning,
  getRunningDaemon,
  requestDaemonShutdown,
}));

const { DaemonClient } = await import('../src/extension/daemonClient');

let wss: WebSocketServer | null = null;

async function startMockWsServer(
  onMessage?: (raw: string, ws: import('ws').WebSocket) => void
): Promise<{ host: string; port: number; token: string }> {
  wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise<void>((resolve) => wss!.once('listening', () => resolve()));
  const addr = wss.address() as { port: number };
  wss.on('connection', (ws) => {
    ws.on('message', (data) => {
      onMessage?.(data.toString(), ws);
    });
  });
  return { host: '127.0.0.1', port: addr.port, token: 'tok-test' };
}

afterEach(async () => {
  vi.clearAllMocks();
  if (wss) {
    await new Promise<void>((resolve) => wss!.close(() => resolve()));
    wss = null;
  }
});

describe('DaemonClient', () => {
  it('connects, sends RPC requests, handles errors, and forwards broadcast events', async () => {
    const received: string[] = [];
    const serverInfo = await startMockWsServer((raw, ws) => {
      received.push(raw);
      const msg = JSON.parse(raw) as { type: string; id?: string; method?: string };
      if (msg.type === 'req' && msg.method === 'git/branch') {
        ws.send(JSON.stringify({ type: 'res', id: msg.id, ok: true, data: { branch: 'main' } }));
        ws.send(
          JSON.stringify({
            type: 'event',
            workspaceKey: '/repo',
            agentId: 'agy',
            event: { type: 'acp/error', payload: { message: 'heads-up' } },
          })
        );
      } else if (msg.type === 'req' && msg.method === 'sessions/sync') {
        ws.send(JSON.stringify({ type: 'res', id: msg.id, ok: false, error: 'sync failed' }));
      }
    });

    ensureDaemonRunning.mockResolvedValue({ ...serverInfo, pid: 123, startedAt: 1, version: '0.1' });

    const events: unknown[] = [];
    const connStates: boolean[] = [];
    const client = new DaemonClient({
      onEvent: (evt) => events.push(evt),
      onConnectionChange: (connected) => connStates.push(connected),
    });

    try {
      await client.connect();
      expect(client.isConnected).toBe(true);
      expect(connStates).toEqual([true]);

      client.subscribePanel({
        clientPanelId: 'panel-1',
        cwd: '/repo',
        agentId: 'agy',
        sessionId: 's-1',
      });
      const res = await client.request('git/branch', { cwd: '/repo' });
      expect(res).toEqual({ branch: 'main' });

      await expect(
        client.request('sessions/sync', { cwd: '/repo', agentId: 'agy' })
      ).rejects.toThrow('sync failed');

      expect(events).toEqual([
        {
          workspaceKey: '/repo',
          agentId: 'agy',
          event: { type: 'acp/error', payload: { message: 'heads-up' } },
        },
      ]);
      expect(received.some((raw) => raw.includes('"type":"subscribe"'))).toBe(true);
    } finally {
      client.dispose();
    }
  });

  it('rejects RPC requests on timeout and after dispose', async () => {
    const serverInfo = await startMockWsServer();
    ensureDaemonRunning.mockResolvedValue({ ...serverInfo, pid: 123, startedAt: 1, version: '0.1' });

    const client = new DaemonClient({ onEvent: () => {} });
    await expect(
      client.request('git/branch', { cwd: '/repo' }, 30)
    ).rejects.toThrow('Daemon RPC timeout: git/branch');

    client.dispose();
    await expect(client.connect()).rejects.toThrow('DaemonClient is disposed');
  });
});
