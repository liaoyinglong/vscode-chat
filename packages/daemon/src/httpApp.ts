import * as fs from 'node:fs';
import type * as http from 'node:http';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as NodeHttpServer from '@effect/platform-node/NodeHttpServer';
import type { DaemonHealthResponse } from '@vscode-chat/shared/daemonProtocol';
import type { AgentId, PersistedTurn } from '@vscode-chat/shared/protocol';
import { Context, Data, Effect, Exit, Layer, Option, Schema, Scope } from 'effect';
import {
  HttpRouter,
  HttpServer,
  HttpServerRequest,
  HttpServerResponse,
} from 'effect/http';
import {
  SendSessionError,
  type SendSessionOptions,
  type SendSessionResult,
} from './sessionMessaging.js';

const DASHBOARD_MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function resolveModuleDir(): string {
  if (typeof import.meta?.url === 'string' && import.meta.url.startsWith('file:')) {
    return path.dirname(fileURLToPath(import.meta.url));
  }
  throw new Error('Unable to resolve daemon module directory for dashboard assets');
}

function resolveDashboardDir(): string {
  const moduleDir = resolveModuleDir();
  const candidates = [
    path.join(moduleDir, '..', '..', 'webui', 'dist'),
    path.join(moduleDir, 'dashboard'),
    path.join(moduleDir, '..', 'dist', 'dashboard'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'index.html'))) {
      return dir;
    }
  }
  return candidates[0];
}

export interface DaemonHttpEnv {
  incoming?: http.IncomingMessage;
}

export interface LanInfoPayload {
  lanEnabled: boolean;
  bindHost: string;
  port: number;
  addresses: string[];
  urls: string[];
}

export interface KnownWorkspacePayload {
  cwd: string;
  workspaceKey: string;
  name: string;
  isActive: boolean;
  sessionCount: number;
}

export interface ReadSessionResult {
  sessionId: string;
  agentId: AgentId;
  workspaceKey: string;
  cwd: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  formattedText?: string;
  turns?: PersistedTurn[];
}

export interface DaemonHttpDeps {
  isLoopbackAddress: (remoteAddress?: string) => boolean;
  isLanEnabled: () => boolean;
  isValidToken: (token: string | null) => boolean;
  getHealth: () => DaemonHealthResponse;
  readSession: (
    sessionId: string,
    options: { full: boolean; raw: boolean }
  ) => Promise<ReadSessionResult | null>;
  sendSession: (sessionId: string, options: SendSessionOptions) => Promise<SendSessionResult>;
  requestShutdown: () => void;
}

const NonEmptyString = Schema.String.check(Schema.isMinLength(1));
const TrimmedNonEmptyString = Schema.Trim.check(Schema.isMinLength(1));
const SessionFlagSchema = Schema.optional(Schema.Literals(['1', 'true']));

const SessionReadQuerySchema = Schema.Struct({
  full: SessionFlagSchema,
  raw: SessionFlagSchema,
});

const SendSessionBodySchema = Schema.Struct({
  message: NonEmptyString,
  fromSessionId: Schema.optional(NonEmptyString),
  fromTitle: Schema.optional(Schema.String),
  hop: Schema.optional(Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1))),
  maxHops: Schema.optional(Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
  wait: Schema.optional(Schema.Boolean),
});

const PairAuthBodySchema = Schema.Struct({
  token: TrimmedNonEmptyString,
});

const TOKEN_COOKIE_NAME = 'dune_token';
const TOKEN_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

export const RemoteAddressOverride = Context.Reference<string | undefined>(
  'dune/http/RemoteAddressOverride',
  { defaultValue: () => undefined }
);

class HttpErrorResponse extends Data.TaggedError('HttpErrorResponse')<{
  readonly response: HttpServerResponse.HttpServerResponse;
}> {}

function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders?: Record<string, string>
): HttpServerResponse.HttpServerResponse {
  return HttpServerResponse.jsonUnsafe(body, {
    status,
    ...(extraHeaders ? { headers: extraHeaders } : {}),
  });
}

function failJson(body: unknown, status = 400): Effect.Effect<never, HttpErrorResponse> {
  return Effect.fail(new HttpErrorResponse({ response: jsonResponse(body, status) }));
}

function runRoute<R>(
  effect: Effect.Effect<HttpServerResponse.HttpServerResponse, HttpErrorResponse, R>
): Effect.Effect<HttpServerResponse.HttpServerResponse, never, R> {
  return effect.pipe(Effect.catchTag('HttpErrorResponse', (err) => Effect.succeed(err.response)));
}

