import * as fs from 'node:fs';
import type * as http from 'node:http';
import * as path from 'node:path';
import type { Duplex } from 'node:stream';
import { fileURLToPath } from 'node:url';
import * as NodeHttpServer from '@effect/platform-node/NodeHttpServer';
import { WebSocketServer } from '@effect/platform-node/NodeWS';
import type { DaemonHealthResponse } from '@vscode-chat/shared/daemonProtocol';
import type { AgentId, PersistedTurn } from '@vscode-chat/shared/protocol';
import { Context, Data, Effect, Layer, Option, Schema, Scope } from 'effect';
import {
  HttpPlatform,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from 'effect/http';
import type { Socket } from 'effect/socket';
import { DaemonSessionMessagingError } from './errors.js';
import type { SendSessionOptions, SendSessionResult } from './sessionMessaging.js';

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

export interface WsAuthContext {
  isLoopback: boolean;
  token: string | null;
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
  handleWsSocket?: (socket: Socket.Socket, auth: WsAuthContext) => Effect.Effect<void>;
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

function decodeCookieValue(raw: string | undefined): string | null {
  if (!raw) {
    return null;
  }
  try {
    return decodeURIComponent(raw) || null;
  } catch {
    return raw || null;
  }
}

export function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader) {
    return null;
  }
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  return match ? match[1] : null;
}

export function extractCookieToken(cookieHeader: string | undefined): string | null {
  if (!cookieHeader) {
    return null;
  }
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) {
      continue;
    }
    const name = part.slice(0, idx).trim();
    if (name === TOKEN_COOKIE_NAME) {
      return decodeCookieValue(part.slice(idx + 1).trim());
    }
  }
  return null;
}

function getCookieToken(req: HttpServerRequest.HttpServerRequest): string | null {
  return decodeCookieValue(req.cookies[TOKEN_COOKIE_NAME]);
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

function serveDashboardFile(
  relPath: string
): Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  HttpErrorResponse,
  HttpPlatform.HttpPlatform
> {
  const dashboardDir = resolveDashboardDir();
  const resolvedFile = path.resolve(dashboardDir, relPath);
  if (!resolvedFile.startsWith(dashboardDir + path.sep)) {
    return failJson({ error: 'Dashboard asset not found' }, 404);
  }
  const ext = path.extname(resolvedFile).toLowerCase();
  const contentType = DASHBOARD_MIME_TYPES[ext] ?? 'application/octet-stream';
  return HttpServerResponse.file(resolvedFile, {
    status: 200,
    contentType,
    headers: {
      'Cache-Control': ext === '.html' ? 'no-store' : 'public, max-age=300',
    },
  }).pipe(Effect.catch(() => failJson({ error: 'Dashboard asset not found' }, 404)));
}

function serveDashboardAssetOrFallback(
  relPath: string,
  allowSpaFallback: boolean
): Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  HttpErrorResponse,
  HttpPlatform.HttpPlatform
> {
  const asset = serveDashboardFile(relPath);
  if (allowSpaFallback && !path.extname(relPath)) {
    return asset.pipe(Effect.catchTag('HttpErrorResponse', () => serveDashboardFile('index.html')));
  }
  return asset;
}

/**
 * Minimal infrastructure HTTP router built on `effect/http` (`HttpRouter`) and
 * `effect/Schema`. Retains only static dashboard assets, Cookie auth,
 * health/shutdown, and CLI session read/send endpoints; all business operations
 * flow over WS RPC.
 */
export function createDaemonHttpRouterLayer(
  deps: DaemonHttpDeps
): Layer.Layer<never, never, HttpRouter.HttpRouter | HttpPlatform.HttpPlatform> {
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
    const candidate = extractBearerToken(req.headers['authorization']) ?? getCookieToken(req);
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
    err instanceof DaemonSessionMessagingError
      ? new HttpErrorResponse({ response: jsonResponse({ error: err.message }, err.statusCode) })
      : new HttpErrorResponse({
          response: jsonResponse({ error: err instanceof Error ? err.message : String(err) }, 500),
        });

  return HttpRouter.use((router) =>
    Effect.gen(function* () {
      const httpPlatform = yield* HttpPlatform.HttpPlatform;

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
            return yield* serveDashboardAssetOrFallback('index.html', false).pipe(
              Effect.provideService(HttpPlatform.HttpPlatform, httpPlatform)
            );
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
            return yield* serveDashboardAssetOrFallback(rawPath || 'index.html', true).pipe(
              Effect.provideService(HttpPlatform.HttpPlatform, httpPlatform)
            );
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
            if (!deps.isValidToken(extractBearerToken(req.headers['authorization']))) {
              return yield* failJson({ error: 'Unauthorized' }, 401);
            }
            deps.requestShutdown();
            return jsonResponse({ ok: true }, 200);
          })
        )
      );

      yield* router.add('GET', '/ws', (req) =>
        runRoute(
          Effect.gen(function* () {
            const remoteAddress = yield* getRemoteAddress(req);
            const isLoopbackWs = deps.isLoopbackAddress(remoteAddress);
            const searchParams = yield* HttpServerRequest.ParsedSearchParams;
            const token =
              decodeQueryToken(searchParams) ??
              extractBearerToken(req.headers['authorization']) ??
              getCookieToken(req);
            if (!isLoopbackWs && !deps.isLanEnabled()) {
              return yield* failJson({ error: 'Forbidden' }, 403);
            }
            if ((!isLoopbackWs || token !== null) && !deps.isValidToken(token)) {
              return yield* failJson({ error: 'Unauthorized' }, 401);
            }
            if (!deps.handleWsSocket) {
              return yield* failJson({ error: 'WebSocket handler unavailable' }, 503);
            }
            const socket = yield* req.upgrade.pipe(
              Effect.mapError(
                () => new HttpErrorResponse({ response: jsonResponse({ error: 'Upgrade failed' }, 400) })
              )
            );
            yield* deps.handleWsSocket(socket, { isLoopback: isLoopbackWs, token });
            return HttpServerResponse.empty();
          })
        )
      );
    })
  );
}

export interface DaemonHttpHandlers {
  requestListener: http.RequestListener;
  upgradeListener: (req: http.IncomingMessage, socket: Duplex, head: Buffer) => void;
}

/**
 * Builds Node `request` and `upgrade` listeners backed directly by
 * `@effect/platform-node`'s `NodeHttpServer.makeHandler` and
 * `NodeHttpServer.makeUpgradeHandler`, scoped to the caller's `Scope`.
 */
export function makeDaemonHttpHandlers(
  deps: DaemonHttpDeps
): Effect.Effect<DaemonHttpHandlers, never, Scope.Scope> {
  return Effect.gen(function* () {
    const scope = yield* Scope.Scope;
    const appLayer = createDaemonHttpRouterLayer(deps).pipe(
      Layer.provide(HttpRouter.layer),
      Layer.provide(NodeHttpServer.layerHttpServices)
    );
    const httpEffect = yield* HttpRouter.toHttpEffect(appLayer);
    const requestHandler = yield* NodeHttpServer.makeHandler(httpEffect, { scope });
    const upgradeHandler = yield* NodeHttpServer.makeUpgradeHandler(
      Effect.sync(() => new WebSocketServer({ noServer: true })),
      Effect.interruptible(httpEffect),
      { scope }
    );
    return {
      requestListener: (req, res) => {
        requestHandler(req, res);
      },
      upgradeListener: (req, socket, head) => {
        upgradeHandler(req, socket, head);
      },
    };
  });
}
