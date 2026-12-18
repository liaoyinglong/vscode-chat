import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseArgs } from '../src/cli.js';
import { loadDaemonConfig } from '../src/config.js';
import { formatHistoryRefsContext } from '../src/historyContext.js';
import { createDaemonHttpApp, type ReadSessionResult } from '../src/httpApp.js';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function createSessionReadTestApp(opts: {
  remoteAddress: string;
  readSession: (
    sessionId: string,
    options: { full: boolean; raw: boolean }
  ) => Promise<ReadSessionResult | null>;
}) {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'duneagent-session-read-'));
  tempDirs.push(homeDir);
  const config = loadDaemonConfig(homeDir);

  const app = createDaemonHttpApp({
    isLoopbackAddress: (addr) => addr === '127.0.0.1' || addr === '::1',
    isLanEnabled: () => config.lanEnabled,
    isValidToken: () => false,
    getHealth: () => ({
      ok: true,
      pid: 1,
      version: '0.1.0',
      uptimeMs: 100,
      workspaces: [],
      activeClients: 0,
      activeSubscriptions: 0,
    }),
    getDashboardPayload: () => ({ ok: true }),
    focusSession: () => 0,
    setSessionKeepaliveEnabled: () => {},
    setGlobalKeepalivePaused: () => {},
    setAllSessionsKeepaliveEnabled: () => 0,
    getConfig: () => config,
    updateConfig: () => config,
    getLanInfo: () => ({
      lanEnabled: false,
      bindHost: '127.0.0.1',
      port: 53827,
      addresses: [],
      urls: [],
    }),
    listPairingTokens: () => [],
    createPairingToken: () => {
      throw new Error('not implemented');
    },
    revokePairingToken: () => false,
    listKnownWorkspaces: () => [],
    addKnownWorkspace: () => {
      throw new Error('not implemented');
    },
    removeKnownWorkspace: () => false,
    refreshQuotas: async () => ({}),
    readSession: opts.readSession,
    sendSession: async () => {
      throw new Error('not implemented');
    },
    requestShutdown: () => {},
  });

  return (reqPath: string) =>
    app.request(reqPath, {}, {
      incoming: { socket: { remoteAddress: opts.remoteAddress } },
    } as never);
}

describe('cli session read arg parsing', () => {
  it('parses session read with positional id and flags in any order', () => {
    expect(parseArgs(['node', 'cli.js', 'session', 'read', 'sess-123'])).toMatchObject({
      command: 'session:read',
      sessionId: 'sess-123',
      full: false,
      raw: false,
      json: false,
    });

    expect(
      parseArgs([
        'node',
        'cli.js',
        'session',
        'read',
        '--raw',
        'sess-456',
        '--full',
        '--json',
        '--home',
        '/tmp/custom-home',
      ])
    ).toMatchObject({
      command: 'session:read',
      sessionId: 'sess-456',
      full: true,
      raw: true,
      json: true,
      homeDir: '/tmp/custom-home',
    });
  });
});

describe('GET /api/sessions/:id', () => {
  it('allows loopback requests and forwards full/raw flags', async () => {
    const calls: Array<{ sessionId: string; full: boolean; raw: boolean }> = [];
    const req = createSessionReadTestApp({
      remoteAddress: '127.0.0.1',
      readSession: async (sessionId, options) => {
        calls.push({ sessionId, ...options });
        if (sessionId === 'missing') return null;
        return {
          sessionId,
          agentId: 'pi',
          workspaceKey: '/repo/a',
          cwd: '/repo/a',
          title: 'Cross-project chat',
          createdAt: 1000,
          updatedAt: 2000,
          ...(options.raw
            ? { turns: [{ role: 'user', text: 'hello' }] }
            : { formattedText: '<referenced_sessions>...</referenced_sessions>' }),
        };
      },
    });

    const missingRes = await req('/api/sessions/missing');
    expect(missingRes.status).toBe(404);

    const fullRes = await req('/api/sessions/sess-1?full=1');
    expect(fullRes.status).toBe(200);
    expect(await fullRes.json()).toMatchObject({
      sessionId: 'sess-1',
      formattedText: '<referenced_sessions>...</referenced_sessions>',
    });

    const rawRes = await req('/api/sessions/sess-2?raw=true');
    expect(rawRes.status).toBe(200);
    expect(await rawRes.json()).toMatchObject({
      sessionId: 'sess-2',
      turns: [{ role: 'user', text: 'hello' }],
    });

    expect(calls).toEqual([
      { sessionId: 'missing', full: false, raw: false },
      { sessionId: 'sess-1', full: true, raw: false },
      { sessionId: 'sess-2', full: false, raw: true },
    ]);
  });

  it('rejects non-loopback unauthorized requests', async () => {
    const req = createSessionReadTestApp({
      remoteAddress: '192.168.1.50',
      readSession: async () => null,
    });
    const res = await req('/api/sessions/sess-1');
    expect(res.status).toBe(401);
  });

  it('formats full history without truncation when given unlimited budget', () => {
    const longTurns = Array.from({ length: 40 }, (_, i) => ({
      role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
      text: `turn-${i}-` + 'x'.repeat(1000),
    }));
    const fullText = formatHistoryRefsContext(
      [{ title: 'Long Session', agentId: 'agy', turns: longTurns }],
      Number.MAX_SAFE_INTEGER
    );
    expect(fullText).toContain('turn-0-');
    expect(fullText).toContain('turn-39-');
    expect(fullText).not.toContain('earlier history truncated');
  });
});