function withTokenCookie(
  response: HttpServerResponse.HttpServerResponse,
  token: string,
  maxAgeSeconds = TOKEN_COOKIE_MAX_AGE_SECONDS
): HttpServerResponse.HttpServerResponse {
  return HttpServerResponse.setCookieUnsafe(response, TOKEN_COOKIE_NAME, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    maxAge: `${maxAgeSeconds} seconds`,
  });
}

function redirectWithToken(location: string, token: string): HttpServerResponse.HttpServerResponse {
  return withTokenCookie(
    HttpServerResponse.redirect(location, {
      status: 302,
      headers: { 'Cache-Control': 'no-store' },
    }),
    token
  );
}

function extractBearer(authHeader: string | undefined): string | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  return authHeader.slice('Bearer '.length).trim();
}

function getCookieToken(req: HttpServerRequest.HttpServerRequest): string | null {
  const raw = req.cookies[TOKEN_COOKIE_NAME];
  if (!raw) {
    return null;
  }
  try {
    return decodeURIComponent(raw) || null;
  } catch {
    return raw || null;
  }
}

function getRemoteAddress(
  req: HttpServerRequest.HttpServerRequest
): Effect.Effect<string | undefined> {
  return Effect.map(
    RemoteAddressOverride,
    (override) => override ?? Option.getOrUndefined(req.remoteAddress)
  );
}

function decodeUriParam(raw: string, label: string): Effect.Effect<string, HttpErrorResponse> {
  return Effect.try({
    try: () => decodeURIComponent(raw),
    catch: () =>
      new HttpErrorResponse({
        response: jsonResponse({ error: `Invalid URL encoding in ${label}` }, 400),
      }),
  });
}

const decodeSessionId = Effect.gen(function* () {
  const routeParams = yield* HttpRouter.params;
  const decoded = yield* decodeUriParam(routeParams['id'] ?? '', 'session ID');
  const id = decoded.trim();
  if (!id) {
    return yield* failJson({ error: 'Session ID is required' }, 400);
  }
  return id;
});

function decodeJsonBody<A, RD>(
  schema: Schema.ConstraintDecoder<A, RD>
): Effect.Effect<A, HttpErrorResponse, HttpServerRequest.HttpServerRequest | RD> {
  return HttpServerRequest.schemaBodyJson(schema).pipe(
    Effect.mapError(
      (err) =>
        new HttpErrorResponse({
          response: jsonResponse(
            { error: err instanceof Error ? err.message : 'Invalid JSON body' },
            400
          ),
        })
    )
  );
}

function decodeQueryToken(
  searchParams: Readonly<Record<string, string | ReadonlyArray<string> | undefined>>
): string | null {
  const value = searchParams['token'];
  if (value === undefined) {
    return null;
  }
  return typeof value === 'string' ? value : (value[0] ?? null);
}

function serveDashboardFile(relPath: string): HttpServerResponse.HttpServerResponse | null {
  const dashboardDir = resolveDashboardDir();
  const resolvedFile = path.resolve(dashboardDir, relPath);
  if (
    !resolvedFile.startsWith(dashboardDir + path.sep) ||
    !fs.existsSync(resolvedFile) ||
    !fs.statSync(resolvedFile).isFile()
  ) {
    return null;
  }
  const ext = path.extname(resolvedFile).toLowerCase();
  const contentType = DASHBOARD_MIME_TYPES[ext] ?? 'application/octet-stream';
  const content = fs.readFileSync(resolvedFile);
  return HttpServerResponse.uint8Array(content, {
    status: 200,
    contentType,
    headers: {
      'Cache-Control': ext === '.html' ? 'no-store' : 'public, max-age=300',
      'Content-Length': String(content.byteLength),
    },
  });
}

function serveDashboardAssetOrFallback(
  relPath: string,
  allowSpaFallback: boolean
): Effect.Effect<HttpServerResponse.HttpServerResponse, HttpErrorResponse> {
  const asset = serveDashboardFile(relPath);
  if (asset) {
    return Effect.succeed(asset);
  }
  if (allowSpaFallback && !path.extname(relPath)) {
    const index = serveDashboardFile('index.html');
    if (index) {
      return Effect.succeed(index);
    }
  }
  return failJson({ error: 'Dashboard asset not found' }, 404);
}

/**
 * Minimal infrastructure HTTP router built on `effect/http` (`HttpRouter`) and
 * `effect/Schema`. Retains only static dashboard assets, Cookie auth,
 * health/shutdown, and CLI session read/send endpoints; all business operations
 * flow over WS RPC.
 */
