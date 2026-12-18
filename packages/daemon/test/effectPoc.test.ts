import { describe, expect, it } from '@effect/vitest';
import { Context, Effect, Exit, Fiber, Layer, Schema } from 'effect';
import { HttpRouter, HttpServerResponse } from 'effect/http';
import { Socket } from 'effect/socket';
import { TestClock } from 'effect/testing';

class GreetingConfig extends Context.Service<GreetingConfig, { readonly prefix: string }>()(
  'duneagent/GreetingConfig'
) {}

const GreetingConfigTest = Layer.succeed(GreetingConfig, { prefix: 'Hello' });

const PingPayload = Schema.Struct({
  type: Schema.Literal('ping'),
  seq: Schema.Number,
});

describe('Effect v4.2.1 toolchain PoC gate', () => {
  it.effect('supports Context.Service, Layer, Schema, and @effect/vitest', () =>
    Effect.gen(function* () {
      const cfg = yield* GreetingConfig;
      expect(cfg.prefix).toBe('Hello');

      const decoded = yield* Schema.decodeUnknownEffect(PingPayload)({
        type: 'ping',
        seq: 1,
      });
      expect(decoded).toEqual({ type: 'ping', seq: 1 });
    }).pipe(Effect.provide(GreetingConfigTest))
  );

  it.effect('supports TestClock deterministic timeouts', () =>
    Effect.gen(function* () {
      const fiber = yield* Effect.sleep('5 seconds').pipe(
        Effect.timeout('1 second'),
        Effect.forkChild
      );
      yield* TestClock.adjust('1 second');
      const exit = yield* Fiber.await(fiber);
      expect(Exit.isFailure(exit)).toBe(true);
    })
  );

  it('exposes HttpRouter and Socket primitives cleanly', () => {
    const routerLayer = HttpRouter.add('GET', '/health', HttpServerResponse.text('ok'));
    expect(routerLayer).toBeDefined();
    expect(typeof Socket.fromWebSocket).toBe('function');
  });
});
