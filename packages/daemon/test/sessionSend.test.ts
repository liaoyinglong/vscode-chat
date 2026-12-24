import * as NodeServices from '@effect/platform-node/NodeServices';
import { describe, expect, it } from '@effect/vitest';
import { Effect, Layer } from 'effect';
import { Command } from 'effect/cli';
import { duneagentCommand, DuneCliHandlers, type SessionSendInput } from '../src/cli.js';
import { DaemonSessionMessagingError } from '../src/errors.js';
import { DAEMON_VERSION } from '../src/server.js';
import {
  formatAgentMessageEnvelope,
  type SendSessionOptions,
} from '../src/sessionMessaging.js';
import { makeHttpTestClient } from './helpers/httpApp.js';

function makeTestCliLayer(captured: SessionSendInput[]) {
  return Layer.mergeAll(
    NodeServices.layer,
    Layer.succeed(DuneCliHandlers, {
      daemonStart: () => Effect.void,
      daemonStop: () => Effect.void,
      daemonRestart: () => Effect.void,
      daemonStatus: () => Effect.void,
      sessionRead: () => Effect.void,
      sessionSend: (input) =>
        Effect.sync(() => {
          captured.push(input);
        }),
      version: () => Effect.void,
    })
  );
}

describe('cli session send arg parsing', () => {
  it.effect('parses session send with positional id, message, and flags', () =>
    Effect.gen(function* () {
      const captured: SessionSendInput[] = [];
      const run = Command.runWith(duneagentCommand, { version: DAEMON_VERSION });

      yield* run([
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
      ]).pipe(Effect.provide(makeTestCliLayer(captured)));

      expect(captured).toMatchObject([
        {
          sessionId: 'sess-b',
          message: 'hello from a',
          fromSessionId: 'sess-a',
          fromTitle: 'Session A',
          hop: 2,
          maxHops: 5,
          wait: true,
          json: true,
        },
      ]);
    })
  );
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
  it.effect('forwards valid send requests and maps DaemonSessionMessagingError status codes', () =>
    Effect.scoped(
      Effect.gen(function* () {
        const calls: Array<{ sessionId: string; options: SendSessionOptions }> = [];
        const client = yield* makeHttpTestClient({
          sendSession: async (sessionId, options) => {
            calls.push({ sessionId, options });
            if (options.fromSessionId === sessionId) {
              throw new DaemonSessionMessagingError({
                message: 'Cannot send a message to the same session',
                statusCode: 400,
                sessionId,
              });
            }
            if ((options.hop ?? 1) > (options.maxHops ?? 6)) {
              throw new DaemonSessionMessagingError({
                message: 'Max agent message hops (6) exceeded',
                statusCode: 429,
                sessionId,
              });
            }
            if (sessionId === 'busy') {
              throw new DaemonSessionMessagingError({
                message: 'Target session currently has a turn in progress',
                statusCode: 409,
                sessionId,
              });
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

        const okRes = yield* client.postJson('/api/sessions/sess-b/send', {
          message: 'hi there',
          fromSessionId: 'sess-a',
          wait: true,
        });
        expect(okRes.status).toBe(200);
        expect(yield* client.readJson(okRes)).toMatchObject({
          ok: true,
          status: 'completed',
          sessionId: 'sess-b',
          reply: 'Done!',
        });

        const selfRes = yield* client.postJson('/api/sessions/sess-a/send', {
          message: 'loop',
          fromSessionId: 'sess-a',
        });
        expect(selfRes.status).toBe(400);

        const hopRes = yield* client.postJson('/api/sessions/sess-b/send', {
          message: 'too deep',
          fromSessionId: 'sess-a',
          hop: 7,
          maxHops: 6,
        });
        expect(hopRes.status).toBe(429);

        const busyRes = yield* client.postJson('/api/sessions/busy/send', {
          message: 'wait',
        });
        expect(busyRes.status).toBe(409);

        expect(calls).toHaveLength(4);
      })
    )
  );

  it.effect('rejects unauthorized non-loopback requests', () =>
    Effect.scoped(
      Effect.gen(function* () {
        const client = yield* makeHttpTestClient({
          sendSession: async () => {
            throw new Error('should not run');
          },
        });
        const res = yield* client.postJson(
          '/api/sessions/sess-b/send',
          { message: 'hello' },
          '192.168.1.99'
        );
        expect(res.status).toBe(401);
      })
    )
  );
});
