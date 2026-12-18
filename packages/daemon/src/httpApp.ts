import * as fs from 'node:fs';
import type * as http from 'node:http';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { zValidator } from '@hono/zod-validator';
import type {
  DaemonConfigPayload,
  DaemonHealthResponse,
  PairingTokenRecord,
  PairingTokenSummary,
} from '@vscode-chat/shared/daemonProtocol';
import type { AgentId, PersistedTurn } from '@vscode-chat/shared/protocol';
import { Hono } from 'hono';
import { z } from 'zod';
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

const agentIdSchema = z.enum(['agy', 'pi']);
const rangeQuerySchema = z.object({
  range: z.enum(['day', 'week', 'month']).optional(),
});
const focusBodySchema = z.object({
  workspaceKey: z.string().min(1),
  agentId: agentIdSchema,
  sessionId: z.string().trim().min(1),
});
const sessionKeepaliveBodySchema = z.object({
  workspaceKey: z.string().min(1),
  agentId: agentIdSchema,
  sessionId: z.string().min(1),
  enabled: z.boolean(),
});
const pauseBodySchema = z.object({
  paused: z.boolean(),
});
const sessionReadQuerySchema = z.object({
  full: z.enum(['1', 'true']).optional(),
  raw: z.enum(['1', 'true']).optional(),
});
const sendSessionBodySchema = z.object({
  message: z.string().min(1),
  fromSessionId: z.string().min(1).optional(),
  fromTitle: z.string().optional(),
  hop: z.number().int().min(1).optional(),
  maxHops: z.number().int().min(0).optional(),
  wait: z.boolean().optional(),
});
const bulkBodySchema = z.object({
  enabled: z.boolean(),
});
const dashboardConfigPatchSchema = z.object({
  keepaliveAgents: z.array(agentIdSchema).optional(),
  keepaliveIntervalSeconds: z.number().finite().optional(),
  keepaliveMaxDurationMinutes: z.number().finite().optional(),
});
const lanToggleBodySchema = z.object({
  enabled: z.boolean(),
});
const pairingTokenCreateBodySchema = z.object({
  label: z.string().trim().max(40).optional(),
});
const pairAuthBodySchema = z.object({
  token: z.string().trim().min(1),
});
const workspacePathBodySchema = z.object({
  cwd: z.string().trim().min(1),
});

const TOKEN_COOKIE_NAME = 'dune_token';
const TOKEN_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

function extractBearer(authHeader: string | undefined): string | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  return authHeader.slice('Bearer '.length).trim();
}

