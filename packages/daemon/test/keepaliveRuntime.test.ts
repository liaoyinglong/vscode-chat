import { describe, expect, it } from '@effect/vitest';
import { Effect, Fiber, Ref, Stream } from 'effect';
import { TestClock } from 'effect/testing';
import {
  acquireScopedAgentBackend,
  AgentBackendFactoryService,
  makeAgentBackendFactoryLayer,
  TypedEventBus,
  type AgentBackend,
  type AgentEvent,
} from '../src/agentBackend.js';
import { KeepaliveService, makeKeepaliveLayer } from '../src/keepaliveService.js';

function createFakeBackend(onDispose: () => void): {
  backend: AgentBackend;
  bus: TypedEventBus<AgentEvent>;
} {
  const bus = new TypedEventBus<AgentEvent>();
  const backend: AgentBackend = {
    agentId: 'agy',
    connectionState: 'connected',
    connectionError: undefined,
    sessionConfig: null,
    onEvent: (listener) => bus.subscribe(listener),
    getSessionConfig: () => null,
    getSessionUsage: () => null,
    getAvailableCommands: () => [],
    hasLiveSession: () => true,
    setDefaultConfig: () => {},
    listSessions: async () => [],
    loadSession: async () => [],
    createSession: async () => 'sess-fake-1',
    setConfigOption: async () => {},
    sendPrompt: async () => {},
    cancelTurn: async () => {},
    dispose: () => {
      bus.clear();
      onDispose();
    },
  };
  return { backend, bus };
}

describe('KeepaliveService and AgentBackend Effect lifecycle', () => {
  it.effect('drives keepalive ticks deterministically with TestClock', () =>
    Effect.gen(function* () {
      const svc = yield* KeepaliveService;
      const seenTimes = yield* Ref.make<number[]>([]);
      const fiber = yield* svc.startScheduler({
        tickIntervalMs: 10_000,
        onTick: (nowMs) => Ref.update(seenTimes, (arr) => [...arr, nowMs]),
      });

      yield* TestClock.adjust('30 seconds');
      const count = yield* svc.getTickCount;
      expect(count).toBeGreaterThanOrEqual(3);

      const times = yield* Ref.get(seenTimes);
      expect(times.length).toBe(count);

      yield* Fiber.interrupt(fiber);
    }).pipe(Effect.provide(makeKeepaliveLayer({ intervalSeconds: 60 })))
  );

  it.effect('bridges AgentBackend events to Stream and disposes deterministically via Scope', () => {
    let disposed = false;
    const fake = createFakeBackend(() => {
      disposed = true;
    });
    const factoryLayer = makeAgentBackendFactoryLayer(() =>
      acquireScopedAgentBackend(() => fake.backend)
    );

    return Effect.gen(function* () {
      const factory = yield* AgentBackendFactoryService;
      const scoped = yield* Effect.scoped(
        Effect.gen(function* () {
          const handle = yield* factory.create('agy', { cwd: '/repo', command: 'agy' });
          const collector = yield* handle.events.pipe(Stream.take(1), Stream.runCollect, Effect.forkChild);
          yield* Effect.yieldNow;
          fake.bus.emit({ type: 'acp/error', payload: { message: 'boom' } });
          const collected = yield* Fiber.join(collector);
          expect(collected).toEqual([
            { type: 'acp/error', payload: { message: 'boom' } },
          ]);
          expect(disposed).toBe(false);
          return handle;
        })
      );
      expect(scoped.backend.agentId).toBe('agy');
      expect(disposed).toBe(true);
    }).pipe(Effect.provide(factoryLayer));
  });
});
