import { describe, expect, it } from '@effect/vitest';
import { Effect, Fiber, Stream } from 'effect';
import { makeWsGatewayLayer, WsGatewayService } from '../src/wsGateway.js';

describe('WsGatewayService', () => {
  it.effect('tracks client auth, subscriptions, stats, and broadcasts via PubSub', () =>
    Effect.gen(function* () {
      const gateway = yield* WsGatewayService;

      yield* gateway.registerClient('c1', { isLoopback: true, token: null });
      yield* gateway.registerClient('c2', { isLoopback: false, token: 'tok-remote' });
      yield* gateway.setSubscription({
        clientId: 'c1',
        panelId: 'p1',
        workspaceKey: '/repo',
        cwd: '/repo',
        agentId: 'agy',
        sessionId: 'sess-1',
        unreadCount: 2,
      });

      expect(yield* gateway.getClientAuth('c1')).toEqual({ isLoopback: true, token: null });
      expect(yield* gateway.getClientAuth('c2')).toEqual({
        isLoopback: false,
        token: 'tok-remote',
      });
      expect(yield* gateway.getAllClientIds).toEqual(['c1', 'c2']);
      expect(yield* gateway.getClientIdsForWorkspace('/repo')).toEqual(['c1']);
      expect(yield* gateway.getClientIdsForWorkspace('/other')).toEqual([]);
      expect(yield* gateway.getAllSubscriptions).toEqual([
        {
          clientId: 'c1',
          panelId: 'p1',
          workspaceKey: '/repo',
          cwd: '/repo',
          agentId: 'agy',
          sessionId: 'sess-1',
          unreadCount: 2,
        },
      ]);
      expect(yield* gateway.getWorkspaceSubscriptions('/repo')).toHaveLength(1);
      expect(yield* gateway.getWorkspaceSubscriptions('/other')).toEqual([]);
      expect(yield* gateway.getActiveSubscriberCount('/repo', 'agy', 'sess-1')).toBe(1);
      expect(yield* gateway.getStats).toEqual({
        activeClients: 2,
        activeSubscriptions: 1,
      });

      const collector = yield* gateway.events.pipe(Stream.take(1), Stream.runCollect, Effect.forkChild);
      yield* Effect.yieldNow;
      yield* gateway.publish({ type: 'ping' });
      const collected = yield* Fiber.join(collector);
      expect(collected).toEqual([{ type: 'ping' }]);

      yield* gateway.unregisterClient('c1');
      expect(yield* gateway.getStats).toEqual({
        activeClients: 1,
        activeSubscriptions: 0,
      });
    }).pipe(Effect.provide(makeWsGatewayLayer()))
  );
});