function extractCookieToken(cookieHeader: string | undefined): string | null {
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

export function createDaemonHttpApp(deps: DaemonHttpDeps) {
  const isLoopback = (incoming: http.IncomingMessage | undefined) =>
    deps.isLoopbackAddress(incoming?.socket?.remoteAddress);

  const isAuthorizedDashboard = (
    incoming: http.IncomingMessage | undefined,
    auth: string | undefined,
    cookieHeader?: string
  ) => {
    if (isLoopback(incoming)) {
      return true;
    }
    if (!deps.isLanEnabled()) {
      return false;
    }
    const candidate = extractBearer(auth) ?? extractCookieToken(cookieHeader);
    return deps.isValidToken(candidate);
  };

  const canServeDashboardPage = (incoming: http.IncomingMessage | undefined) =>
    isLoopback(incoming) || deps.isLanEnabled();

  const serveDashboardFile = (relPath: string) => {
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

  const app = new Hono<{ Bindings: HonoBindings }>()
    .onError((err, c) => {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
    })
    .notFound((c) => c.json({ error: 'Not Found' }, 404))
    .get('/health', (c) => c.json(deps.getHealth(), 200))
    .get('/dashboard', (c) => {
      if (!canServeDashboardPage(c.env.incoming)) {
        return c.json({ error: 'Dashboard is only accessible from localhost' }, 403);
      }
      const queryToken = c.req.query('token');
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
      return serveDashboardFile('index.html') ?? c.json({ error: 'Dashboard asset not found' }, 404);
    })
    .get('/dashboard/*', (c) => {
      if (!canServeDashboardPage(c.env.incoming)) {
        return c.json({ error: 'Dashboard is only accessible from localhost' }, 403);
      }
      const rawPath = c.req.path.slice('/dashboard/'.length);
      const queryToken = c.req.query('token');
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
      // SPA fallback for client-side routes without a file extension
      if (!path.extname(rel)) {
        return serveDashboardFile('index.html') ?? c.json({ error: 'Dashboard asset not found' }, 404);
      }
      return c.json({ error: 'Dashboard asset not found' }, 404);
    })
    .get('/api/auth/me', (c) => {
      const loopback = isLoopback(c.env.incoming);
      const lanEnabled = deps.isLanEnabled();
      const authorized = isAuthorizedDashboard(
        c.env.incoming,
        c.req.header('authorization'),
        c.req.header('cookie')
      );
      return c.json({ authorized, isLoopback: loopback, lanEnabled }, 200);
    })
    .post('/api/auth/pair', zValidator('json', pairAuthBodySchema), (c) => {
      if (!canServeDashboardPage(c.env.incoming)) {
        return c.json({ error: 'LAN access is disabled' }, 403);
      }
      const { token } = c.req.valid('json');
      if (!deps.isValidToken(token)) {
        return c.json({ error: 'Invalid or revoked pairing token' }, 401);
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Set-Cookie': buildTokenCookieHeader(token),
          'Cache-Control': 'no-store',
        },
      });
    })
    .post('/api/auth/logout', () => {
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Set-Cookie': buildTokenCookieHeader('', 0),
          'Cache-Control': 'no-store',
        },
      });
    })
    .get('/api/pairing', (c) => {
      if (!isLoopback(c.env.incoming)) {
        return c.json({ error: 'Pairing administration is only accessible from localhost' }, 403);
      }
      return c.json(
        {
          lan: deps.getLanInfo(),
          tokens: deps.listPairingTokens(),
        },
        200
      );
    })
    .post(
      '/api/pairing/lan',
      (c, next) => {
        if (!isLoopback(c.env.incoming)) {
          return c.json({ error: 'Pairing administration is only accessible from localhost' }, 403);
        }
        return next();
      },
      zValidator('json', lanToggleBodySchema),
      (c) => {
        const { enabled } = c.req.valid('json');
        deps.updateConfig({ lanEnabled: enabled });
        return c.json({ ok: true, lan: deps.getLanInfo() }, 200);
      }
    )
    .post(
      '/api/pairing/tokens',
      (c, next) => {
        if (!isLoopback(c.env.incoming)) {
          return c.json({ error: 'Pairing administration is only accessible from localhost' }, 403);
        }
        return next();
      },
      zValidator('json', pairingTokenCreateBodySchema),
      (c) => {
        const { label } = c.req.valid('json');
        const created = deps.createPairingToken(label);
        const lan = deps.getLanInfo();
        const pairingUrls = lan.urls.map(
          (url) => `${url}?token=${encodeURIComponent(created.token)}`
        );
        return c.json(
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
    )
    .delete('/api/pairing/tokens/:id', (c) => {
      if (!isLoopback(c.env.incoming)) {
        return c.json({ error: 'Pairing administration is only accessible from localhost' }, 403);
      }
      const id = c.req.param('id');
      const removed = deps.revokePairingToken(id);
      if (!removed) {
        return c.json({ error: 'Token not found' }, 404);
      }
      return c.json({ ok: true, id }, 200);
    })
    .get('/api/workspaces', (c) => {
      if (
        !isAuthorizedDashboard(
          c.env.incoming,
          c.req.header('authorization'),
          c.req.header('cookie')
        )
      ) {
        return c.json({ error: 'Unauthorized' }, 401);
      }
      return c.json({ workspaces: deps.listKnownWorkspaces() }, 200);
    })
    .get(
      '/api/sessions/:id',
      zValidator('query', sessionReadQuerySchema),
      async (c) => {
        if (
          !isAuthorizedDashboard(
            c.env.incoming,
            c.req.header('authorization'),
            c.req.header('cookie')
          )
        ) {
          return c.json({ error: 'Unauthorized' }, 401);
        }
        const id = c.req.param('id').trim();
        if (!id) {
          return c.json({ error: 'Session ID is required' }, 400);
        }
        const query = c.req.valid('query');
        const full = query.full === '1' || query.full === 'true';
        const raw = query.raw === '1' || query.raw === 'true';
        const result = await deps.readSession(id, { full, raw });
        if (!result) {
          return c.json({ error: 'Session not found' }, 404);
        }
        return c.json(result, 200);
      }
    )
    .post(
      '/api/sessions/:id/send',
      async (c, next) => {
        if (
          !isAuthorizedDashboard(
            c.env.incoming,
            c.req.header('authorization'),
            c.req.header('cookie')
          )
        ) {
          return c.json({ error: 'Unauthorized' }, 401);
        }
        await next();
      },
      zValidator('json', sendSessionBodySchema),
      async (c) => {
        const id = c.req.param('id').trim();
        if (!id) {
          return c.json({ error: 'Session ID is required' }, 400);
        }
        const body = c.req.valid('json');
        try {
          const result = await deps.sendSession(id, {
            message: body.message,
            fromSessionId: body.fromSessionId,
            fromTitle: body.fromTitle,
            hop: body.hop,
            maxHops: body.maxHops,
            wait: body.wait,
          });
          return c.json(result, 200);
        } catch (err) {
          if (err instanceof SendSessionError) {
            return c.json({ error: err.message }, err.statusCode);
          }
          return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
        }
      }
    )
    .post(
      '/api/workspaces',
      async (c, next) => {
        if (
          !isAuthorizedDashboard(
            c.env.incoming,
            c.req.header('authorization'),
            c.req.header('cookie')
          )
        ) {
          return c.json({ error: 'Unauthorized' }, 401);
        }
        await next();
      },
      zValidator('json', workspacePathBodySchema),
      (c) => {
        const { cwd } = c.req.valid('json');
        try {
          const workspace = deps.addKnownWorkspace(cwd);
          return c.json({ ok: true, workspace }, 200);
        } catch (err) {
          return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
        }
      }
    )
    .delete(
      '/api/workspaces',
      async (c, next) => {
        if (
          !isAuthorizedDashboard(
            c.env.incoming,
            c.req.header('authorization'),
            c.req.header('cookie')
          )
        ) {
          return c.json({ error: 'Unauthorized' }, 401);
        }
        await next();
      },
      zValidator('json', workspacePathBodySchema),
      (c) => {
        const { cwd } = c.req.valid('json');
        const removed = deps.removeKnownWorkspace(cwd);
        return c.json({ ok: true, removed }, 200);
      }
    )
    .get(
      '/api/dashboard',
      async (c, next) => {
        if (
          !isAuthorizedDashboard(
            c.env.incoming,
            c.req.header('authorization'),
            c.req.header('cookie')
          )
        ) {
          return c.json({ error: 'Unauthorized' }, 401);
        }
        await next();
      },
      zValidator('query', rangeQuerySchema),
      (c) => {
        const range: DashboardUsageRange = c.req.valid('query').range ?? 'day';
        return c.json(deps.getDashboardPayload(range), 200);
      }
    )
    .post(
      '/api/dashboard/focus',
      async (c, next) => {
        if (
          !isAuthorizedDashboard(
            c.env.incoming,
            c.req.header('authorization'),
            c.req.header('cookie')
          )
        ) {
          return c.json({ error: 'Unauthorized' }, 401);
        }
        await next();
      },
      zValidator('json', focusBodySchema),
      (c) => {
        const { workspaceKey, agentId, sessionId } = c.req.valid('json');
        const delivered = deps.focusSession(workspaceKey, agentId, sessionId);
        return c.json({ ok: true, delivered }, 200);
      }
    )
    .post(
      '/api/keepalive/session',
      async (c, next) => {
        if (
          !isAuthorizedDashboard(
            c.env.incoming,
            c.req.header('authorization'),
            c.req.header('cookie')
          )
        ) {
          return c.json({ error: 'Unauthorized' }, 401);
        }
        await next();
      },
      zValidator('json', sessionKeepaliveBodySchema),
      (c) => {
        const { workspaceKey, agentId, sessionId, enabled } = c.req.valid('json');
        deps.setSessionKeepaliveEnabled(workspaceKey, agentId, sessionId, enabled);
        return c.json({ ok: true, enabled }, 200);
      }
    )
    .post(
      '/api/keepalive/pause',
      async (c, next) => {
        if (
          !isAuthorizedDashboard(
            c.env.incoming,
            c.req.header('authorization'),
            c.req.header('cookie')
          )
        ) {
          return c.json({ error: 'Unauthorized' }, 401);
        }
        await next();
      },
      zValidator('json', pauseBodySchema),
      (c) => {
        const { paused } = c.req.valid('json');
        deps.setGlobalKeepalivePaused(paused);
        return c.json({ ok: true, paused }, 200);
      }
    )
    .post(
      '/api/keepalive/bulk',
      async (c, next) => {
        if (
          !isAuthorizedDashboard(
            c.env.incoming,
            c.req.header('authorization'),
            c.req.header('cookie')
          )
        ) {
          return c.json({ error: 'Unauthorized' }, 401);
        }
        await next();
      },
      zValidator('json', bulkBodySchema),
      (c) => {
        const { enabled } = c.req.valid('json');
        const updatedCount = deps.setAllSessionsKeepaliveEnabled(enabled);
        return c.json({ ok: true, enabled, updatedCount }, 200);
      }
    )
    .patch(
      '/api/dashboard/config',
      async (c, next) => {
        if (
          !isAuthorizedDashboard(
            c.env.incoming,
            c.req.header('authorization'),
            c.req.header('cookie')
          )
        ) {
          return c.json({ error: 'Unauthorized' }, 401);
        }
        await next();
      },
      zValidator('json', dashboardConfigPatchSchema),
      (c) => {
        const patch = c.req.valid('json');
        const updated = deps.updateConfig(patch);
        return c.json(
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
    )
    .post(
      '/api/quotas/refresh',
      async (c, next) => {
        if (
          !isAuthorizedDashboard(
            c.env.incoming,
            c.req.header('authorization'),
            c.req.header('cookie')
          )
        ) {
          return c.json({ error: 'Unauthorized' }, 401);
        }
        await next();
      },
      async (c) => {
        const quotas = await deps.refreshQuotas();
        return c.json({ ok: true, quotas }, 200);
      }
    )
    .get('/api/config', (c) => {
      if (!deps.isValidToken(extractBearer(c.req.header('authorization')))) {
        return c.json({ error: 'Unauthorized' }, 401);
      }
      return c.json(deps.getConfig(), 200);
    })
    .patch('/api/config', async (c) => {
      if (!deps.isValidToken(extractBearer(c.req.header('authorization')))) {
        return c.json({ error: 'Unauthorized' }, 401);
      }
      const patch = (await c.req.json()) as Partial<DaemonConfigPayload>;
      const updated = deps.updateConfig(patch);
      return c.json(updated, 200);
    })
    .post('/api/shutdown', (c) => {
      if (!deps.isValidToken(extractBearer(c.req.header('authorization')))) {
        return c.json({ error: 'Unauthorized' }, 401);
      }
      deps.requestShutdown();
      return c.json({ ok: true }, 200);
    });

  return app;
}

export type DaemonAppType = ReturnType<typeof createDaemonHttpApp>;