export function createDaemonHttpRouterLayer(
  deps: DaemonHttpDeps
): Layer.Layer<never, never, HttpRouter.HttpRouter> {
  const isAuthorizedDashboard = (
    remoteAddress: string | undefined,
    req: HttpServerRequest.HttpServerRequest
  ) => {
    if (deps.isLoopbackAddress(remoteAddress)) {
      return true;
    }
    if (!deps.isLanEnabled()) {
      return false;
    }
    const candidate = extractBearer(req.headers['authorization']) ?? getCookieToken(req);
    return deps.isValidToken(candidate);
  };

  const requireDashboardAccess = (
    req: HttpServerRequest.HttpServerRequest,
    message: string
  ): Effect.Effect<void, HttpErrorResponse> =>
    Effect.gen(function* () {
      const remoteAddress = yield* getRemoteAddress(req);
      if (!deps.isLoopbackAddress(remoteAddress) && !deps.isLanEnabled()) {
        return yield* failJson({ error: message }, 403);
      }
    });

  const requireAuthorized = (
    req: HttpServerRequest.HttpServerRequest
  ): Effect.Effect<void, HttpErrorResponse> =>
    Effect.gen(function* () {
      const remoteAddress = yield* getRemoteAddress(req);
      if (!isAuthorizedDashboard(remoteAddress, req)) {
        return yield* failJson({ error: 'Unauthorized' }, 401);
      }
    });

  const mapSessionError = (err: unknown) =>
    err instanceof SendSessionError
      ? new HttpErrorResponse({ response: jsonResponse({ error: err.message }, err.statusCode) })
      : new HttpErrorResponse({
          response: jsonResponse({ error: err instanceof Error ? err.message : String(err) }, 500),
        });

  return HttpRouter.use((router) =>
    Effect.gen(function* () {
      yield* router.add(
        'GET',
        '/health',
        Effect.sync(() => jsonResponse(deps.getHealth(), 200))
      );

      yield* router.add('GET', '/dashboard', (req) =>
        runRoute(
          Effect.gen(function* () {
            yield* requireDashboardAccess(req, 'Dashboard is only accessible from localhost');
            const searchParams = yield* HttpServerRequest.ParsedSearchParams;
            const queryToken = decodeQueryToken(searchParams);
            if (queryToken && deps.isValidToken(queryToken)) {
              return redirectWithToken('/dashboard', queryToken);
            }
            return yield* serveDashboardAssetOrFallback('index.html', false);
          })
        )
      );

      yield* router.add('GET', '/dashboard/*', (req) =>
        runRoute(
          Effect.gen(function* () {
            yield* requireDashboardAccess(req, 'Dashboard is only accessible from localhost');
            const routeParams = yield* HttpRouter.params;
            const rawPath = yield* decodeUriParam(routeParams['*'] ?? '', 'dashboard path');
            const searchParams = yield* HttpServerRequest.ParsedSearchParams;
            const queryToken = decodeQueryToken(searchParams);
            if (queryToken && deps.isValidToken(queryToken)) {
              return redirectWithToken(rawPath ? `/dashboard/${rawPath}` : '/dashboard', queryToken);
            }
            return yield* serveDashboardAssetOrFallback(rawPath || 'index.html', true);
          })
        )
      );

      yield* router.add('GET', '/api/auth/me', (req) =>
        Effect.gen(function* () {
          const remoteAddress = yield* getRemoteAddress(req);
          return jsonResponse(
            {
              authorized: isAuthorizedDashboard(remoteAddress, req),
              isLoopback: deps.isLoopbackAddress(remoteAddress),
              lanEnabled: deps.isLanEnabled(),
            },
            200
          );
        })
      );

      yield* router.add('POST', '/api/auth/pair', (req) =>
        runRoute(
          Effect.gen(function* () {
            yield* requireDashboardAccess(req, 'LAN access is disabled');
            const body = yield* decodeJsonBody(PairAuthBodySchema);
            if (!deps.isValidToken(body.token)) {
              return yield* failJson({ error: 'Invalid or revoked pairing token' }, 401);
            }
            return withTokenCookie(
              jsonResponse({ ok: true }, 200, { 'Cache-Control': 'no-store' }),
              body.token
            );
          })
        )
      );

      yield* router.add(
        'POST',
        '/api/auth/logout',
        Effect.succeed(
          withTokenCookie(jsonResponse({ ok: true }, 200, { 'Cache-Control': 'no-store' }), '', 0)
        )
      );

      yield* router.add('POST', '/api/sessions/:id/send', (req) =>
        runRoute(
          Effect.gen(function* () {
            yield* requireAuthorized(req);
            const id = yield* decodeSessionId;
            const body = yield* decodeJsonBody(SendSessionBodySchema);
            const result = yield* Effect.tryPromise({
              try: () =>
                deps.sendSession(id, {
                  message: body.message,
                  fromSessionId: body.fromSessionId,
                  fromTitle: body.fromTitle,
                  hop: body.hop,
                  maxHops: body.maxHops,
                  wait: body.wait,
                }),
              catch: mapSessionError,
            });
            return jsonResponse(result, 200);
          })
        )
      );

      yield* router.add('GET', '/api/sessions/:id', (req) =>
        runRoute(
          Effect.gen(function* () {
            const query = yield* HttpServerRequest.schemaSearchParams(SessionReadQuerySchema).pipe(
              Effect.mapError(
                () =>
                  new HttpErrorResponse({
                    response: jsonResponse({ error: 'Invalid query parameter' }, 400),
                  })
              )
            );
            yield* requireAuthorized(req);
            const id = yield* decodeSessionId;
            const result = yield* Effect.tryPromise({
              try: () =>
                deps.readSession(id, {
                  full: query.full === '1' || query.full === 'true',
                  raw: query.raw === '1' || query.raw === 'true',
                }),
              catch: mapSessionError,
            });
            if (!result) {
              return yield* failJson({ error: 'Session not found' }, 404);
            }
            return jsonResponse(result, 200);
          })
        )
      );

      yield* router.add('POST', '/api/shutdown', (req) =>
        runRoute(
          Effect.gen(function* () {
            if (!deps.isValidToken(extractBearer(req.headers['authorization']))) {
              return yield* failJson({ error: 'Unauthorized' }, 401);
            }
            deps.requestShutdown();
            return jsonResponse({ ok: true }, 200);
          })
        )
      );
    })
  );
}

