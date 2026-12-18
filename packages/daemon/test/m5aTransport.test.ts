import { describe, expect, it } from '@effect/vitest';
import { Effect, Exit, Fiber, Stream } from 'effect';
import { DaemonAuthError } from '../src/errors.js';
import { makePairingServiceLayer, PairingService } from '../src/pairingService.js';
import { makeWsGatewayLayer, WsGatewayService } from '../src/wsGateway.js';

describe('M5a transport services', () => {
  it.effect('enforces isLoopback on PairingService operations', () => {
    let lanEnabled = false;
    const layer = makePairingServiceLayer({
      getLanInfo: () => ({
        lanEnabled,
        bindHost: '127.0.0.1',
        port: 3981,
        addresses: ['127.0.0.1'],
        urls: ['http://127.0.0.1:3981/dashboard'],
      }),
      setLanEnabled: (enabled) => {
        lanEnabled = enabled;
      },
      listTokens: () => [],
      createToken: (label) => ({
        id: 'tok-1',
        token: 'secret-token',
        label: label ?? 'test',
        createdAt: 1,
        lastUsedAt: null,
      }),
      revokeToken: () => true,
    });

    return Effect.gen(function* () {
      const pairing = yield* PairingService;

      const remoteExit = yield* Effect.exit(pairing.setLanEnabled(true, false));
      expect(Exit.isFailure(remoteExit)).toBe(true);
      if (Exit.isFailure(remoteExit)) {
        const reason = remoteExit.cause.reasons[0];
        expect(reason?._tag).toBe('Fail');
        if (reason && reason._tag === 'Fail') {
          expect(reason.error).toBeInstanceOf(DaemonAuthError);
          expect(reason.error.statusCode).toBe(403);
        }
      }
      expect(lanEnabled).toBe(false);

      const updated = yield* pairing.setLanEnabled(true, true);
      expect(updated.lanEnabled).toBe(true);

      const created = yield* pairing.createToken('phone', true);
      expect(created.label).toBe('phone');
    }).pipe(Effect.provide(layer));
  });

  it.effect('tracks client auth, subscriptions, stats, and broadcasts via PubSub in WsGatewayService', () =>
    Effect.gen(function* () {
      const gateway = yield* WsGatewayService;

      yield* gateway.registerClient('c1', { isLoopback: true, token: null });
      yield* gateway.registerClient('c2', { isLoopback: false, token: 'tok-remote' });
      yield* gateway.setSubscription({
        clientId: 'c1',
        panelId: 'p1',
        workspaceKey: '/repo',
        agentId: 'agy',
        sessionId: 'sess-1',
      });

      expect(yield* gateway.getClientAuth('c1')).toEqual({ isLoopback: true, token: null });
      expect(yield* gateway.getClientAuth('c2')).toEqual({
        isLoopback: false,
        token: 'tok-remote',
      });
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
