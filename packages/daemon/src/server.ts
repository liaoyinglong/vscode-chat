import * as crypto from 'node:crypto';
import * as http from 'node:http';
import type { ContentBlock } from '@agentclientprotocol/sdk';
import type {
  DaemonBroadcastEvent,
  DaemonClientMessage,
  DaemonConfigPayload,
  DaemonHealthResponse,
  DaemonRpcMethod,
  DaemonRpcRequestMap,
  DaemonRpcResponseMap,
  DaemonServerMessage,
} from '@vscode-chat/shared/daemonProtocol';
import type { AgentId } from '@vscode-chat/shared/protocol';
import { WebSocket, WebSocketServer } from 'ws';
import {
  type DaemonConfig,
  loadDaemonConfig,
  normalizeWorkspacePath,
  saveDaemonConfig,
} from './config.js';
import { renderDashboardHtml } from './dashboard.js';
import { formatKeepalivePrompt, type OpenSessionDescriptor } from './keepalive.js';
import { type DashboardUsageRange, resolveUsageRange } from './sqliteStore.js';
import { DaemonQuotaCache } from './usageService.js';
import { type WorkspaceRuntime, WorkspaceRuntimeManager } from './workspaceRuntime.js';

export const DAEMON_VERSION = '0.1.0';
export const DEFAULT_DAEMON_PORT = 53827;
const KEEPALIVE_TICK_MS = 10_000;

interface PanelSubscription {
  clientPanelId: string;
  workspaceKey: string;
  cwd: string;
  agentId: AgentId;
  sessionId: string | null;
  unreadCount: number;
}

export interface DaemonServerOptions {
  host?: string;
  port?: number;
  token?: string;
  homeDir?: string;
  log?: (msg: string) => void;
  onShutdownRequested?: () => void;
}

export interface StartedDaemonInfo {
  host: string;
  port: number;
  token: string;
}

export class DaemonServer {
  private readonly host: string;
  private readonly requestedPort: number;
  private readonly token: string;
  private readonly homeDir?: string;
  private readonly log: (msg: string) => void;
  private readonly onShutdownRequested?: () => void;
  private readonly startedAt = Date.now();

  private config: DaemonConfig;
  private readonly quotaCache: DaemonQuotaCache;
  private readonly workspaceManager: WorkspaceRuntimeManager;
  private readonly httpServer: http.Server;
  private readonly wss: WebSocketServer;
  private readonly clientSubs = new Map<WebSocket, Map<string, PanelSubscription>>();
  private keepaliveTimer: NodeJS.Timeout | null = null;
  private actualPort = 0;
  private closed = false;

