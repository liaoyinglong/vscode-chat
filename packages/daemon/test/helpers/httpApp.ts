import * as NodeHttpServer from '@effect/platform-node/NodeHttpServer';
import { Effect, Layer } from 'effect';
import { HttpRouter, HttpServerRequest, HttpServerResponse } from 'effect/http';
import {
  createDaemonHttpRouterLayer,
  type DaemonHttpDeps,
  RemoteAddressOverride,
} from '../../src/httpApp.js';

export function makeDaemonHttpDeps(overrides: Partial<DaemonHttpDeps> = {}): DaemonHttpDeps {
  return {
    isLoopbackAddress: (addr) => addr === '127.0.0.1' || addr === '::1',
    isLanEnabled: () => false,
    isValidToken: () => false,
    getHealth: () => ({
      ok: true,
      version: '0.1.0',
      pid: 1,
      port: 0,
      uptimeMs: 10,
      activeClients: 0,
      activeSubscriptions: 0,
      workspaces: [],
    }),
    readSession: async () => null,
    sendSession: async () => {
      throw new Error('not implemented');
    },
    requestShutdown: () => {},
    ...overrides,
  };
}

function buildRequest(input: string, init?: RequestInit): HttpServerRequest.HttpServerRequest {
  const url =
    input.startsWith('http://') || input.startsWith('https://')
      ? input
      : `http://localhost${input.startsWith('/') ? '' : '/'}${input}`;
  return HttpServerRequest.fromWeb(new Request(url, init));
}

/**
 * Builds an in-process Effect HTTP test client directly from `HttpRouter.toHttpEffect`,
 * bound to the caller's `Scope` (no `toWebHandler` wrapper or manual `dispose()`).
 */
export const makeHttpTestClient = (overrides: Partial<DaemonHttpDeps> = {}) =>
  Effect.gen(function* () {
    const appLayer = createDaemonHttpRouterLayer(makeDaemonHttpDeps(overrides)).pipe(
      Layer.provide(HttpRouter.layer),
      Layer.provide(NodeHttpServer.layerHttpServices)
    );
    const httpEffect = yield* HttpRouter.toHttpEffect(appLayer);

    const request = (input: string, init?: RequestInit, remoteAddress = '127.0.0.1') =>
      httpEffect.pipe(
        Effect.provideService(HttpServerRequest.HttpServerRequest, buildRequest(input, init)),
        Effect.provideService(RemoteAddressOverride, remoteAddress),
        Effect.map((res) => HttpServerResponse.toWeb(res)),
        Effect.catch(() => Effect.succeed(new Response(JSON.stringify({ error: 'Not Found' }), { status: 404 })))
      );

    const postJson = (input: string, body: unknown, remoteAddress = '127.0.0.1') =>
      request(
        input,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        remoteAddress
      );

    const readJson = <T = unknown>(res: Response) => Effect.promise(() => res.json() as Promise<T>);

    return { request, postJson, readJson };
  });
