import * as fs from 'node:fs';
import type * as http from 'node:http';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  DaemonConfigPayload,
  DaemonHealthResponse,
  PairingTokenRecord,
  PairingTokenSummary,
} from '@vscode-chat/shared/daemonProtocol';
import type { AgentId, PersistedTurn } from '@vscode-chat/shared/protocol';
import { Schema } from 'effect';
import type { DaemonConfig } from './config.js';
import type { DashboardUsageRange } from './sqliteStore.js';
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

export interface HonoBindings {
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
  getDashboardPayload: (range: DashboardUsageRange) => unknown;
  focusSession: (workspaceKey: string, agentId: AgentId, sessionId: string) => number;
  setSessionKeepaliveEnabled: (
    workspaceKey: string,
    agentId: AgentId,
    sessionId: string,
    enabled: boolean
  ) => void;
  setGlobalKeepalivePaused: (paused: boolean) => void;
  setAllSessionsKeepaliveEnabled: (enabled: boolean) => number;
  getConfig: () => DaemonConfig;
  updateConfig: (patch: Partial<DaemonConfigPayload>) => DaemonConfig;
  getLanInfo: () => LanInfoPayload;
  listPairingTokens: () => PairingTokenSummary[];
  createPairingToken: (label?: string) => PairingTokenRecord;
  revokePairingToken: (id: string) => boolean;
  listKnownWorkspaces: () => KnownWorkspacePayload[];
  addKnownWorkspace: (cwd: string) => { cwd: string; workspaceKey: string; name: string };
  removeKnownWorkspace: (cwd: string) => boolean;
  refreshQuotas: () => Promise<unknown>;
  readSession: (
    sessionId: string,
    options: { full: boolean; raw: boolean }
  ) => Promise<ReadSessionResult | null>;
  sendSession: (sessionId: string, options: SendSessionOptions) => Promise<SendSessionResult>;
  requestShutdown: () => void;
}

const AgentIdSchema = Schema.Literals(['agy', 'pi']);
const NonEmptyString = Schema.String.check(Schema.isMinLength(1));
const TrimmedNonEmptyString = Schema.Trim.check(Schema.isMinLength(1));

const FocusBodySchema = Schema.Struct({
  workspaceKey: NonEmptyString,
  agentId: AgentIdSchema,
  sessionId: TrimmedNonEmptyString,
});
const SessionKeepaliveBodySchema = Schema.Struct({
  workspaceKey: NonEmptyString,
  agentId: AgentIdSchema,
  sessionId: NonEmptyString,
  enabled: Schema.Boolean,
});
const PauseBodySchema = Schema.Struct({
  paused: Schema.Boolean,
});
const BulkBodySchema = Schema.Struct({
  enabled: Schema.Boolean,
});
const SendSessionBodySchema = Schema.Struct({
  message: NonEmptyString,
  fromSessionId: Schema.optional(NonEmptyString),
  fromTitle: Schema.optional(Schema.String),
  hop: Schema.optional(Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1))),
  maxHops: Schema.optional(Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
  wait: Schema.optional(Schema.Boolean),
});
const DashboardConfigPatchSchema = Schema.Struct({
  keepaliveAgents: Schema.optional(Schema.Array(AgentIdSchema)),
  keepaliveIntervalSeconds: Schema.optional(Schema.Number.check(Schema.isFinite())),
  keepaliveMaxDurationMinutes: Schema.optional(Schema.Number.check(Schema.isFinite())),
});
const LanToggleBodySchema = Schema.Struct({
  enabled: Schema.Boolean,
});
const PairingTokenCreateBodySchema = Schema.Struct({
  label: Schema.optional(Schema.Trim.check(Schema.isMaxLength(40))),
});
const PairAuthBodySchema = Schema.Struct({
  token: TrimmedNonEmptyString,
});
const WorkspacePathBodySchema = Schema.Struct({
  cwd: TrimmedNonEmptyString,
});

