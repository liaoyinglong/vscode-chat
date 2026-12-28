import * as NodeServices from '@effect/platform-node/NodeServices';
import { describe, expect, it } from '@effect/vitest';
import { Effect, Layer } from 'effect';
import { Command } from 'effect/cli';
import { duneagentCommand, DuneCliHandlers, type SessionReadInput } from '../src/cli.js';
import { formatHistoryRefsContext } from '../src/historyContext.js';
import { DAEMON_VERSION } from '../src/server.js';
import { makeHttpTestClient } from './helpers/httpApp.js';

function makeTestCliLayer(captured: SessionReadInput[]) {
  return Layer.mergeAll(
    NodeServices.layer,
    Layer.succeed(DuneCliHandlers, {
      daemonStart: () => Effect.void,
      daemonStop: () => Effect.void,
      daemonRestart: () => Effect.void,
      daemonStatus: () => Effect.void,
      sessionRead: (input) =>
        Effect.sync(() => {
          captured.push(input);
        }),
      sessionSend: () => Effect.void,
      version: () => Effect.void,
    })
  );
}

describe('cli session read arg parsing', () => {
  it.effect('parses session read with positional id and flags in any order', () =>
    Effect.gen(function* () {
      const captured: SessionReadInput[] = [];
      const run = Command.runWith(duneagentCommand, { version: DAEMON_VERSION });

      yield* run(['session', 'read', 'sess-123']).pipe(Effect.provide(makeTestCliLayer(captured)));
      yield* run([
        'session',
        'read',
        '--raw',
        'sess-456',
        '--full',
        '--json',
        '--home',
        '/tmp/custom-home',
      ]).pipe(Effect.provide(makeTestCliLayer(captured)));

      expect(captured).toMatchObject([
        {
          sessionId: 'sess-123',
          full: false,
          raw: false,
          json: false,
        },
        {
          sessionId: 'sess-456',
          full: true,
          raw: true,
          json: true,
          homeDir: '/tmp/custom-home',
        },
      ]);
    })
  );
});

describe('GET /api/sessions/:id', () => {
  it.effect('allows loopback requests and forwards full/raw flags', () =>
    Effect.scoped(
      Effect.gen(function* () {
        const calls: Array<{ sessionId: string; full: boolean; raw: boolean }> = [];
        const client = yield* makeHttpTestClient({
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
                ? { turns: [{ id: 'u1', role: 'user' as const, text: 'hello', createdAt: 1000 }] }
                : { formattedText: '<referenced_sessions>...</referenced_sessions>' }),
            };
          },
        });

        const missingRes = yield* client.request('/api/sessions/missing');
        expect(missingRes.status).toBe(404);

        const fullRes = yield* client.request('/api/sessions/sess-1?full=1');
        expect(fullRes.status).toBe(200);
        expect(yield* client.readJson(fullRes)).toMatchObject({
          sessionId: 'sess-1',
          formattedText: '<referenced_sessions>...</referenced_sessions>',
        });

        const rawRes = yield* client.request('/api/sessions/sess-2?raw=true');
        expect(rawRes.status).toBe(200);
        expect(yield* client.readJson(rawRes)).toMatchObject({
          sessionId: 'sess-2',
          turns: [{ role: 'user', text: 'hello' }],
        });

        expect(calls).toEqual([
          { sessionId: 'missing', full: false, raw: false },
          { sessionId: 'sess-1', full: true, raw: false },
          { sessionId: 'sess-2', full: false, raw: true },
        ]);
      })
    )
  );

  it.effect('does not crash on malformed URL encoding in session ID', () =>
    Effect.scoped(
      Effect.gen(function* () {
        const client = yield* makeHttpTestClient();
        const res = yield* client.request('/api/sessions/%E0%A4%A');
        expect(res.status).toBe(404);
      })
    )
  );

  it.effect('rejects non-loopback unauthorized requests', () =>
    Effect.scoped(
      Effect.gen(function* () {
        const client = yield* makeHttpTestClient();
        const res = yield* client.request('/api/sessions/sess-1', undefined, '192.168.1.50');
        expect(res.status).toBe(401);
      })
    )
  );

  it('formats full history without truncation when given unlimited budget', () => {
    const longTurns = Array.from({ length: 40 }, (_, i) => ({
      id: `t-${i}`,
      role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
      text: `turn-${i}-` + 'x'.repeat(1000),
      createdAt: i + 1,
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
