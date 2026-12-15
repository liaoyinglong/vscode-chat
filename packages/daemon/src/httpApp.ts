import * as fs from 'node:fs';
import type * as http from 'node:http';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { zValidator } from '@hono/zod-validator';
import type {
  DaemonConfigPayload,
  DaemonHealthResponse,
} from '@vscode-chat/shared/daemonProtocol';
import type { AgentId } from '@vscode-chat/shared/protocol';
import { Hono } from 'hono';
import { z } from 'zod';
import type { DaemonConfig } from './config.js';
import type { DashboardUsageRange } from './sqliteStore.js';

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
  const builtNextToServer = path.join(moduleDir, 'dashboard');
  if (fs.existsSync(path.join(builtNextToServer, 'index.html'))) {
    return builtNextToServer;
  }
  return path.join(moduleDir, '..', 'dist', 'dashboard');
}

export interface HonoBindings {
  incoming?: http.IncomingMessage;
}

export interface DaemonHttpDeps {
  isLoopbackAddress: (remoteAddress?: string) => boolean;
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
  refreshQuotas: () => Promise<unknown>;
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
const bulkBodySchema = z.object({
  enabled: z.boolean(),
});
const dashboardConfigPatchSchema = z.object({
  keepaliveAgents: z.array(agentIdSchema).optional(),
  keepaliveIntervalSeconds: z.number().finite().optional(),
  keepaliveMaxDurationMinutes: z.number().finite().optional(),
});

function extractBearer(authHeader: string | undefined): string | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  return authHeader.slice('Bearer '.length).trim();
}

export function createDaemonHttpApp(deps: DaemonHttpDeps) {
  const isLoopback = (incoming: http.IncomingMessage | undefined) =>
    deps.isLoopbackAddress(incoming?.socket?.remoteAddress);

  const isAuthorizedDashboard = (incoming: http.IncomingMessage | undefined, auth: string | undefined) =>
    isLoopback(incoming) || deps.isValidToken(extractBearer(auth));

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
      if (!isLoopback(c.env.incoming)) {
        return c.json({ error: 'Dashboard is only accessible from localhost' }, 403);
      }
      return serveDashboardFile('index.html') ?? c.json({ error: 'Dashboard asset not found' }, 404);
    })
    .get('/dashboard/*', (c) => {
      if (!isLoopback(c.env.incoming)) {
        return c.json({ error: 'Dashboard is only accessible from localhost' }, 403);
      }
      const rawPath = c.req.path.slice('/dashboard/'.length);
      const rel = rawPath || 'index.html';
      return serveDashboardFile(rel) ?? c.json({ error: 'Dashboard asset not found' }, 404);
    })
    .get(
      '/api/dashboard',
      async (c, next) => {
        if (!isAuthorizedDashboard(c.env.incoming, c.req.header('authorization'))) {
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
        if (!isAuthorizedDashboard(c.env.incoming, c.req.header('authorization'))) {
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
        if (!isAuthorizedDashboard(c.env.incoming, c.req.header('authorization'))) {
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
        if (!isAuthorizedDashboard(c.env.incoming, c.req.header('authorization'))) {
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
        if (!isAuthorizedDashboard(c.env.incoming, c.req.header('authorization'))) {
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
        if (!isAuthorizedDashboard(c.env.incoming, c.req.header('authorization'))) {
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
        if (!isAuthorizedDashboard(c.env.incoming, c.req.header('authorization'))) {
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