const TOKEN_COOKIE_NAME = 'dune_token';
const TOKEN_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

function extractBearer(authHeader: string | null): string | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  return authHeader.slice('Bearer '.length).trim();
}

function extractCookieToken(cookieHeader: string | null): string | null {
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
      const raw = part.slice(idx + 1).trim();
      try {
        return decodeURIComponent(raw) || null;
      } catch {
        return raw || null;
      }
    }
  }
  return null;
}

function buildTokenCookieHeader(token: string, maxAgeSeconds = TOKEN_COOKIE_MAX_AGE_SECONDS): string {
  return `${TOKEN_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}

function jsonResponse(body: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...extraHeaders,
    },
  });
}

async function parseJsonBody<A, I>(
  request: Request,
  schema: Schema.Codec<A, I>
): Promise<{ ok: true; value: A } | { ok: false; response: Response }> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return { ok: false, response: jsonResponse({ error: 'Invalid JSON body' }, 400) };
  }
  try {
    return { ok: true, value: Schema.decodeUnknownSync(schema)(raw) };
  } catch (err) {
    return {
      ok: false,
      response: jsonResponse(
        { error: err instanceof Error ? err.message : 'Validation failed' },
        400
      ),
    };
  }
}

export interface DaemonHttpApp {
  fetch: (request: Request, env?: HonoBindings) => Promise<Response>;
  request: (
    input: string | URL | Request,
    init?: RequestInit,
    env?: HonoBindings
  ) => Promise<Response>;
}

/**
 * Effect/Schema-validated HTTP application replacing Hono + Zod while
 * preserving exact request/response semantics for existing tests and CLI routes.
 */
export function createDaemonHttpApp(deps: DaemonHttpDeps): DaemonHttpApp {
  const isLoopback = (incoming: http.IncomingMessage | undefined) =>
    deps.isLoopbackAddress(incoming?.socket?.remoteAddress);

  const isAuthorizedDashboard = (incoming: http.IncomingMessage | undefined, req: Request) => {
    if (isLoopback(incoming)) {
      return true;
    }
    if (!deps.isLanEnabled()) {
      return false;
    }
    const candidate =
      extractBearer(req.headers.get('authorization')) ??
      extractCookieToken(req.headers.get('cookie'));
    return deps.isValidToken(candidate);
  };

  const canServeDashboardPage = (incoming: http.IncomingMessage | undefined) =>
    isLoopback(incoming) || deps.isLanEnabled();

  const serveDashboardFile = (relPath: string): Response | null => {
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
    return new Response(content, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Cache-Control': ext === '.html' ? 'no-store' : 'public, max-age=300',
        'Content-Length': String(content.byteLength),
      },
    });
  };

  const handle = async (req: Request, env: HonoBindings = {}): Promise<Response> => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const method = req.method.toUpperCase();
    const pathname = url.pathname;
    const incoming = env.incoming;

    if (method === 'GET' && pathname === '/health') {
      return jsonResponse(deps.getHealth(), 200);
    }

    if (method === 'GET' && pathname === '/dashboard') {
      if (!canServeDashboardPage(incoming)) {
        return jsonResponse({ error: 'Dashboard is only accessible from localhost' }, 403);
      }
      const queryToken = url.searchParams.get('token');
      if (queryToken && deps.isValidToken(queryToken)) {
        return new Response(null, {
          status: 302,
          headers: {
            Location: '/dashboard',
            'Set-Cookie': buildTokenCookieHeader(queryToken),
            'Cache-Control': 'no-store',
          },
        });
      }
      return (
        serveDashboardFile('index.html') ?? jsonResponse({ error: 'Dashboard asset not found' }, 404)
      );
    }

    if (method === 'GET' && pathname.startsWith('/dashboard/')) {
      if (!canServeDashboardPage(incoming)) {
        return jsonResponse({ error: 'Dashboard is only accessible from localhost' }, 403);
      }
      const rawPath = pathname.slice('/dashboard/'.length);
      const queryToken = url.searchParams.get('token');
      if (queryToken && deps.isValidToken(queryToken)) {
        const cleanLocation = rawPath ? `/dashboard/${rawPath}` : '/dashboard';
        return new Response(null, {
          status: 302,
          headers: {
            Location: cleanLocation,
            'Set-Cookie': buildTokenCookieHeader(queryToken),
            'Cache-Control': 'no-store',
          },
        });
      }
      const rel = rawPath || 'index.html';
      const asset = serveDashboardFile(rel);
      if (asset) {
        return asset;
      }
      if (!path.extname(rel)) {
        return (
          serveDashboardFile('index.html') ??
          jsonResponse({ error: 'Dashboard asset not found' }, 404)
        );
      }
      return jsonResponse({ error: 'Dashboard asset not found' }, 404);
    }

    if (method === 'GET' && pathname === '/api/auth/me') {
      return jsonResponse(
        {
          authorized: isAuthorizedDashboard(incoming, req),
          isLoopback: isLoopback(incoming),
          lanEnabled: deps.isLanEnabled(),
        },
        200
      );
    }

    if (method === 'POST' && pathname === '/api/auth/pair') {
      if (!canServeDashboardPage(incoming)) {
        return jsonResponse({ error: 'LAN access is disabled' }, 403);
      }
      const parsed = await parseJsonBody(req, PairAuthBodySchema);
      if (!parsed.ok) return parsed.response;
      if (!deps.isValidToken(parsed.value.token)) {
        return jsonResponse({ error: 'Invalid or revoked pairing token' }, 401);
      }
      return jsonResponse({ ok: true }, 200, {
        'Set-Cookie': buildTokenCookieHeader(parsed.value.token),
        'Cache-Control': 'no-store',
      });
    }

    if (method === 'POST' && pathname === '/api/auth/logout') {
      return jsonResponse({ ok: true }, 200, {
        'Set-Cookie': buildTokenCookieHeader('', 0),
        'Cache-Control': 'no-store',
      });
    }

    if (method === 'GET' && pathname === '/api/pairing') {
      if (!isLoopback(incoming)) {
        return jsonResponse(
          { error: 'Pairing administration is only accessible from localhost' },
          403
        );
      }
      return jsonResponse({ lan: deps.getLanInfo(), tokens: deps.listPairingTokens() }, 200);
    }

    if (method === 'POST' && pathname === '/api/pairing/lan') {
      if (!isLoopback(incoming)) {
        return jsonResponse(
          { error: 'Pairing administration is only accessible from localhost' },
          403
        );
      }
      const parsed = await parseJsonBody(req, LanToggleBodySchema);
      if (!parsed.ok) return parsed.response;
      deps.updateConfig({ lanEnabled: parsed.value.enabled });
      return jsonResponse({ ok: true, lan: deps.getLanInfo() }, 200);
    }

    if (method === 'POST' && pathname === '/api/pairing/tokens') {
      if (!isLoopback(incoming)) {
        return jsonResponse(
          { error: 'Pairing administration is only accessible from localhost' },
          403
        );
      }
      const parsed = await parseJsonBody(req, PairingTokenCreateBodySchema);
      if (!parsed.ok) return parsed.response;
      const created = deps.createPairingToken(parsed.value.label);
      const lan = deps.getLanInfo();
      const pairingUrls = lan.urls.map(
        (u) => `${u}?token=${encodeURIComponent(created.token)}`
      );
      return jsonResponse(
        {
          ok: true,
          token: created,
          summary: {
            id: created.id,
            label: created.label,
            createdAt: created.createdAt,
            lastUsedAt: created.lastUsedAt,
            tokenPrefix: created.token.slice(0, 6),
          },
          pairingUrls,
          localhostUrl: `http://127.0.0.1:${lan.port}/dashboard?token=${encodeURIComponent(created.token)}`,
        },
        200
      );
    }

    if (method === 'DELETE' && pathname.startsWith('/api/pairing/tokens/')) {
      if (!isLoopback(incoming)) {
        return jsonResponse(
          { error: 'Pairing administration is only accessible from localhost' },
          403
        );
      }
      const id = decodeURIComponent(pathname.slice('/api/pairing/tokens/'.length));
      if (!deps.revokePairingToken(id)) {
        return jsonResponse({ error: 'Token not found' }, 404);
      }
      return jsonResponse({ ok: true, id }, 200);
    }

    if (method === 'GET' && pathname === '/api/workspaces') {
      if (!isAuthorizedDashboard(incoming, req)) {
        return jsonResponse({ error: 'Unauthorized' }, 401);
      }
      return jsonResponse({ workspaces: deps.listKnownWorkspaces() }, 200);
    }

    if (method === 'POST' && pathname === '/api/workspaces') {
      if (!isAuthorizedDashboard(incoming, req)) {
        return jsonResponse({ error: 'Unauthorized' }, 401);
      }
      const parsed = await parseJsonBody(req, WorkspacePathBodySchema);
      if (!parsed.ok) return parsed.response;
      try {
        const workspace = deps.addKnownWorkspace(parsed.value.cwd);
        return jsonResponse({ ok: true, workspace }, 200);
      } catch (err) {
        return jsonResponse({ error: err instanceof Error ? err.message : String(err) }, 400);
      }
    }

    if (method === 'DELETE' && pathname === '/api/workspaces') {
      if (!isAuthorizedDashboard(incoming, req)) {
        return jsonResponse({ error: 'Unauthorized' }, 401);
      }
      const parsed = await parseJsonBody(req, WorkspacePathBodySchema);
      if (!parsed.ok) return parsed.response;
      return jsonResponse({ ok: true, removed: deps.removeKnownWorkspace(parsed.value.cwd) }, 200);
    }

    const sendMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/send$/);
    if (method === 'POST' && sendMatch) {
      if (!isAuthorizedDashboard(incoming, req)) {
        return jsonResponse({ error: 'Unauthorized' }, 401);
      }
      const id = decodeURIComponent(sendMatch[1]!).trim();
      if (!id) {
        return jsonResponse({ error: 'Session ID is required' }, 400);
      }
      const parsed = await parseJsonBody(req, SendSessionBodySchema);
      if (!parsed.ok) return parsed.response;
      try {
        const result = await deps.sendSession(id, {
          message: parsed.value.message,
          fromSessionId: parsed.value.fromSessionId,
          fromTitle: parsed.value.fromTitle,
          hop: parsed.value.hop,
          maxHops: parsed.value.maxHops,
          wait: parsed.value.wait,
        });
        return jsonResponse(result, 200);
      } catch (err) {
        if (err instanceof SendSessionError) {
          return jsonResponse({ error: err.message }, err.statusCode);
        }
        return jsonResponse({ error: err instanceof Error ? err.message : String(err) }, 500);
      }
    }

    const readMatch = pathname.match(/^\/api\/sessions\/([^/]+)$/);
    if (method === 'GET' && readMatch) {
      const fullParam = url.searchParams.get('full');
      const rawParam = url.searchParams.get('raw');
      if (
        (fullParam !== null && fullParam !== '1' && fullParam !== 'true') ||
        (rawParam !== null && rawParam !== '1' && rawParam !== 'true')
      ) {
        return jsonResponse({ error: 'Invalid query parameter' }, 400);
      }
      if (!isAuthorizedDashboard(incoming, req)) {
        return jsonResponse({ error: 'Unauthorized' }, 401);
      }
      const id = decodeURIComponent(readMatch[1]!).trim();
      if (!id) {
        return jsonResponse({ error: 'Session ID is required' }, 400);
      }
      const result = await deps.readSession(id, {
        full: fullParam === '1' || fullParam === 'true',
        raw: rawParam === '1' || rawParam === 'true',
      });
      if (!result) {
        return jsonResponse({ error: 'Session not found' }, 404);
      }
      return jsonResponse(result, 200);
    }

    if (method === 'GET' && pathname === '/api/dashboard') {
      if (!isAuthorizedDashboard(incoming, req)) {
        return jsonResponse({ error: 'Unauthorized' }, 401);
      }
      const rawRange = url.searchParams.get('range');
      if (rawRange !== null && rawRange !== 'day' && rawRange !== 'week' && rawRange !== 'month') {
        return jsonResponse({ error: 'Invalid range parameter' }, 400);
      }
      const range: DashboardUsageRange = rawRange ?? 'day';
      return jsonResponse(deps.getDashboardPayload(range), 200);
    }

    if (method === 'POST' && pathname === '/api/dashboard/focus') {
      if (!isAuthorizedDashboard(incoming, req)) {
        return jsonResponse({ error: 'Unauthorized' }, 401);
      }
      const parsed = await parseJsonBody(req, FocusBodySchema);
      if (!parsed.ok) return parsed.response;
      const delivered = deps.focusSession(
        parsed.value.workspaceKey,
        parsed.value.agentId,
        parsed.value.sessionId
      );
      return jsonResponse({ ok: true, delivered }, 200);
    }

    if (method === 'POST' && pathname === '/api/keepalive/session') {
      if (!isAuthorizedDashboard(incoming, req)) {
        return jsonResponse({ error: 'Unauthorized' }, 401);
      }
      const parsed = await parseJsonBody(req, SessionKeepaliveBodySchema);
      if (!parsed.ok) return parsed.response;
      deps.setSessionKeepaliveEnabled(
        parsed.value.workspaceKey,
        parsed.value.agentId,
        parsed.value.sessionId,
        parsed.value.enabled
      );
      return jsonResponse({ ok: true, enabled: parsed.value.enabled }, 200);
    }

    if (method === 'POST' && pathname === '/api/keepalive/pause') {
      if (!isAuthorizedDashboard(incoming, req)) {
        return jsonResponse({ error: 'Unauthorized' }, 401);
      }
      const parsed = await parseJsonBody(req, PauseBodySchema);
      if (!parsed.ok) return parsed.response;
      deps.setGlobalKeepalivePaused(parsed.value.paused);
      return jsonResponse({ ok: true, paused: parsed.value.paused }, 200);
    }

    if (method === 'POST' && pathname === '/api/keepalive/bulk') {
      if (!isAuthorizedDashboard(incoming, req)) {
        return jsonResponse({ error: 'Unauthorized' }, 401);
      }
      const parsed = await parseJsonBody(req, BulkBodySchema);
      if (!parsed.ok) return parsed.response;
      const updatedCount = deps.setAllSessionsKeepaliveEnabled(parsed.value.enabled);
      return jsonResponse({ ok: true, enabled: parsed.value.enabled, updatedCount }, 200);
    }

    if (method === 'PATCH' && pathname === '/api/dashboard/config') {
      if (!isAuthorizedDashboard(incoming, req)) {
        return jsonResponse({ error: 'Unauthorized' }, 401);
      }
      const parsed = await parseJsonBody(req, DashboardConfigPatchSchema);
      if (!parsed.ok) return parsed.response;
      const updated = deps.updateConfig({
        keepaliveAgents: parsed.value.keepaliveAgents ? [...parsed.value.keepaliveAgents] : undefined,
        keepaliveIntervalSeconds: parsed.value.keepaliveIntervalSeconds,
        keepaliveMaxDurationMinutes: parsed.value.keepaliveMaxDurationMinutes,
      });
      return jsonResponse(
        {
          ok: true,
          keepaliveConfig: {
            enabledAgents: updated.keepaliveAgents,
            intervalSeconds: updated.keepaliveIntervalSeconds,
            maxDurationMinutes: updated.keepaliveMaxDurationMinutes,
          },
        },
        200
      );
    }

    if (method === 'POST' && pathname === '/api/quotas/refresh') {
      if (!isAuthorizedDashboard(incoming, req)) {
        return jsonResponse({ error: 'Unauthorized' }, 401);
      }
      const quotas = await deps.refreshQuotas();
      return jsonResponse({ ok: true, quotas }, 200);
    }

    if (method === 'GET' && pathname === '/api/config') {
      if (!deps.isValidToken(extractBearer(req.headers.get('authorization')))) {
        return jsonResponse({ error: 'Unauthorized' }, 401);
      }
      return jsonResponse(deps.getConfig(), 200);
    }

    if (method === 'PATCH' && pathname === '/api/config') {
      if (!deps.isValidToken(extractBearer(req.headers.get('authorization')))) {
        return jsonResponse({ error: 'Unauthorized' }, 401);
      }
      let patch: Partial<DaemonConfigPayload>;
      try {
        patch = (await req.json()) as Partial<DaemonConfigPayload>;
      } catch {
        return jsonResponse({ error: 'Invalid JSON body' }, 400);
      }
      return jsonResponse(deps.updateConfig(patch), 200);
    }

    if (method === 'POST' && pathname === '/api/shutdown') {
      if (!deps.isValidToken(extractBearer(req.headers.get('authorization')))) {
        return jsonResponse({ error: 'Unauthorized' }, 401);
      }
      deps.requestShutdown();
      return jsonResponse({ ok: true }, 200);
    }

    return jsonResponse({ error: 'Not Found' }, 404);
  };

  const fetchImpl = async (request: Request, env: HonoBindings = {}): Promise<Response> => {
    try {
      return await handle(request, env);
    } catch (err) {
      return jsonResponse({ error: err instanceof Error ? err.message : String(err) }, 500);
    }
  };

  return {
    fetch: fetchImpl,
    request: async (input, init, env) => {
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
  };
}