  constructor(options: DaemonServerOptions = {}) {
    this.host = options.host ?? '127.0.0.1';
    this.requestedPort = options.port ?? DEFAULT_DAEMON_PORT;
    this.token = options.token ?? crypto.randomBytes(24).toString('hex');
    this.homeDir = options.homeDir;
    this.log = options.log ?? (() => {});
    this.onShutdownRequested = options.onShutdownRequested;
    this.config = loadDaemonConfig(this.homeDir);
    this.quotaCache = new DaemonQuotaCache({
      getAgyCommand: () => this.config.agyCommand,
      onUpdated: (quotas) => {
        this.broadcastToAllClients('agy', {
          type: 'daemon/quotaUpdated',
          payload: { quotas },
        });
      },
    });

    this.workspaceManager = new WorkspaceRuntimeManager({
      homeDir: this.homeDir,
      getConfig: () => this.config,
      log: this.log,
      onEvent: ({ workspaceKey, agentId, event }) => {
        this.broadcastToWorkspace(workspaceKey, agentId, event);
        if (event.type === 'acp/turnFinished') {
          const ws = this.findWorkspaceByKey(workspaceKey);
          if (ws) {
            this.broadcastToWorkspace(workspaceKey, agentId, {
              type: 'daemon/sessionsUpdated',
              payload: { sessions: ws.getRuntime(agentId).store.getSessions() },
            });
            const status = ws.getKeepaliveStatus(agentId, event.payload.sessionId);
            if (status) {
              this.broadcastToWorkspace(workspaceKey, agentId, {
                type: 'daemon/keepaliveStatus',
                payload: { sessionId: event.payload.sessionId, status },
              });
            }
          }
          if (agentId === 'agy') {
            void this.quotaCache.getAll({ force: true, cwd: ws?.cwd });
          }
        }
      },
    });

    this.httpServer = http.createServer((req, res) => {
      void this.handleHttpRequest(req, res);
    });

    this.wss = new WebSocketServer({ noServer: true });
    this.httpServer.on('upgrade', (req, socket, head) => {
      const url = new URL(req.url ?? '/', `http://${this.host}`);
      if (url.pathname !== '/ws') {
        socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
        socket.destroy();
        return;
      }
      const token = url.searchParams.get('token') ?? this.extractBearerToken(req);
      if (!this.isValidToken(token)) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }
      this.wss.handleUpgrade(req, socket, head, (ws) => {
        this.handleWsConnection(ws);
      });
    });
  }

  public get address(): StartedDaemonInfo {
    return {
      host: this.host,
      port: this.actualPort,
      token: this.token,
    };
  }

  public async start(): Promise<StartedDaemonInfo> {
    try {
      await this.listenOnPort(this.requestedPort);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (this.requestedPort > 0 && code === 'EADDRINUSE') {
        this.log(
          `Port ${this.requestedPort} is already in use; falling back to an ephemeral port`
        );
        await this.listenOnPort(0);
      } else {
        throw err;
      }
    }

    this.keepaliveTimer = setInterval(() => {
      void this.runKeepaliveTick();
    }, KEEPALIVE_TICK_MS);
    this.keepaliveTimer.unref?.();

    this.log(`Daemon listening on http://${this.host}:${this.actualPort}`);
    return this.address;
  }

  private async listenOnPort(port: number): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      const onError = (err: Error) => {
        this.httpServer.off('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        this.httpServer.off('error', onError);
        const addr = this.httpServer.address();
        if (addr && typeof addr === 'object') {
          this.actualPort = addr.port;
        }
        resolve();
      };
      this.httpServer.once('error', onError);
      this.httpServer.once('listening', onListening);
      this.httpServer.listen(port, this.host);
    });
  }

  public async close(): Promise<void> {
    if (this.closed) {
      return;
    }
    this.closed = true;
    if (this.keepaliveTimer) {
      clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = null;
    }
    for (const ws of this.clientSubs.keys()) {
      try {
        ws.close(1001, 'Daemon shutting down');
      } catch {
        // ignore
      }
    }
    this.clientSubs.clear();
    this.workspaceManager.disposeAll();
    await new Promise<void>((resolve) => {
      this.wss.close(() => {
        this.httpServer.close(() => resolve());
      });
    });
  }

  public getActiveSubscriberCount(workspaceKey: string, agentId: AgentId, sessionId: string): number {
    let count = 0;
    for (const panels of this.clientSubs.values()) {
      for (const sub of panels.values()) {
        if (
          sub.workspaceKey === workspaceKey &&
          sub.agentId === agentId &&
          sub.sessionId === sessionId
        ) {
          count += 1;
        }
      }
    }
    return count;
  }

  private extractBearerToken(req: http.IncomingMessage): string | null {
    const header = req.headers.authorization;
    if (!header) {
      return null;
    }
    const match = /^Bearer\s+(.+)$/i.exec(header.trim());
    return match ? match[1] : null;
  }

  private isValidToken(candidate: string | null): boolean {
    if (!candidate || candidate.length !== this.token.length) {
      return false;
    }
    return crypto.timingSafeEqual(Buffer.from(candidate), Buffer.from(this.token));
  }

  private writeJson(res: http.ServerResponse, status: number, body: unknown): void {
    const payload = JSON.stringify(body);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(payload),
    });
    res.end(payload);
  }

  private async readJsonBody(req: http.IncomingMessage): Promise<unknown> {
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > 1024 * 1024) {
        throw new Error('Request body too large');
      }
      chunks.push(buf);
    }
    if (chunks.length === 0) {
      return {};
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }

  private async handleHttpRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const method = req.method ?? 'GET';
    const url = new URL(req.url ?? '/', `http://${this.host}`);

    if (method === 'GET' && url.pathname === '/health') {
      let totalSubs = 0;
      for (const panels of this.clientSubs.values()) {
        totalSubs += panels.size;
      }
      const health: DaemonHealthResponse = {
        ok: true,
        pid: process.pid,
        version: DAEMON_VERSION,
        uptimeMs: Date.now() - this.startedAt,
        workspaces: this.workspaceManager.list().map((w) => w.workspaceKey),
        activeClients: this.clientSubs.size,
        activeSubscriptions: totalSubs,
      };
      this.writeJson(res, 200, health);
      return;
    }

    const isLoopback = this.isLoopbackAddress(req.socket.remoteAddress);

    if (method === 'GET' && url.pathname === '/dashboard') {
      if (!isLoopback) {
        this.writeJson(res, 403, { error: 'Dashboard is only accessible from localhost' });
        return;
      }
      const html = renderDashboardHtml();
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Length': Buffer.byteLength(html),
      });
      res.end(html);
      return;
    }

    if (method === 'GET' && url.pathname === '/api/dashboard') {
      if (!isLoopback && !this.isValidToken(this.extractBearerToken(req))) {
        this.writeJson(res, 401, { error: 'Unauthorized' });
        return;
      }
      const rawRange = url.searchParams.get('range');
      const range: DashboardUsageRange =
        rawRange === 'week' || rawRange === 'month' ? rawRange : 'day';
      this.writeJson(res, 200, this.buildDashboardPayload(range));
      return;
    }

    if (method === 'POST' && url.pathname === '/api/dashboard/focus') {
      if (!isLoopback && !this.isValidToken(this.extractBearerToken(req))) {
        this.writeJson(res, 401, { error: 'Unauthorized' });
        return;
      }
      try {
        const body = (await this.readJsonBody(req)) as {
          workspaceKey?: unknown;
          agentId?: unknown;
          sessionId?: unknown;
        };
        if (
          typeof body.workspaceKey !== 'string' ||
          (body.agentId !== 'agy' && body.agentId !== 'pi') ||
          typeof body.sessionId !== 'string' ||
          !body.sessionId.trim()
        ) {
          this.writeJson(res, 400, {
            error: 'Invalid payload: expected workspaceKey, agentId, sessionId',
          });
          return;
        }
        const normalizedWorkspace = normalizeWorkspacePath(body.workspaceKey);
        const delivered = this.broadcastToWorkspace(normalizedWorkspace, body.agentId, {
          type: 'daemon/focusSession',
          payload: {
            agentId: body.agentId,
            sessionId: body.sessionId.trim(),
          },
        });
        this.writeJson(res, 200, { ok: true, delivered });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.writeJson(res, 500, { error: message });
      }
      return;
    }

    if (method === 'POST' && url.pathname === '/api/keepalive/session') {
      if (!isLoopback && !this.isValidToken(this.extractBearerToken(req))) {
        this.writeJson(res, 401, { error: 'Unauthorized' });
        return;
      }
      try {
        const body = (await this.readJsonBody(req)) as {
          workspaceKey?: unknown;
          agentId?: unknown;
          sessionId?: unknown;
          enabled?: unknown;
        };
        if (
          typeof body.workspaceKey !== 'string' ||
          !body.workspaceKey ||
          (body.agentId !== 'agy' && body.agentId !== 'pi') ||
          typeof body.sessionId !== 'string' ||
          !body.sessionId ||
          typeof body.enabled !== 'boolean'
        ) {
          this.writeJson(res, 400, {
            error: 'Invalid payload: expected workspaceKey, agentId, sessionId, enabled',
          });
          return;
        }
        const applied = this.workspaceManager.setSessionKeepaliveEnabled(
          body.workspaceKey,
          body.agentId,
          body.sessionId,
          body.enabled
        );
        if (applied) {
          const ws = this.findWorkspaceByKey(body.workspaceKey);
          const status = ws?.getKeepaliveStatus(body.agentId, body.sessionId) ?? null;
          if (status) {
            this.broadcastToWorkspace(body.workspaceKey, body.agentId, {
              type: 'daemon/keepaliveStatus',
              payload: { sessionId: body.sessionId, status },
            });
          }
        }
        this.writeJson(res, 200, { ok: true, enabled: body.enabled });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.writeJson(res, 500, { error: message });
      }
      return;
    }

    if (method === 'POST' && url.pathname === '/api/keepalive/pause') {
      if (!isLoopback && !this.isValidToken(this.extractBearerToken(req))) {
        this.writeJson(res, 401, { error: 'Unauthorized' });
        return;
      }
      try {
        const body = (await this.readJsonBody(req)) as { paused?: unknown };
        if (typeof body.paused !== 'boolean') {
          this.writeJson(res, 400, { error: 'Invalid payload: expected paused (boolean)' });
          return;
        }
        this.workspaceManager.setGlobalKeepalivePaused(body.paused);
        for (const ws of this.workspaceManager.list()) {
          this.broadcastKeepaliveStatusesForWorkspace(ws);
        }
        this.writeJson(res, 200, { ok: true, paused: body.paused });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.writeJson(res, 500, { error: message });
      }
      return;
    }

    if (method === 'POST' && url.pathname === '/api/keepalive/bulk') {
      if (!isLoopback && !this.isValidToken(this.extractBearerToken(req))) {
        this.writeJson(res, 401, { error: 'Unauthorized' });
        return;
      }
      try {
        const body = (await this.readJsonBody(req)) as { enabled?: unknown };
        if (typeof body.enabled !== 'boolean') {
          this.writeJson(res, 400, { error: 'Invalid payload: expected enabled (boolean)' });
          return;
        }
        const updatedCount = this.workspaceManager.setAllSessionsKeepaliveEnabled(body.enabled);
        for (const ws of this.workspaceManager.list()) {
          this.broadcastKeepaliveStatusesForWorkspace(ws);
        }
        this.writeJson(res, 200, { ok: true, enabled: body.enabled, updatedCount });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.writeJson(res, 500, { error: message });
      }
      return;
    }

    if (method === 'PATCH' && url.pathname === '/api/dashboard/config') {
      if (!isLoopback && !this.isValidToken(this.extractBearerToken(req))) {
        this.writeJson(res, 401, { error: 'Unauthorized' });
        return;
      }
      try {
        const body = (await this.readJsonBody(req)) as {
          keepaliveAgents?: unknown;
          keepaliveIntervalSeconds?: unknown;
          keepaliveMaxDurationMinutes?: unknown;
        };
        const patch: Partial<DaemonConfigPayload> = {};
        if (Array.isArray(body.keepaliveAgents)) {
          patch.keepaliveAgents = body.keepaliveAgents.filter(
            (a): a is AgentId => a === 'agy' || a === 'pi'
          );
        }
        if (typeof body.keepaliveIntervalSeconds === 'number' && Number.isFinite(body.keepaliveIntervalSeconds)) {
          patch.keepaliveIntervalSeconds = body.keepaliveIntervalSeconds;
        }
        if (
          typeof body.keepaliveMaxDurationMinutes === 'number' &&
          Number.isFinite(body.keepaliveMaxDurationMinutes)
        ) {
          patch.keepaliveMaxDurationMinutes = body.keepaliveMaxDurationMinutes;
        }
        const updated = this.updateConfig(patch);
        for (const ws of this.workspaceManager.list()) {
          this.broadcastKeepaliveStatusesForWorkspace(ws);
        }
        this.writeJson(res, 200, {
          ok: true,
          keepaliveConfig: {
            enabledAgents: updated.keepaliveAgents,
            intervalSeconds: updated.keepaliveIntervalSeconds,
            maxDurationMinutes: updated.keepaliveMaxDurationMinutes,
          },
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.writeJson(res, 500, { error: message });
      }
      return;
    }

    if (method === 'POST' && url.pathname === '/api/quotas/refresh') {
      if (!isLoopback && !this.isValidToken(this.extractBearerToken(req))) {
        this.writeJson(res, 401, { error: 'Unauthorized' });
        return;
      }
      try {
        const quotas = await this.quotaCache.getAll({ force: true });
        this.writeJson(res, 200, { ok: true, quotas });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.writeJson(res, 500, { error: message });
      }
      return;
    }

    if (!this.isValidToken(this.extractBearerToken(req))) {
      this.writeJson(res, 401, { error: 'Unauthorized' });
      return;
    }

    try {
      if (method === 'GET' && url.pathname === '/api/config') {
        this.writeJson(res, 200, this.config);
        return;
      }

      if (method === 'PATCH' && url.pathname === '/api/config') {
        const patch = (await this.readJsonBody(req)) as Partial<DaemonConfigPayload>;
        const updated = this.updateConfig(patch);
        this.writeJson(res, 200, updated);
        return;
      }

      if (method === 'POST' && url.pathname === '/api/shutdown') {
        this.writeJson(res, 200, { ok: true });
        setImmediate(() => {
          this.onShutdownRequested?.();
          void this.close();
        });
        return;
      }

      this.writeJson(res, 404, { error: 'Not Found' });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.writeJson(res, 500, { error: message });
    }
  }

  private isLoopbackAddress(remoteAddress?: string): boolean {
    if (!remoteAddress) {
      return false;
    }
    return (
      remoteAddress === '127.0.0.1' ||
      remoteAddress === '::1' ||
      remoteAddress === '::ffff:127.0.0.1'
    );
  }

  private buildDashboardPayload(range: DashboardUsageRange = 'day') {
    const resolved = resolveUsageRange(range);
    const todayUsage = this.workspaceManager.getDailyUsageSummary();
    const usageHistory = this.workspaceManager.getDailyUsageHistory(14);
    const todaySessionRows = this.workspaceManager.getDailyUsageBySession(todayUsage.date);
    const todayUsageMap = new Map<string, { inputTokens: number; outputTokens: number; cacheReadTokens: number }>();
    for (const row of todaySessionRows) {
      todayUsageMap.set(`${row.workspaceKey}:${row.agentId}:${row.sessionId}`, {
        inputTokens: row.inputTokens,
        outputTokens: row.outputTokens,
        cacheReadTokens: row.cacheReadTokens,
      });
    }

    const periodUsage =
      range === 'day'
        ? {
            startDate: todayUsage.date,
            endDate: todayUsage.date,
            inputTokens: todayUsage.inputTokens,
            outputTokens: todayUsage.outputTokens,
            cacheReadTokens: todayUsage.cacheReadTokens,
          }
        : this.workspaceManager.getUsageSummaryByRange(resolved.startDate, resolved.endDate);
    const periodSeries =
      range === 'day'
        ? usageHistory
        : this.workspaceManager.getDailyUsageSeriesByRange(resolved.seriesStartDate, resolved.seriesEndDate);
    const periodSessionRows =
      range === 'day'
        ? todaySessionRows.map((row) => ({
            ...row,
            startDate: row.date,
            endDate: row.date,
          }))
        : this.workspaceManager.getUsageBySessionByRange(resolved.startDate, resolved.endDate);
    const periodUsageMap = new Map<string, { inputTokens: number; outputTokens: number; cacheReadTokens: number }>();
    for (const row of periodSessionRows) {
      periodUsageMap.set(`${row.workspaceKey}:${row.agentId}:${row.sessionId}`, {
        inputTokens: row.inputTokens,
        outputTokens: row.outputTokens,
        cacheReadTokens: row.cacheReadTokens,
      });
    }

    const prevSummary = this.workspaceManager.getUsageSummaryByRange(resolved.prevStartDate, resolved.prevEndDate);
    const prevSumTotal = prevSummary.inputTokens + prevSummary.outputTokens + prevSummary.cacheReadTokens;
    const previousPeriodTotal = resolved.prevKind === 'avg' ? prevSumTotal / 7 : prevSumTotal;

    const activeSessionKeys = new Set<string>();
    const sessions = [];
    const workspaces = this.workspaceManager.list();
    const openByWorkspace = new Map<
      string,
      Map<string, { agentId: AgentId; sessionId: string; unreadCount: number }>
    >();
    for (const panels of this.clientSubs.values()) {
      for (const sub of panels.values()) {
        if (!sub.sessionId) {
          continue;
        }
        let wsOpen = openByWorkspace.get(sub.workspaceKey);
        if (!wsOpen) {
          wsOpen = new Map();
          openByWorkspace.set(sub.workspaceKey, wsOpen);
        }
        const key = `${sub.agentId}:${sub.sessionId}`;
        const existingOpen = wsOpen.get(key);
        if (existingOpen) {
          existingOpen.unreadCount = Math.max(existingOpen.unreadCount, sub.unreadCount);
        } else {
          wsOpen.set(key, {
            agentId: sub.agentId,
            sessionId: sub.sessionId,
            unreadCount: sub.unreadCount,
          });
        }
      }
    }

    for (const ws of workspaces) {
      const wsPaused = ws.keepalive.isPaused();
      const wsOpen = openByWorkspace.get(ws.workspaceKey) ?? new Map();
      const keepaliveSessions = ws.keepalive.listSessions();
      const merged = keepaliveSessions.map((s) => {
        const openInfo = wsOpen.get(`${s.agentId}:${s.sessionId}`);
        return {
          ...s,
          isOpen: Boolean(openInfo),
          unreadCount: openInfo?.unreadCount ?? 0,
        };
      });
      const seenKeys = new Set(keepaliveSessions.map((s) => `${s.agentId}:${s.sessionId}`));
      const defaultMaxCount = ws.keepalive.getMaxCount();
      for (const [key, open] of wsOpen.entries()) {
        if (seenKeys.has(key)) {
          continue;
        }
        const rt = ws.getRuntime(open.agentId);
        const liveSession = rt.store.getSessions().find((item) => item.id === open.sessionId);
        merged.push({
          agentId: open.agentId,
          sessionId: open.sessionId,
          title: liveSession?.title ?? ws.getSessionTitle(open.agentId, open.sessionId) ?? 'Thread',
          hasActivity: false,
          count: 0,
          maxCount: defaultMaxCount,
          capped: false,
          paused: wsPaused || ws.keepalive.isSessionPaused(open.agentId, open.sessionId),
          idleSince: null,
          lastPingAt: null,
          nextPingAt: null,
          sending: false,
          lastError: null,
          isOpen: true,
          unreadCount: open.unreadCount,
        });
      }

      for (const s of merged) {
        const compositeKey = `${ws.workspaceKey}:${s.agentId}:${s.sessionId}`;
        activeSessionKeys.add(compositeKey);
        const usage = todayUsageMap.get(compositeKey) ?? {
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
        };
        const pUsage = periodUsageMap.get(compositeKey) ?? {
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
        };
        const cfg = ws.getSessionConfig(s.agentId, s.sessionId);
        const ctx = ws.getSessionUsage(s.agentId, s.sessionId);
        const reply = ws.getSessionReplyState(s.agentId, s.sessionId);
        const contextUsage = ctx
          ? {
              usedTokens: ctx.usedTokens,
              contextWindow: ctx.contextWindow,
              usedPercent:
                ctx.contextWindow > 0
                  ? Math.min(100, Math.round((ctx.usedTokens / ctx.contextWindow) * 100))
                  : 0,
              avgCacheHitPercent: ctx.avgCacheHitPercent ?? null,
              lastCacheHitPercent: ctx.lastCacheHitPercent ?? null,
              tokensPerSecond: ctx.tokensPerSecond ?? null,
              costUsd: ctx.costUsd ?? null,
            }
          : null;
        sessions.push({
          workspaceKey: ws.workspaceKey,
          agentId: s.agentId,
          sessionId: s.sessionId,
          title: s.title,
          modelId: cfg?.modelId ?? null,
          modelName: cfg?.modelName ?? null,
          effortId: cfg?.effortId ?? null,
          effortLabel: cfg?.effortLabel ?? null,
          contextUsage,
          isOpen: s.isOpen,
          hasActivity: s.hasActivity,
          count: s.count,
          maxCount: s.maxCount,
          capped: s.capped,
          paused: s.paused,
          globalPaused: wsPaused,
          keepaliveEnabled: !ws.keepalive.isSessionPaused(s.agentId, s.sessionId),
          createdAt: ws.getSessionCreatedAt(s.agentId, s.sessionId),
          idleSince: s.idleSince,
          lastPingAt: s.lastPingAt,
          nextPingAt: s.nextPingAt,
          sending: s.sending,
          lastError: s.lastError,
          replyState: reply.state,
          activeTool: reply.activeTool,
          lastTurnError: reply.lastTurnError,
          unreadCount: s.unreadCount,
          needsAttention: s.unreadCount > 0 || reply.state === 'error',
          todayUsage: usage,
          periodUsage: pUsage,
        });
      }
    }

    const archivedSessions = [];
    for (const row of periodSessionRows) {
      const compositeKey = `${row.workspaceKey}:${row.agentId}:${row.sessionId}`;
      if (activeSessionKeys.has(compositeKey)) {
        continue;
      }
      const total = row.inputTokens + row.outputTokens + row.cacheReadTokens;
      if (total <= 0) {
        continue;
      }
      const ws = this.findWorkspaceByKey(row.workspaceKey);
      const tUsage = todayUsageMap.get(compositeKey) ?? {
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
      };
      archivedSessions.push({
        workspaceKey: row.workspaceKey,
        agentId: row.agentId,
        sessionId: row.sessionId,
        title: ws?.getSessionTitle(row.agentId, row.sessionId) ?? row.title ?? null,
        createdAt: ws?.getSessionCreatedAt(row.agentId, row.sessionId) ?? null,
        updatedAt: row.updatedAt,
        todayUsage: tUsage,
        periodUsage: {
          inputTokens: row.inputTokens,
          outputTokens: row.outputTokens,
          cacheReadTokens: row.cacheReadTokens,
        },
      });
    }

    return {
      daemon: {
        pid: process.pid,
        version: DAEMON_VERSION,
        host: this.host,
        port: this.actualPort,
        uptimeMs: Date.now() - this.startedAt,
        activeClients: this.clientSubs.size,
        workspaceCount: workspaces.length,
        globalKeepalivePaused: this.workspaceManager.isGlobalKeepalivePaused(),
      },
      keepaliveConfig: {
        enabledAgents: this.config.keepaliveAgents,
        intervalSeconds: this.config.keepaliveIntervalSeconds,
        maxDurationMinutes: this.config.keepaliveMaxDurationMinutes,
      },
      range: resolved.range,
      todayUsage,
      usageHistory,
      periodUsage,
      periodSeries,
      previousPeriodTotal,
      previousPeriodLabel: resolved.prevLabel,
      quotas: this.quotaCache.getCached(),
      sessions,
      archivedSessions,
    };
  }

  private broadcastKeepaliveStatusesForWorkspace(ws: WorkspaceRuntime): void {
    for (const agentId of ['agy', 'pi'] as const) {
      for (const panels of this.clientSubs.values()) {
        for (const sub of panels.values()) {
          if (sub.workspaceKey === ws.workspaceKey && sub.agentId === agentId && sub.sessionId) {
            const status = ws.getKeepaliveStatus(agentId, sub.sessionId);
            if (status) {
              this.broadcastToWorkspace(ws.workspaceKey, agentId, {
                type: 'daemon/keepaliveStatus',
                payload: { sessionId: sub.sessionId, status },
              });
            }
          }
        }
      }
    }
  }

  private updateConfig(patch: Partial<DaemonConfigPayload>): DaemonConfig {
    this.config = saveDaemonConfig(patch, this.homeDir);
    this.workspaceManager.applyConfig(this.config);
    for (const ws of this.workspaceManager.list()) {
      this.broadcastToWorkspace(ws.workspaceKey, 'agy', {
        type: 'daemon/configUpdated',
        payload: { config: this.config },
      });
    }
    return this.config;
  }

  private handleWsConnection(ws: WebSocket): void {
    const panels = new Map<string, PanelSubscription>();
    this.clientSubs.set(ws, panels);

    ws.on('message', (raw) => {
      let msg: DaemonClientMessage;
      try {
        msg = JSON.parse(String(raw)) as DaemonClientMessage;
      } catch {
        return;
      }
      if (msg.type === 'subscribe') {
        const workspaceKey = normalizeWorkspacePath(msg.cwd);
        const prev = panels.get(msg.clientPanelId);
        panels.set(msg.clientPanelId, {
          clientPanelId: msg.clientPanelId,
          workspaceKey,
          cwd: msg.cwd,
          agentId: msg.agentId,
          sessionId: msg.sessionId,
          unreadCount:
            typeof msg.unreadCount === 'number' && Number.isFinite(msg.unreadCount) && msg.unreadCount > 0
              ? Math.floor(msg.unreadCount)
              : 0,
        });
        this.syncKeepaliveForWorkspace(workspaceKey);
        if (prev && prev.workspaceKey !== workspaceKey) {
          this.syncKeepaliveForWorkspace(prev.workspaceKey);
        }
        return;
      }
      if (msg.type === 'unsubscribe') {
        const prev = panels.get(msg.clientPanelId);
        panels.delete(msg.clientPanelId);
        if (prev) {
          this.syncKeepaliveForWorkspace(prev.workspaceKey);
        }
        return;
      }
      if (msg.type === 'req') {
        void this.handleRpcRequest(ws, msg.id, msg.method, msg.params);
      }
    });

    ws.on('close', () => {
      const affectedWorkspaces = new Set<string>();
      for (const sub of panels.values()) {
        affectedWorkspaces.add(sub.workspaceKey);
      }
      this.clientSubs.delete(ws);
      for (const workspaceKey of affectedWorkspaces) {
        this.syncKeepaliveForWorkspace(workspaceKey);
      }
    });
  }

  private sendWs(ws: WebSocket, msg: DaemonServerMessage): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }

  private broadcastToAllClients(agentId: AgentId, event: DaemonBroadcastEvent): void {
    const envelope: DaemonServerMessage = {
      type: 'event',
      workspaceKey: '*',
      agentId,
      event,
    };
    const serialized = JSON.stringify(envelope);
    for (const ws of this.clientSubs.keys()) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(serialized);
      }
    }
  }

  private broadcastToWorkspace(
    workspaceKey: string,
    agentId: AgentId,
    event: DaemonBroadcastEvent
  ): number {
    const envelope: DaemonServerMessage = {
      type: 'event',
      workspaceKey,
      agentId,
      event,
    };
    const serialized = JSON.stringify(envelope);
    let delivered = 0;
    for (const [ws, panels] of this.clientSubs.entries()) {
      if (ws.readyState !== WebSocket.OPEN) {
        continue;
      }
      let subscribed = false;
      for (const sub of panels.values()) {
        if (sub.workspaceKey === workspaceKey) {
          subscribed = true;
          break;
        }
      }
      if (subscribed) {
        ws.send(serialized);
        delivered += 1;
      }
    }
    return delivered;
  }

  private findWorkspaceByKey(workspaceKey: string) {
    return this.workspaceManager.list().find((w) => w.workspaceKey === workspaceKey);
  }

  private syncKeepaliveForWorkspace(workspaceKey: string): void {
    const ws = this.findWorkspaceByKey(workspaceKey);
    if (!ws) {
      return;
    }
    const openMap = new Map<string, OpenSessionDescriptor>();
    for (const panels of this.clientSubs.values()) {
      for (const sub of panels.values()) {
        if (sub.workspaceKey !== workspaceKey || !sub.sessionId) {
          continue;
        }
        const key = `${sub.agentId}:${sub.sessionId}`;
        if (openMap.has(key)) {
          continue;
        }
        const rt = ws.getRuntime(sub.agentId);
        const session = rt.store.getSessions().find((s) => s.id === sub.sessionId);
        openMap.set(key, {
          agentId: sub.agentId,
          sessionId: sub.sessionId,
          title: session?.title ?? 'Thread',
          isStreaming: rt.store.isSessionStreaming(sub.sessionId),
        });
      }
    }
    ws.syncKeepaliveOpenSessions(Array.from(openMap.values()));
  }

  private async runKeepaliveTick(): Promise<void> {
    const now = Date.now();
    for (const ws of this.workspaceManager.list()) {
      this.syncKeepaliveForWorkspace(ws.workspaceKey);

      for (const notice of ws.keepalive.consumeNewlyCapped()) {
        this.broadcastToWorkspace(ws.workspaceKey, notice.agentId, {
          type: 'daemon/keepaliveCapped',
          payload: {
            sessionId: notice.sessionId,
            title: notice.title,
            count: notice.count,
            maxCount: notice.maxCount,
            maxDurationMinutes: notice.maxDurationMinutes,
          },
        });
      }

      const due = ws.keepalive.dueSessions(now);
      for (const item of due) {
        const preStatus = ws.getKeepaliveStatus(item.agentId, item.sessionId);
        const promptText = formatKeepalivePrompt(
          preStatus?.count ?? 0,
          preStatus?.maxCount ?? ws.keepalive.getMaxCount(),
          now
        );
        ws.keepalive.markPingStarted(item.agentId, item.sessionId, now);
        const startedStatus = ws.getKeepaliveStatus(item.agentId, item.sessionId);
        if (startedStatus) {
          this.broadcastToWorkspace(ws.workspaceKey, item.agentId, {
            type: 'daemon/keepaliveStatus',
            payload: { sessionId: item.sessionId, status: startedStatus },
          });
        }

        try {
          this.broadcastToWorkspace(ws.workspaceKey, item.agentId, {
            type: 'daemon/userTurnAppended',
            payload: {
              sessionId: item.sessionId,
              prompt: promptText,
              timestamp: now,
              isKeepalive: true,
            },
          });
          await ws.sendPrompt(item.agentId, item.sessionId, promptText, promptText, true);
          ws.keepalive.markPingSent(item.agentId, item.sessionId, Date.now());
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          ws.keepalive.markPingFailed(item.agentId, item.sessionId, message, Date.now());
        }

        const updatedStatus = ws.getKeepaliveStatus(item.agentId, item.sessionId);
        if (updatedStatus) {
          this.broadcastToWorkspace(ws.workspaceKey, item.agentId, {
            type: 'daemon/keepaliveStatus',
            payload: { sessionId: item.sessionId, status: updatedStatus },
          });
        }
      }
    }
  }

  private async handleRpcRequest(
    ws: WebSocket,
    id: string,
    method: DaemonRpcMethod,
    rawParams: unknown
  ): Promise<void> {
    try {
      const data = await this.dispatchRpc(method, rawParams);
      this.sendWs(ws, { type: 'res', id, ok: true, data });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.sendWs(ws, { type: 'res', id, ok: false, error: message });
    }
  }

  private async dispatchRpc(method: DaemonRpcMethod, rawParams: unknown): Promise<unknown> {
    switch (method) {
      case 'workspace/init': {
        const params = rawParams as DaemonRpcRequestMap['workspace/init'];
        const ws = this.workspaceManager.getOrCreate(params.cwd);
        const agentId: AgentId = params.agentId ?? this.config.defaultAgent;
        const rt = ws.getRuntime(agentId);
        const [slashCommands, gitBranch] = await Promise.all([
          ws.getSlashCommands(agentId),
          ws.getGitBranch(),
        ]);
        const result: DaemonRpcResponseMap['workspace/init'] = {
          workspaceKey: ws.workspaceKey,
          config: this.config,
          agentId,
          connectionState: rt.backend.connectionState,
          connectionError: rt.backend.connectionError,
          sessions: rt.store.getSessions(),
          sessionConfig: rt.backend.sessionConfig,
          slashCommands,
          gitBranch,
          keepalivePaused: ws.keepalive.isPaused(),
        };
        return result;
      }

      case 'sessions/sync': {
        const params = rawParams as DaemonRpcRequestMap['sessions/sync'];
        const ws = this.workspaceManager.getOrCreate(params.cwd);
        const sessions = await ws.syncSessions(params.agentId);
        this.broadcastToWorkspace(ws.workspaceKey, params.agentId, {
          type: 'daemon/sessionsUpdated',
          payload: { sessions },
        });
        return { sessions } satisfies DaemonRpcResponseMap['sessions/sync'];
      }

      case 'sessions/create': {
        const params = rawParams as DaemonRpcRequestMap['sessions/create'];
        const ws = this.workspaceManager.getOrCreate(params.cwd);
        const session = await ws.createSession(params.agentId);
        const slashCommands = await ws.getSlashCommands(params.agentId);
        this.broadcastToWorkspace(ws.workspaceKey, params.agentId, {
          type: 'daemon/sessionsUpdated',
          payload: { sessions: ws.getRuntime(params.agentId).store.getSessions() },
        });
        return {
          session,
          sessionConfig: ws.getSessionConfig(params.agentId, session.id),
          slashCommands,
        } satisfies DaemonRpcResponseMap['sessions/create'];
      }

      case 'sessions/load': {
        const params = rawParams as DaemonRpcRequestMap['sessions/load'];
        const ws = this.workspaceManager.getOrCreate(params.cwd);
        const session = await ws.ensureSessionLoaded(params.agentId, params.sessionId);
        const slashCommands = await ws.getSlashCommands(params.agentId);
        return {
          session,
          sessionConfig: ws.getSessionConfig(params.agentId, params.sessionId),
          usage: ws.getSessionUsage(params.agentId, params.sessionId),
          slashCommands,
          keepaliveStatus: ws.getKeepaliveStatus(params.agentId, params.sessionId),
        } satisfies DaemonRpcResponseMap['sessions/load'];
      }

      case 'sessions/delete': {
        const params = rawParams as DaemonRpcRequestMap['sessions/delete'];
        const ws = this.workspaceManager.getOrCreate(params.cwd);
        await ws.deleteSession(params.agentId, params.sessionId);
        const sessions = ws.getRuntime(params.agentId).store.getSessions();
        this.broadcastToWorkspace(ws.workspaceKey, params.agentId, {
          type: 'daemon/sessionsUpdated',
          payload: { sessions },
        });
        return { sessions } satisfies DaemonRpcResponseMap['sessions/delete'];
      }

      case 'prompt/send': {
        const params = rawParams as DaemonRpcRequestMap['prompt/send'];
        const ws = this.workspaceManager.getOrCreate(params.cwd);
        const timestamp = Date.now();
        this.broadcastToWorkspace(ws.workspaceKey, params.agentId, {
          type: 'daemon/userTurnAppended',
          payload: {
            sessionId: params.sessionId,
            prompt: params.displayPrompt,
            timestamp,
            ...(params.skillRefs && params.skillRefs.length > 0
              ? { skillRefs: params.skillRefs }
              : {}),
          },
        });
        void ws
          .sendPrompt(
            params.agentId,
            params.sessionId,
            params.prompt as string | ContentBlock[],
            params.displayPrompt,
            false,
            params.skillRefs
          )
          .then(() => {
            this.broadcastToWorkspace(ws.workspaceKey, params.agentId, {
              type: 'daemon/sessionsUpdated',
              payload: { sessions: ws.getRuntime(params.agentId).store.getSessions() },
            });
            const status = ws.getKeepaliveStatus(params.agentId, params.sessionId);
            if (status) {
              this.broadcastToWorkspace(ws.workspaceKey, params.agentId, {
                type: 'daemon/keepaliveStatus',
                payload: { sessionId: params.sessionId, status },
              });
            }
          })
          .catch((err) => {
            const message = err instanceof Error ? err.message : String(err);
            this.broadcastToWorkspace(ws.workspaceKey, params.agentId, {
              type: 'acp/error',
              payload: {
                agentId: params.agentId,
                sessionId: params.sessionId,
                message,
              },
            });
          });
        return { ok: true } satisfies DaemonRpcResponseMap['prompt/send'];
      }

      case 'prompt/cancel': {
        const params = rawParams as DaemonRpcRequestMap['prompt/cancel'];
        const ws = this.workspaceManager.getOrCreate(params.cwd);
        await ws.cancelTurn(params.agentId, params.sessionId);
        return { ok: true } satisfies DaemonRpcResponseMap['prompt/cancel'];
      }

      case 'config/setOption': {
        const params = rawParams as DaemonRpcRequestMap['config/setOption'];
        const ws = this.workspaceManager.getOrCreate(params.cwd);
        const sessionConfig = await ws.setConfigOption(
          params.agentId,
          params.sessionId,
          params.configId,
          params.value
        );
        return { sessionConfig } satisfies DaemonRpcResponseMap['config/setOption'];
      }

      case 'config/update': {
        const params = rawParams as DaemonRpcRequestMap['config/update'];
        const config = this.updateConfig(params.patch);
        return { config } satisfies DaemonRpcResponseMap['config/update'];
      }

      case 'keepalive/togglePause': {
        const params = rawParams as DaemonRpcRequestMap['keepalive/togglePause'];
        const ws = this.workspaceManager.getOrCreate(params.cwd);
        const paused =
          typeof params.paused === 'boolean'
            ? (ws.keepalive.setPaused(params.paused), params.paused)
            : ws.keepalive.togglePaused();
        this.broadcastKeepaliveStatusesForWorkspace(ws);
        return { paused } satisfies DaemonRpcResponseMap['keepalive/togglePause'];
      }

      case 'quota/get': {
        const params = rawParams as DaemonRpcRequestMap['quota/get'];
        const quota = await this.quotaCache.getForModel(params.modelId, {
          force: params.force,
          cwd: params.cwd,
        });
        return { quota } satisfies DaemonRpcResponseMap['quota/get'];
      }

      case 'git/branch': {
        const params = rawParams as DaemonRpcRequestMap['git/branch'];
        const ws = this.workspaceManager.getOrCreate(params.cwd);
        const branch = await ws.getGitBranch();
        return { branch } satisfies DaemonRpcResponseMap['git/branch'];
      }

      case 'slashCommands/get': {
        const params = rawParams as DaemonRpcRequestMap['slashCommands/get'];
        const ws = this.workspaceManager.getOrCreate(params.cwd);
        const commands = await ws.getSlashCommands(params.agentId);
        return { commands } satisfies DaemonRpcResponseMap['slashCommands/get'];
      }

      default:
        throw new Error(`Unknown RPC method: ${String(method)}`);
    }
  }
}
