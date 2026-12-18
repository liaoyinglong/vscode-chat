import type * as http from 'node:http';
import { describe, expect, it } from 'vitest';
import { parseArgs } from '../src/cli.js';
import { createDaemonHttpApp } from '../src/httpApp.js';
import {
  formatAgentMessageEnvelope,
  SendSessionError,
  type SendSessionOptions,
  type SendSessionResult,
} from '../src/sessionMessaging.js';

function createSessionSendTestApp(opts: {
  remoteAddress: string;
  sendSession: (sessionId: string, options: SendSessionOptions) => Promise<SendSessionResult>;
}) {
  const app = createDaemonHttpApp({
    isLoopbackAddress: (addr) => addr === '127.0.0.1' || addr === '::1',
    isLanEnabled: () => false,
    isValidToken: () => false,
    getHealth: () => ({
      ok: true,
      version: '0.1.0',
      pid: 1,
      uptimeSec: 1,
      activeClients: 0,
      activeSubscriptions: 0,
      workspaces: [],
      globalKeepalivePaused: false,
    }),
    getDashboardPayload: () => ({}),
    focusSession: () => 0,
    setSessionKeepaliveEnabled: () => {},
    setGlobalKeepalivePaused: () => {},
    setAllSessionsKeepaliveEnabled: () => 0,
    getConfig: () => ({
      defaultAgent: 'agy',
      defaultModel: '',
      defaultEffort: '',
      keepaliveEnabled: true,
      keepaliveIdleSec: 120,
      keepaliveIntervalSec: 180,
      keepaliveMaxCount: 24,
      keepaliveMaxDurationMin: 90,
      lanEnabled: false,
      pairingTokens: [],
      knownWorkspaces: [],
    }),
    updateConfig: () => {
      throw new Error('not implemented');
    },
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
    readSession: async () => null,
    sendSession: opts.sendSession,
    requestShutdown: () => {},
  });

  return (reqPath: string, body: unknown) =>
    app.request(
      reqPath,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
      {
        incoming: { socket: { remoteAddress: opts.remoteAddress } } as unknown as http.IncomingMessage,
      } as never
    );
}

describe('cli session send arg parsing', () => {
  it('parses session send with positional id, message, and flags', () => {
    expect(
      parseArgs([
        'node',
        'cli.js',
        'session',
        'send',
        'sess-b',
        'hello from a',
        '--from',
        'sess-a',
        '--from-title',
        'Session A',
        '--hop',
        '2',
        '--max-hops',
        '5',
        '--wait',
        '--json',
      ])
    ).toMatchObject({
      command: 'session:send',
      sessionId: 'sess-b',
      message: 'hello from a',
      fromSessionId: 'sess-a',
      fromTitle: 'Session A',
      hop: 2,
      maxHops: 5,
      wait: true,
      json: true,
    });
  });
});

describe('formatAgentMessageEnvelope', () => {
  it('includes sender metadata and reply command below max hops', () => {
    const text = formatAgentMessageEnvelope({
      targetSessionId: 'sess-b',
      message: 'Please review PR #42',
      fromSessionId: 'sess-a',
      fromTitle: 'Auth Refactor',
      hop: 2,
      maxHops: 6,
    });

    expect(text).toContain('From session: sess-a (Auth Refactor) [hop 2/6]');
    expect(text).toContain('Target session: sess-b');
    expect(text).toContain('Please review PR #42');
    expect(text).toContain('duneagent session send sess-a "<your reply>" --from sess-b --hop 3');
  });

  it('omits reply command when max hops is reached', () => {
    const text = formatAgentMessageEnvelope({
      targetSessionId: 'sess-b',
      message: 'Final note',
      fromSessionId: 'sess-a',
      hop: 6,
      maxHops: 6,
    });

    expect(text).toContain('Max hop limit (6) reached');
    expect(text).not.toContain('--hop 7');
  });
});

describe('POST /api/sessions/:id/send', () => {
  it('forwards valid send requests and maps SendSessionError status codes', async () => {
    const calls: Array<{ sessionId: string; options: SendSessionOptions }> = [];
    const post = createSessionSendTestApp({
      remoteAddress: '127.0.0.1',
      sendSession: async (sessionId, options) => {
        calls.push({ sessionId, options });
        if (options.fromSessionId === sessionId) {
          throw new SendSessionError('Cannot send a message to the same session', 400);
        }
        if ((options.hop ?? 1) > (options.maxHops ?? 6)) {
          throw new SendSessionError('Max agent message hops (6) exceeded', 429);
        }
        if (sessionId === 'busy') {
          throw new SendSessionError('Target session currently has a turn in progress', 409);
        }
        return {
          ok: true,
          status: options.wait ? 'completed' : 'sent',
          sessionId,
          agentId: 'agy',
          workspaceKey: '/repo/a',
          cwd: '/repo/a',
          title: 'Target Chat',
          hop: options.hop ?? 1,
          maxHops: options.maxHops ?? 6,
          ...(options.wait ? { reply: 'Done!' } : {}),
        };
      },
    });

    const okRes = await post('/api/sessions/sess-b/send', {
      message: 'hi there',
      fromSessionId: 'sess-a',
      wait: true,
    });
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toMatchObject({
      ok: true,
      status: 'completed',
      sessionId: 'sess-b',
      reply: 'Done!',
    });

    const selfRes = await post('/api/sessions/sess-a/send', {
      message: 'loop',
      fromSessionId: 'sess-a',
    });
    expect(selfRes.status).toBe(400);

    const hopRes = await post('/api/sessions/sess-b/send', {
      message: 'too deep',
      fromSessionId: 'sess-a',
      hop: 7,
      maxHops: 6,
    });
    expect(hopRes.status).toBe(429);

    const busyRes = await post('/api/sessions/busy/send', {
      message: 'wait',
    });
    expect(busyRes.status).toBe(409);

    expect(calls).toHaveLength(4);
  });

  it('rejects unauthorized non-loopback requests', async () => {
    const post = createSessionSendTestApp({
      remoteAddress: '192.168.1.99',
      sendSession: async () => {
        throw new Error('should not run');
      },
    });
    const res = await post('/api/sessions/sess-b/send', { message: 'hello' });
    expect(res.status).toBe(401);
  });
});