export interface DaemonHttpApp {
  fetch: (request: Request, env?: DaemonHttpEnv) => Promise<Response>;
  request: (
    input: string | URL | Request,
    init?: RequestInit,
    env?: DaemonHttpEnv
  ) => Promise<Response>;
  dispose: () => Promise<void>;
}

export function createDaemonHttpApp(deps: DaemonHttpDeps): DaemonHttpApp {
  const appLayer = createDaemonHttpRouterLayer(deps).pipe(
    Layer.provide(HttpServer.layerServices)
  );
  const web = HttpRouter.toWebHandler(appLayer, { disableLogger: true });

  const fetchImpl = (request: Request, env: DaemonHttpEnv = {}): Promise<Response> => {
    const remoteAddress = env.incoming?.socket?.remoteAddress;
    if (remoteAddress !== undefined) {
      return web.handler(request, Context.make(RemoteAddressOverride, remoteAddress));
    }
    return web.handler(request);
  };

  return {
    fetch: fetchImpl,
    request: (input, init, env) => {
      const req =
        input instanceof Request
          ? input
          : new Request(
              input instanceof URL
                ? input.toString()
                : input.startsWith('http://') || input.startsWith('https://')
                  ? input
                  : `http://localhost${input.startsWith('/') ? '' : '/'}${input}`,
              init
            );
      return fetchImpl(req, env);
    },
    dispose: () => web.dispose(),
  };
}

/**
 * Creates a streaming Node `http.RequestListener` backed directly by
 * `@effect/platform-node`'s `NodeHttpServer.makeHandler`.
 */
export function createDaemonHttpListener(deps: DaemonHttpDeps): {
  listener: http.RequestListener;
  dispose: () => Promise<void>;
} {
  const scope = Effect.runSync(Scope.make());
  const appLayer = createDaemonHttpRouterLayer(deps).pipe(
    Layer.provide(HttpRouter.layer),
    Layer.provide(NodeHttpServer.layerHttpServices)
  );
  const httpEffect = Effect.runSync(
    HttpRouter.toHttpEffect(appLayer).pipe(Effect.provideService(Scope.Scope, scope))
  );
  const listener = Effect.runSync(
    NodeHttpServer.makeHandler(httpEffect, { scope })
  ) as http.RequestListener;

  return {
    listener,
    dispose: () => Effect.runPromise(Scope.close(scope, Exit.void)),
  };
}

export type DaemonAppType = ReturnType<typeof createDaemonHttpApp>;