/**
 * Adapts a Web-standard `fetch` handler to Node's `http.RequestListener`
 * without `@hono/node-server`.
 */
export function toNodeRequestListener(
  fetchHandler: (req: Request, env?: HonoBindings) => Promise<Response>
): http.RequestListener {
  return (incoming, outgoing) => {
    void (async () => {
      const host = incoming.headers.host ?? '127.0.0.1';
      const url = `http://${host}${incoming.url ?? '/'}`;
      const method = (incoming.method ?? 'GET').toUpperCase();
      const headers = new Headers();
      for (const [key, value] of Object.entries(incoming.headers)) {
        if (value === undefined) continue;
        if (Array.isArray(value)) {
          for (const v of value) headers.append(key, v);
        } else {
          headers.set(key, value);
        }
      }

      let body: Uint8Array | undefined;
      if (method !== 'GET' && method !== 'HEAD') {
        const chunks: Buffer[] = [];
        for await (const chunk of incoming) {
          chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
        }
        if (chunks.length > 0) {
          body = Buffer.concat(chunks);
        }
      }

      const webReq = new Request(url, {
        method,
        headers,
        ...(body ? { body } : {}),
      });

      const webRes = await fetchHandler(webReq, { incoming });
      outgoing.statusCode = webRes.status;
      webRes.headers.forEach((value, key) => {
        if (key.toLowerCase() === 'set-cookie') {
          outgoing.appendHeader(key, value);
        } else {
          outgoing.setHeader(key, value);
        }
      });
      const buf = Buffer.from(await webRes.arrayBuffer());
      outgoing.end(buf);
    })().catch((err) => {
      if (!outgoing.headersSent) {
        outgoing.statusCode = 500;
        outgoing.setHeader('Content-Type', 'application/json; charset=utf-8');
      }
      outgoing.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
    });
  };
}

export type DaemonAppType = ReturnType<typeof createDaemonHttpApp>;
