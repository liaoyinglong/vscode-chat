import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as path from 'node:path';
import {
  extractBearerToken,
  makeDaemonHttpHandlers,
  type ReadSessionResult,
  type WsAuthContext,
} from './httpApp.js';
import type { ContentBlock } from '@agentclientprotocol/sdk';
import {
  type DaemonBroadcastEvent,
  type DaemonClientMessage,
  type DaemonConfigPayload,
  type DaemonHealthResponse,
  type DaemonKnownWorkspacePayload,
  type DaemonRpcMethod,
  type DaemonRpcRequestMap,
  DaemonRpcRequestSchemas,
  type DaemonRpcResponseMap,
  type DaemonServerMessage,
  DaemonWsReqMessageSchema,
  type PairingTokenRecord,
  type PairingTokenSummary,
} from '@vscode-chat/shared/daemonProtocol';
import { AGENT_IDS, type AgentId, type AgentMessageFrom, type PersistedSession } from '@vscode-chat/shared/protocol';
import { Deferred, Effect, Exit, Fiber, type Layer, Schedule, Schema, Scope } from 'effect';
import { Socket } from 'effect/socket';
import {
  type DaemonConfig,
  generatePairingTokenRecord,
  listLanAddresses,
  loadDaemonConfig,
  loadWorkspaceState,
  normalizeWorkspacePath,
  saveDaemonConfig,
} from './config.js';
import { formatHistoryRefsContext } from './historyContext.js';
import { PersonalAgentService } from './personalAgentService.js';
import { DaemonSessionMessagingError } from './errors.js';
import {
  DEFAULT_AGENT_MESSAGE_MAX_HOPS,
  formatAgentMessageEnvelope,
  type SendSessionOptions,
  type SendSessionResult,
} from './sessionMessaging.js';
import { ModelPricingService } from './modelPricingService.js';
import { makePairingServiceLayer, PairingService } from './pairingService.js';
import { type DashboardUsageRange, resolveUsageRange } from './sqliteStore.js';
import { DaemonQuotaCache } from './usageService.js';
import { type WorkspaceRuntime, WorkspaceRuntimeManager } from './workspaceRuntime.js';
import { discoverWorktreesForPaths } from './worktreeDiscovery.js';
import { makeWsGatewayService, type WsGatewayServiceApi } from './wsGateway.js';

export const DAEMON_VERSION = '0.1.0';
export const DEFAULT_DAEMON_PORT = 53827;
const KEEPALIVE_TICK_MS = 10_000;

function turnWaiterKey(workspaceKey: string, agentId: AgentId, sessionId: string): string {
  return `${workspaceKey}:${agentId}:${sessionId}`;
}

export interface DaemonServerOptions {
  host?: string;
  port?: number;
  token?: string;
  homeDir?: string;
  sqliteStore?: import('./sqliteStore.js').DuneSqliteStore;
  modelPricing?: ModelPricingService;
  wsGateway?: WsGatewayServiceApi;
  createBackend?: import('./workspaceRuntime.js').AgentBackendCreator;
  externalKeepaliveScheduler?: boolean;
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
  private readonly externalKeepaliveScheduler: boolean;
  private readonly startedAt = Date.now();

  private config: DaemonConfig;
  private readonly quotaCache: DaemonQuotaCache;
  private readonly modelPricing: ModelPricingService;
  private readonly pairingLayer: Layer.Layer<PairingService>;
  private readonly wsGateway: WsGatewayServiceApi;
  private readonly wsWriters = new Map<string, Socket.Writer>();
  private readonly turnWaiters = new Map<string, Set<Deferred.Deferred<void>>>();
  private readonly workspaceManager: WorkspaceRuntimeManager;
  private readonly personalAgent: PersonalAgentService;
  private httpServer: http.Server | null = null;
  private httpListenerScope: Scope.Closeable | null = null;
  private keepaliveFiber: Fiber.Fiber<void, never> | null = null;
  private actualPort = 0;
  private closed = false;

  constructor(options: DaemonServerOptions = {}) {
    this.host = options.host ?? '0.0.0.0';
    this.requestedPort = options.port ?? DEFAULT_DAEMON_PORT;
    this.token = options.token ?? crypto.randomBytes(24).toString('hex');
    this.homeDir = options.homeDir;
    this.log = options.log ?? (() => {});
    this.onShutdownRequested = options.onShutdownRequested;
    this.externalKeepaliveScheduler = Boolean(options.externalKeepaliveScheduler);
    this.wsGateway = options.wsGateway ?? Effect.runSync(makeWsGatewayService());
    this.config = loadDaemonConfig(this.homeDir);
    this.modelPricing =
      options.modelPricing ??
      new ModelPricingService({
        homeDir: this.homeDir,
        log: this.log,
      });
    this.pairingLayer = makePairingServiceLayer({
      getLanInfo: () => this.getLanInfo(),
      setLanEnabled: (enabled) => {
        this.updateConfig({ lanEnabled: enabled });
      },
      listTokens: () => this.listPairingTokenSummaries(),
      createToken: (label) => this.createPairingToken(label),
      revokeToken: (id) => this.revokePairingToken(id),
    });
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
      sqliteStore: options.sqliteStore,
      getConfig: () => this.config,
      modelPricing: this.modelPricing,
      createBackend: options.createBackend,
      log: this.log,
      onKeepaliveActivity: () => {
        this.enforceGlobalKeepaliveLimit();
      },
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
          this.personalAgent.handleWorkspaceTurnFinished(
            workspaceKey,
            agentId,
            event.payload.sessionId,
            event.payload.stopReason
          );
          this.resolveTurnWaiters(workspaceKey, agentId, event.payload.sessionId);
        } else if (event.type === 'acp/error' && event.payload.sessionId) {
          this.personalAgent.handleWorkspaceTurnError(
            workspaceKey,
            agentId,
            event.payload.sessionId,
            event.payload.message
          );
          this.resolveTurnWaiters(workspaceKey, agentId, event.payload.sessionId);
        }
      },
    });

    this.personalAgent = new PersonalAgentService({
      homeDir: this.homeDir,
      sqliteStore: this.workspaceManager.getSqliteStore(),
      workspaceManager: this.workspaceManager,
      getDefaultAgent: () => this.config.defaultAgent,
      listKnownWorkspaces: () => this.listKnownWorkspaces(),
      broadcastToAll: (agentId, event) => this.broadcastToAllClients(agentId, event),
      broadcastToWorkspace: (workspaceKey, agentId, event) =>
        this.broadcastToWorkspace(workspaceKey, agentId, event),
      log: this.log,
    });
  }

  private ensureHttpServerEffect(): Effect.Effect<http.Server> {
    return Effect.gen({ self: this }, function* () {
      if (this.httpServer) {
        return this.httpServer;
      }
      const scope = yield* Scope.make();
      const { requestListener, upgradeListener } = yield* makeDaemonHttpHandlers({
        isLoopbackAddress: (remoteAddress) => this.isLoopbackAddress(remoteAddress),
        isLanEnabled: () => this.config.lanEnabled,
        isValidToken: (token) => this.isValidToken(token),
        getHealth: () => {
          const stats = Effect.runSync(this.wsGateway.getStats);
          return {
            ok: true,
            version: DAEMON_VERSION,
            pid: process.pid,
            port: this.actualPort,
            uptimeMs: Date.now() - this.startedAt,
            activeClients: stats.activeClients,
            activeSubscriptions: stats.activeSubscriptions,
            workspaces: this.workspaceManager.list().map((w) => w.workspaceKey),
          };
        },
        readSession: (sessionId, options) => this.readSessionById(sessionId, options),
        sendSession: (sessionId, options) => this.sendSessionById(sessionId, options),
        requestShutdown: () => {
          setImmediate(() => {
            this.onShutdownRequested?.();
            void this.close();
          });
        },
        handleWsSocket: (socket, auth) => this.handleWsSocketEffect(socket, auth),
      }).pipe(Effect.provideService(Scope.Scope, scope));
      const server = http.createServer(requestListener);
      server.on('upgrade', upgradeListener);
      this.httpListenerScope = scope;
      this.httpServer = server;
      return server;
    });
  }

  public get address(): StartedDaemonInfo {
    return {
      host: this.host,
      port: this.actualPort,
      token: this.token,
    };
  }

  public startEffect(): Effect.Effect<StartedDaemonInfo, Error> {
    return Effect.gen({ self: this }, function* () {
      yield* this.listenOnPortEffect(this.requestedPort).pipe(
        Effect.catch((err) => {
          const code = (err as NodeJS.ErrnoException).code;
          if (this.requestedPort > 0 && code === 'EADDRINUSE') {
            this.log(
              `Port ${this.requestedPort} is already in use; falling back to an ephemeral port`
            );
            return this.listenOnPortEffect(0);
          }
          return Effect.fail(err);
        })
      );

      if (!this.externalKeepaliveScheduler && this.httpListenerScope) {
        this.keepaliveFiber = yield* Effect.sleep(`${KEEPALIVE_TICK_MS} millis`).pipe(
          Effect.andThen(
            Effect.repeat(
              Effect.promise(() => this.runKeepaliveTick()).pipe(
                Effect.catchCause((cause) =>
                  Effect.sync(() => this.log(`keepalive tick failed: ${String(cause)}`))
                )
              ),
              Schedule.spaced(`${KEEPALIVE_TICK_MS} millis`)
            )
          ),
          Effect.asVoid,
          Effect.forkIn(this.httpListenerScope)
        );
      }

      this.log(`Daemon listening on http://${this.host}:${this.actualPort}`);
      return this.address;
    });
  }

  public start(): Promise<StartedDaemonInfo> {
    return Effect.runPromise(this.startEffect());
  }

  private listenOnPortEffect(port: number): Effect.Effect<void, Error> {
    return Effect.gen({ self: this }, function* () {
      const httpServer = yield* this.ensureHttpServerEffect();
      yield* Effect.tryPromise({
        try: () =>
          new Promise<void>((resolve, reject) => {
            const onError = (err: Error) => {
              httpServer.off('listening', onListening);
              reject(err);
            };
            const onListening = () => {
              httpServer.off('error', onError);
              const addr = httpServer.address();
              if (addr && typeof addr === 'object') {
                this.actualPort = addr.port;
              }
              resolve();
            };
            httpServer.once('error', onError);
            httpServer.once('listening', onListening);
            httpServer.listen(port, this.host);
          }),
        catch: (err) => (err instanceof Error ? err : new Error(String(err))),
      });
    });
  }

  public closeEffect(): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      if (this.closed) {
        return;
      }
      this.closed = true;
      this.personalAgent.stopBotScheduler();
      const keepaliveFiber = this.keepaliveFiber;
      this.keepaliveFiber = null;
      if (keepaliveFiber) {
        yield* Fiber.interrupt(keepaliveFiber);
      }
      for (const waiters of this.turnWaiters.values()) {
        for (const deferred of waiters) {
          yield* Deferred.succeed(deferred, undefined);
        }
      }
      this.turnWaiters.clear();
      for (const [clientId, writer] of this.wsWriters.entries()) {
        yield* writer.write(new Socket.CloseEvent(1001, 'Daemon shutting down')).pipe(Effect.ignore);
        yield* this.wsGateway.unregisterClient(clientId);
      }
      this.wsWriters.clear();
      this.workspaceManager.disposeAll();
      const httpServer = this.httpServer;
      this.httpServer = null;
      if (httpServer) {
        yield* Effect.promise(
          () =>
            new Promise<void>((resolve) => {
              httpServer.close(() => resolve());
            })
        );
      }
      const scope = this.httpListenerScope;
      this.httpListenerScope = null;
      if (scope) {
        yield* Scope.close(scope, Exit.void);
      }
    });
  }

  public close(): Promise<void> {
    return Effect.runPromise(this.closeEffect());
  }

  public getActiveSubscriberCount(workspaceKey: string, agentId: AgentId, sessionId: string): number {
    return Effect.runSync(
      this.wsGateway.getActiveSubscriberCount(workspaceKey, agentId, sessionId)
    );
  }

  private decodeRpcParams<M extends DaemonRpcMethod>(
    method: M,
    rawParams: unknown
  ): DaemonRpcRequestMap[M] {
    return Schema.decodeUnknownSync(DaemonRpcRequestSchemas[method])(
      rawParams ?? {}
    ) as unknown as DaemonRpcRequestMap[M];
  }

  private runPairing<A, E>(effect: Effect.Effect<A, E, PairingService>): Promise<A> {
    return Effect.runPromise(effect.pipe(Effect.provide(this.pairingLayer)));
  }

  private safeEqualString(a: string, b: string): boolean {
    const aBuf = Buffer.from(a);
    const bBuf = Buffer.from(b);
    if (aBuf.length !== bBuf.length) {
      return false;
    }
    return crypto.timingSafeEqual(aBuf, bBuf);
  }

  private isValidToken(candidate: string | null): boolean {
    if (!candidate) {
      return false;
    }
    if (this.safeEqualString(candidate, this.token)) {
      return true;
    }
    if (!this.config.lanEnabled) {
      return false;
    }
    const matched = this.config.pairingTokens.find((item) =>
      this.safeEqualString(candidate, item.token)
    );
    if (!matched) {
      return false;
    }
    const now = Date.now();
    if (!matched.lastUsedAt || now - matched.lastUsedAt > 30_000) {
      matched.lastUsedAt = now;
      this.config = saveDaemonConfig({ pairingTokens: this.config.pairingTokens }, this.homeDir);
    }
    return true;
  }

  private listPairingTokenSummaries(): PairingTokenSummary[] {
    return this.config.pairingTokens.map((item) => ({
      id: item.id,
      label: item.label,
      createdAt: item.createdAt,
      lastUsedAt: item.lastUsedAt,
      tokenPrefix: item.token.slice(0, 6),
    }));
  }

  private createPairingToken(label?: string): PairingTokenRecord {
    const record = generatePairingTokenRecord(label);
    const nextTokens = [record, ...this.config.pairingTokens];
    this.config = saveDaemonConfig({ pairingTokens: nextTokens }, this.homeDir);
    return record;
  }

  private revokePairingToken(id: string): boolean {
    const nextTokens = this.config.pairingTokens.filter((item) => item.id !== id);
    if (nextTokens.length === this.config.pairingTokens.length) {
      return false;
    }
    this.config = saveDaemonConfig({ pairingTokens: nextTokens }, this.homeDir);
    return true;
  }

  private getLanInfo() {
    const addresses = listLanAddresses();
    return {
      lanEnabled: this.config.lanEnabled,
      bindHost: this.host,
      port: this.actualPort,
      addresses,
      urls: addresses.map((ip) => `http://${ip}:${this.actualPort}/dashboard`),
    };
  }

  private rememberWorkspace(rawPath: string): void {
    const resolved = path.resolve(rawPath);
    const key = normalizeWorkspacePath(resolved);
    if (this.config.knownWorkspaces.some((item) => normalizeWorkspacePath(item) === key)) {
      return;
    }
    this.config = saveDaemonConfig(
      { knownWorkspaces: [...this.config.knownWorkspaces, resolved] },
      this.homeDir
    );
  }

  private listKnownWorkspaces(): DaemonKnownWorkspacePayload[] {
    const activeMap = new Map<string, WorkspaceRuntime>();
    for (const ws of this.workspaceManager.list()) {
      activeMap.set(ws.workspaceKey, ws);
    }
    const seen = new Set<string>();
    const results: DaemonKnownWorkspacePayload[] = [];
    for (const ws of this.workspaceManager.list()) {
      if (this.isPersonalOrBotWorkspace(ws)) {
        continue;
      }
      seen.add(ws.workspaceKey);
      const sessionCount = AGENT_IDS.reduce(
        (sum, agentId) => sum + ws.getRuntime(agentId).store.getSessions().length,
        0
      );
      results.push({
        cwd: ws.cwd,
        workspaceKey: ws.workspaceKey,
        name: path.basename(ws.cwd) || ws.cwd,
        isActive: true,
        sessionCount,
      });
    }
    for (const cwd of this.config.knownWorkspaces) {
      const workspaceKey = normalizeWorkspacePath(cwd);
      if (seen.has(workspaceKey) || this.personalAgent.isBotWorkspace(cwd)) {
        continue;
      }
      seen.add(workspaceKey);
      results.push({
        cwd,
        workspaceKey,
        name: path.basename(cwd) || cwd,
        isActive: activeMap.has(workspaceKey),
        sessionCount: 0,
      });
    }

    const { byWorkspaceKey, discoveredSiblings } = discoverWorktreesForPaths(
      results.map((item) => item.cwd),
      normalizeWorkspacePath
    );

    for (const item of results) {
      const meta = byWorkspaceKey.get(item.workspaceKey);
      if (meta) {
        item.repoKey = meta.repoKey;
        item.repoName = meta.repoName;
        item.branch = meta.branch;
        item.isMainWorktree = meta.isMainWorktree;
      }
    }

    for (const sibling of discoveredSiblings) {
      if (seen.has(sibling.workspaceKey) || this.personalAgent.isBotWorkspace(sibling.cwd)) {
        continue;
      }
      seen.add(sibling.workspaceKey);
      results.push({
        cwd: sibling.cwd,
        workspaceKey: sibling.workspaceKey,
        name: path.basename(sibling.cwd) || sibling.cwd,
        isActive: activeMap.has(sibling.workspaceKey),
        sessionCount: 0,
        repoKey: sibling.repoKey,
        repoName: sibling.repoName,
        branch: sibling.branch,
        isMainWorktree: sibling.isMainWorktree,
        discoveredWorktree: true,
      });
    }

    return results;
  }

  private addKnownWorkspace(rawPath: string): { cwd: string; workspaceKey: string; name: string } {
    const trimmed = rawPath.trim();
    if (!trimmed) {
      throw new Error('Workspace path is required');
    }
    const resolved = path.resolve(trimmed);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(resolved);
    } catch {
      throw new Error(`Directory does not exist: ${resolved}`);
    }
    if (!stat.isDirectory()) {
      throw new Error(`Path is not a directory: ${resolved}`);
    }
    this.rememberWorkspace(resolved);
    return {
      cwd: resolved,
      workspaceKey: normalizeWorkspacePath(resolved),
      name: path.basename(resolved) || resolved,
    };
  }

  private removeKnownWorkspace(rawPath: string): boolean {
    const key = normalizeWorkspacePath(rawPath);
    const next = this.config.knownWorkspaces.filter(
      (item) => normalizeWorkspacePath(item) !== key
    );
    if (next.length === this.config.knownWorkspaces.length) {
      return false;
    }
    this.config = saveDaemonConfig({ knownWorkspaces: next }, this.homeDir);
    return true;
  }

  private async resolveSessionLocation(
    sessionId: string
  ): Promise<{ ws: WorkspaceRuntime; agentId: AgentId; session: PersistedSession } | null> {
    const trimmed = sessionId.trim();
    if (!trimmed) {
      return null;
    }

    const tryFindLoaded = async (
      ws: WorkspaceRuntime
    ): Promise<{ ws: WorkspaceRuntime; agentId: AgentId; session: PersistedSession } | null> => {
      for (const agentId of AGENT_IDS) {
        if (ws.getRuntime(agentId).store.getSessions().some((s) => s.id === trimmed)) {
          const loaded = await ws.ensureSessionLoaded(agentId, trimmed);
          if (loaded) {
            return { ws, agentId, session: loaded };
          }
        }
      }
      return null;
    };

    for (const ws of this.workspaceManager.list()) {
      const hit = await tryFindLoaded(ws);
      if (hit) {
        return hit;
      }
    }

    const activeKeys = new Set(this.workspaceManager.list().map((w) => w.workspaceKey));
    const knownCandidateCwds: string[] = [];
    for (const cwd of this.config.knownWorkspaces) {
      const key = normalizeWorkspacePath(cwd);
      if (activeKeys.has(key) || !fs.existsSync(cwd)) {
        continue;
      }
      knownCandidateCwds.push(cwd);
      const state = loadWorkspaceState(cwd, this.homeDir);
      for (const agentId of AGENT_IDS) {
        if (state.sessionSummaries[agentId]?.some((s) => s.id === trimmed)) {
          const ws = this.workspaceManager.getOrCreate(cwd);
          const loaded = await ws.ensureSessionLoaded(agentId, trimmed);
          if (loaded) {
            return { ws, agentId, session: loaded };
          }
        }
      }
    }

    for (const ws of this.workspaceManager.list()) {
      await Promise.allSettled(AGENT_IDS.map((agentId) => ws.syncSessions(agentId)));
      const hit = await tryFindLoaded(ws);
      if (hit) {
        return hit;
      }
    }

    for (const cwd of knownCandidateCwds) {
      const ws = this.workspaceManager.getOrCreate(cwd);
      await Promise.allSettled(AGENT_IDS.map((agentId) => ws.syncSessions(agentId)));
      const hit = await tryFindLoaded(ws);
      if (hit) {
        return hit;
      }
    }

    return null;
  }

  private findLoadedSessionTitle(sessionId: string): string | undefined {
    for (const ws of this.workspaceManager.list()) {
      for (const agentId of AGENT_IDS) {
        const match = ws.getRuntime(agentId).store.getSessions().find((s) => s.id === sessionId);
        if (match?.title && match.title !== 'New Thread') {
          return match.title;
        }
      }
    }
    return undefined;
  }

  public async readSessionById(
    sessionId: string,
    options?: { full?: boolean; raw?: boolean }
  ): Promise<ReadSessionResult | null> {
    const found = await this.resolveSessionLocation(sessionId);
    if (!found) {
      return null;
    }
    const { ws, agentId, session } = found;
    const base: ReadSessionResult = {
      sessionId: session.id,
      agentId,
      workspaceKey: ws.workspaceKey,
      cwd: ws.cwd,
      title: session.title || 'New Thread',
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
    };
    if (options?.raw) {
      return { ...base, turns: session.turns };
    }
    return {
      ...base,
      formattedText: formatHistoryRefsContext(
        [{ title: base.title, agentId, turns: session.turns }],
        options?.full ? Number.MAX_SAFE_INTEGER : undefined
      ),
    };
  }

  private resolveTurnWaiters(workspaceKey: string, agentId: AgentId, sessionId: string): void {
    const key = turnWaiterKey(workspaceKey, agentId, sessionId);
    const waiters = this.turnWaiters.get(key);
    if (!waiters) {
      return;
    }
    this.turnWaiters.delete(key);
    for (const deferred of waiters) {
      Effect.runSync(Deferred.succeed(deferred, undefined));
    }
  }

  private async waitForTurnCompletion(
    ws: WorkspaceRuntime,
    agentId: AgentId,
    sessionId: string,
    timeoutMs = 120_000
  ): Promise<string> {
    const store = ws.getRuntime(agentId).store;
    if (store.isSessionStreaming(sessionId)) {
      const key = turnWaiterKey(ws.workspaceKey, agentId, sessionId);
      const turnWaitersMap = this.turnWaiters;
      await Effect.runPromise(
        Effect.gen(function* () {
          const deferred = yield* Deferred.make<void>();
          let waiters = turnWaitersMap.get(key);
          if (!waiters) {
            waiters = new Set();
            turnWaitersMap.set(key, waiters);
          }
          waiters.add(deferred);
          if (!store.isSessionStreaming(sessionId)) {
            waiters.delete(deferred);
            if (waiters.size === 0) {
              turnWaitersMap.delete(key);
            }
            return;
          }
          yield* Deferred.await(deferred).pipe(
            Effect.timeoutOption(`${timeoutMs} millis`),
            Effect.ensuring(
              Effect.sync(() => {
                const current = turnWaitersMap.get(key);
                if (current) {
                  current.delete(deferred);
                  if (current.size === 0) {
                    turnWaitersMap.delete(key);
                  }
                }
              })
            )
          );
        })
      );
    }
    const loaded = store.getSessions().find((s) => s.id === sessionId);
    const lastTurn = loaded?.turns[loaded.turns.length - 1];
    if (lastTurn?.role === 'assistant') {
      if (lastTurn.error) {
        throw new Error(lastTurn.error);
      }
      return lastTurn.text;
    }
    return '';
  }

  public async sendSessionById(
    targetSessionId: string,
    options: SendSessionOptions
  ): Promise<SendSessionResult> {
    const targetId = targetSessionId.trim();
    if (!targetId) {
      throw new DaemonSessionMessagingError({
        message: 'Session ID is required',
        statusCode: 400,
      });
    }
    const message = options.message.trim();
    if (!message) {
      throw new DaemonSessionMessagingError({
        message: 'Message is required',
        statusCode: 400,
        sessionId: targetId,
      });
    }
    const fromSessionId = options.fromSessionId?.trim() || undefined;
    if (fromSessionId && fromSessionId === targetId) {
      throw new DaemonSessionMessagingError({
        message: 'Cannot send a message to the same session',
        statusCode: 400,
        sessionId: targetId,
      });
    }
    const hop = options.hop !== undefined && Number.isFinite(options.hop) ? Math.max(1, Math.floor(options.hop)) : 1;
    const maxHops =
      options.maxHops !== undefined && Number.isFinite(options.maxHops)
        ? Math.max(0, Math.floor(options.maxHops))
        : DEFAULT_AGENT_MESSAGE_MAX_HOPS;
    if (hop > maxHops) {
      throw new DaemonSessionMessagingError({
        message: `Max agent message hops (${maxHops}) exceeded`,
        statusCode: 429,
        sessionId: targetId,
      });
    }

    const found = await this.resolveSessionLocation(targetId);
    if (!found) {
      throw new DaemonSessionMessagingError({
        message: 'Session not found',
        statusCode: 404,
        sessionId: targetId,
      });
    }
    const { ws, agentId, session } = found;

    const replyState = ws.getSessionReplyState(agentId, targetId);
    if (replyState.state === 'responding' || replyState.state === 'running_tool') {
      throw new DaemonSessionMessagingError({
        message: 'Target session currently has a turn in progress',
        statusCode: 409,
        sessionId: targetId,
      });
    }

    const fromTitle =
      options.fromTitle?.trim() || (fromSessionId ? this.findLoadedSessionTitle(fromSessionId) : undefined);

    const envelope = formatAgentMessageEnvelope({
      targetSessionId: targetId,
      message,
      fromSessionId,
      fromTitle,
      hop,
      maxHops,
    });

    const agentMessageFrom: AgentMessageFrom = {
      sessionId: fromSessionId ?? 'external',
      ...(fromTitle ? { title: fromTitle } : {}),
      hop,
    };

    const timestamp = Date.now();
    this.broadcastToWorkspace(ws.workspaceKey, agentId, {
      type: 'daemon/userTurnAppended',
      payload: {
        sessionId: targetId,
        prompt: message,
        timestamp,
        agentMessageFrom,
      },
    });

    const sendPromise = ws
      .sendPrompt(agentId, targetId, envelope, message, false, undefined, undefined, agentMessageFrom)
      .then(() => {
        this.broadcastToWorkspace(ws.workspaceKey, agentId, {
          type: 'daemon/sessionsUpdated',
          payload: { sessions: ws.getRuntime(agentId).store.getSessions() },
        });
        const status = ws.getKeepaliveStatus(agentId, targetId);
        if (status) {
          this.broadcastToWorkspace(ws.workspaceKey, agentId, {
            type: 'daemon/keepaliveStatus',
            payload: { sessionId: targetId, status },
          });
        }
      });

    const title = session.title || 'New Thread';

    if (options.wait) {
      await sendPromise;
      const reply = await this.waitForTurnCompletion(ws, agentId, targetId);
      return {
        ok: true,
        status: 'completed',
        sessionId: targetId,
        agentId,
        workspaceKey: ws.workspaceKey,
        cwd: ws.cwd,
        title,
        hop,
        maxHops,
        reply,
      };
    }

    void sendPromise.catch((err) => {
      const errMsg = err instanceof Error ? err.message : String(err);
      this.log(`[session-send] ${ws.workspaceKey} ${agentId}:${targetId} failed: ${errMsg}`);
      this.broadcastToWorkspace(ws.workspaceKey, agentId, {
        type: 'acp/error',
        payload: { agentId, sessionId: targetId, message: errMsg },
      });
    });

    return {
      ok: true,
      status: 'sent',
      sessionId: targetId,
      agentId,
      workspaceKey: ws.workspaceKey,
      cwd: ws.cwd,
      title,
      hop,
      maxHops,
    };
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
    this.modelPricing.maybeRefresh();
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
            costUsd: todayUsage.costUsd,
            costSource: todayUsage.costSource,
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
    for (const sub of Effect.runSync(this.wsGateway.getAllSubscriptions)) {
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
      const unreadCount = sub.unreadCount ?? 0;
      if (existingOpen) {
        existingOpen.unreadCount = Math.max(existingOpen.unreadCount, unreadCount);
      } else {
        wsOpen.set(key, {
          agentId: sub.agentId,
          sessionId: sub.sessionId,
          unreadCount,
        });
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
          lastUserActivityAt: 0,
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
        const hasTodayUsage =
          usage.inputTokens + usage.outputTokens + usage.cacheReadTokens > 0;
        const hasPeriodUsage =
          pUsage.inputTokens + pUsage.outputTokens + pUsage.cacheReadTokens > 0;
        const rt = ws.getRuntime(s.agentId);
        const liveSession = rt.store.getSessions().find((item) => item.id === s.sessionId);
        const hasKnownTurns = Boolean(liveSession) && liveSession!.turns.length > 0;
        if (
          !s.hasActivity &&
          !s.lastError &&
          s.unreadCount === 0 &&
          reply.state === 'idle' &&
          !hasTodayUsage &&
          !hasPeriodUsage &&
          !hasKnownTurns
        ) {
          continue;
        }
        activeSessionKeys.add(compositeKey);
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
        const reportedCostUsd =
          typeof ctx?.costUsd === 'number' && Number.isFinite(ctx.costUsd) && ctx.costUsd > 0
            ? ctx.costUsd
            : null;
        const estimate = hasPeriodUsage
          ? this.modelPricing.estimateCost(cfg?.modelId ?? null, cfg?.modelName ?? null, pUsage)
          : null;
        const costUsd = reportedCostUsd ?? estimate?.costUsd ?? null;
        const costSource: 'reported' | 'estimated' | null =
          reportedCostUsd !== null ? 'reported' : estimate !== null ? 'estimated' : null;
        const estimatedCacheSavedUsd = estimate?.estimatedCacheSavedUsd ?? null;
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
          costUsd,
          costSource,
          estimatedCacheSavedUsd,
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
        activeClients: Effect.runSync(this.wsGateway.getStats).activeClients,
        workspaceCount: workspaces.length,
        globalKeepalivePaused: this.workspaceManager.isGlobalKeepalivePaused(),
      },
      keepaliveConfig: {
        enabledAgents: this.config.keepaliveAgents,
        intervalSeconds: this.config.keepaliveIntervalSeconds,
        maxDurationMinutes: this.config.keepaliveMaxDurationMinutes,
        maxConcurrent: this.config.keepaliveMaxConcurrent,
      },
      range: resolved.range,
      todayUsage,
      usageHistory,
      periodUsage,
      periodSeries,
      previousPeriodTotal,
      previousPeriodLabel: resolved.prevLabel,
      quotas: this.quotaCache.getCached(),
      pricingUpdatedAt: this.modelPricing.getUpdatedAt(),
      sessions,
      archivedSessions,
    };
  }

  private broadcastKeepaliveStatusesForWorkspace(ws: WorkspaceRuntime): void {
    const subs = Effect.runSync(this.wsGateway.getWorkspaceSubscriptions(ws.workspaceKey));
    for (const agentId of AGENT_IDS) {
      for (const sub of subs) {
        if (sub.agentId === agentId && sub.sessionId) {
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

  private updateConfig(patch: Partial<DaemonConfigPayload>): DaemonConfig {
    this.config = saveDaemonConfig(patch, this.homeDir);
    this.workspaceManager.applyConfig(this.config);
    this.enforceGlobalKeepaliveLimit();
    for (const ws of this.workspaceManager.list()) {
      this.broadcastToWorkspace(ws.workspaceKey, 'agy', {
        type: 'daemon/configUpdated',
        payload: { config: this.config },
      });
    }
    return this.config;
  }

  private handleWsSocketEffect(
    socket: Socket.Socket,
    auth: WsAuthContext = { isLoopback: false, token: null }
  ): Effect.Effect<void> {
    return Effect.scoped(
      Effect.gen({ self: this }, function* () {
        const clientId = crypto.randomUUID();
        const writer = yield* socket.writer;
        this.wsWriters.set(clientId, writer);
        yield* this.wsGateway.registerClient(clientId, auth);
        const panelWorkspaces = new Map<string, string>();

        const handleMessage = (raw: string) => {
          let msg: DaemonClientMessage;
          try {
            msg = JSON.parse(raw) as DaemonClientMessage;
          } catch {
            return;
          }
          if (msg.type === 'subscribe') {
            const workspaceKey = normalizeWorkspacePath(msg.cwd);
            panelWorkspaces.set(msg.clientPanelId, workspaceKey);
            Effect.runSync(
              this.wsGateway.setSubscription({
                clientId,
                panelId: msg.clientPanelId,
                workspaceKey,
                cwd: msg.cwd,
                agentId: msg.agentId,
                sessionId: msg.sessionId,
                unreadCount:
                  typeof msg.unreadCount === 'number' &&
                  Number.isFinite(msg.unreadCount) &&
                  msg.unreadCount > 0
                    ? Math.floor(msg.unreadCount)
                    : 0,
              })
            );
            return;
          }
          if (msg.type === 'unsubscribe') {
            panelWorkspaces.delete(msg.clientPanelId);
            const removed = Effect.runSync(
              this.wsGateway.removeSubscription(clientId, msg.clientPanelId)
            );
            if (
              removed &&
              removed.sessionId &&
              msg.clientPanelId.startsWith('vscode-tab-')
            ) {
              const remaining = Effect.runSync(
                this.wsGateway.getActiveSubscriberCount(
                  removed.workspaceKey,
                  removed.agentId,
                  removed.sessionId
                )
              );
              if (remaining === 0) {
                const ws = this.findWorkspaceByKey(removed.workspaceKey);
                ws?.removeKeepaliveSession(removed.agentId, removed.sessionId);
              }
            }
            return;
          }
          if (msg.type === 'req') {
            if (typeof msg.method !== 'string' || !(msg.method in DaemonRpcRequestSchemas)) {
              const id = typeof msg.id === 'string' ? msg.id : '';
              this.sendWs(writer, {
                type: 'res',
                id,
                ok: false,
                error: `Unknown RPC method: ${String(msg.method)}`,
              });
              return;
            }
            try {
              const validated = Schema.decodeUnknownSync(DaemonWsReqMessageSchema)(msg);
              void this.handleRpcRequest(
                writer,
                validated.id,
                validated.method,
                validated.params,
                auth
              );
            } catch (err) {
              const error = err instanceof Error ? err.message : String(err);
              const id = typeof msg.id === 'string' ? msg.id : '';
              this.sendWs(writer, { type: 'res', id, ok: false, error });
            }
          }
        };

        yield* Effect.gen(function* () {
          const pull = yield* Socket.readerString(socket);
          while (true) {
            const chunks = yield* pull;
            for (const raw of chunks) {
              handleMessage(raw);
            }
          }
        }).pipe(
          Effect.catch(() => Effect.void),
          Effect.ensuring(
            Effect.gen({ self: this }, function* () {
              panelWorkspaces.clear();
              this.wsWriters.delete(clientId);
              yield* this.wsGateway.unregisterClient(clientId);
            })
          )
        );
      })
    );
  }

  private sendWs(writer: Socket.Writer, msg: DaemonServerMessage): void {
    Effect.runFork(writer.write(JSON.stringify(msg)).pipe(Effect.ignore));
  }

  private broadcastToAllClients(agentId: AgentId, event: DaemonBroadcastEvent): void {
    const envelope: DaemonServerMessage = {
      type: 'event',
      workspaceKey: '*',
      agentId,
      event,
    };
    const serialized = JSON.stringify(envelope);
    for (const clientId of Effect.runSync(this.wsGateway.getAllClientIds)) {
      const writer = this.wsWriters.get(clientId);
      if (writer) {
        Effect.runFork(writer.write(serialized).pipe(Effect.ignore));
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
    for (const clientId of Effect.runSync(this.wsGateway.getClientIdsForWorkspace(workspaceKey))) {
      const writer = this.wsWriters.get(clientId);
      if (writer) {
        Effect.runFork(writer.write(serialized).pipe(Effect.ignore));
        delivered += 1;
      }
    }
    return delivered;
  }

  private isPersonalOrBotWorkspace(ws: { workspaceKey: string; cwd: string }): boolean {
    const personalWorkspaceKey = this.personalAgent.getProfile().workspaceKey;
    return ws.workspaceKey === personalWorkspaceKey || this.personalAgent.isBotWorkspace(ws.cwd);
  }

  private findWorkspaceByKey(workspaceKey: string) {
    return this.workspaceManager.list().find((w) => w.workspaceKey === workspaceKey);
  }

  private enforceGlobalKeepaliveLimit(): void {
    const evicted = this.workspaceManager.enforceGlobalKeepaliveLimit(
      this.config.keepaliveMaxConcurrent,
      (ws) => this.isPersonalOrBotWorkspace(ws)
    );
    if (evicted.length > 0) {
      this.log(
        `[keepalive] evicted ${evicted.length} LRU session(s) above maxConcurrent=${this.config.keepaliveMaxConcurrent}: ${evicted
          .map((item) => `${item.agentId}:${item.sessionId}`)
          .join(', ')}`
      );
    }
  }

  public async runKeepaliveTick(): Promise<void> {
    await this.personalAgent.tickBot();
    const now = Date.now();
    for (const ws of this.workspaceManager.list()) {
      if (this.isPersonalOrBotWorkspace(ws)) {
        ws.clearKeepaliveSessions();
        continue;
      }
      ws.refreshKeepaliveSessionStates();
    }
    this.enforceGlobalKeepaliveLimit();

    for (const ws of this.workspaceManager.list()) {
      if (this.isPersonalOrBotWorkspace(ws)) {
        continue;
      }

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
        const tickNow = Date.now();
        if (
          ws.getRuntime(item.agentId).store.isSessionStreaming(item.sessionId) ||
          !ws.keepalive.isSessionDue(item.agentId, item.sessionId, tickNow)
        ) {
          continue;
        }
        const promptText = ws.keepalive.markPingStarted(item.agentId, item.sessionId, tickNow);
        if (!promptText) {
          continue;
        }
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
              timestamp: tickNow,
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
    writer: Socket.Writer,
    id: string,
    method: DaemonRpcMethod,
    rawParams: unknown,
    auth: WsAuthContext = { isLoopback: false, token: null }
  ): Promise<void> {
    try {
      const data = await this.dispatchRpc(method, rawParams, auth);
      this.sendWs(writer, { type: 'res', id, ok: true, data });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.sendWs(writer, { type: 'res', id, ok: false, error: message });
    }
  }

  private async dispatchRpc(
    method: DaemonRpcMethod,
    rawParams: unknown,
    auth: { isLoopback: boolean; token: string | null } = { isLoopback: false, token: null }
  ): Promise<unknown> {
    switch (method) {
      case 'workspace/init': {
        const params = this.decodeRpcParams(method, rawParams);
        const ws = this.workspaceManager.getOrCreate(params.cwd);
        this.rememberWorkspace(ws.cwd);
        const agentId: AgentId = params.agentId ?? this.config.defaultAgent;
        const rt = ws.getRuntime(agentId);
        const [slashCommands, gitBranch, githubRepo] = await Promise.all([
          ws.getSlashCommands(agentId),
          ws.getGitBranch(),
          ws.getGitHubRepo(),
        ]);
        const result: DaemonRpcResponseMap['workspace/init'] = {
          workspaceKey: ws.workspaceKey,
          config: this.config,
          agentId,
          connectionState: rt.backend.connectionState,
          connectionError: rt.backend.connectionError,
          sessions: rt.store.getSessions(),
          sessionConfig: ws.getInitialSessionConfig(agentId),
          slashCommands,
          gitBranch,
          githubRepo,
          keepalivePaused: ws.keepalive.isPaused(),
        };
        return result;
      }

      case 'sessions/sync': {
        const params = this.decodeRpcParams(method, rawParams);
        const ws = this.workspaceManager.getOrCreate(params.cwd);
        this.rememberWorkspace(ws.cwd);
        const sessions = await ws.syncSessions(params.agentId);
        this.broadcastToWorkspace(ws.workspaceKey, params.agentId, {
          type: 'daemon/sessionsUpdated',
          payload: { sessions },
        });
        return { sessions } satisfies DaemonRpcResponseMap['sessions/sync'];
      }

      case 'sessions/listAll': {
        const params = this.decodeRpcParams(method, rawParams);
        const ws = this.workspaceManager.getOrCreate(params.cwd);
        this.rememberWorkspace(ws.cwd);
        const sessions = await ws.listAllHistorySessions();
        return { sessions } satisfies DaemonRpcResponseMap['sessions/listAll'];
      }

      case 'sessions/create': {
        const params = this.decodeRpcParams(method, rawParams);
        const ws = this.workspaceManager.getOrCreate(params.cwd);
        this.rememberWorkspace(ws.cwd);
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
        const params = this.decodeRpcParams(method, rawParams);
        const ws = this.workspaceManager.getOrCreate(params.cwd);
        this.rememberWorkspace(ws.cwd);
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
        const params = this.decodeRpcParams(method, rawParams);
        const ws = this.workspaceManager.getOrCreate(params.cwd);
        await ws.deleteSession(params.agentId, params.sessionId);
        ws.removeKeepaliveSession(params.agentId, params.sessionId);
        const sessions = ws.getRuntime(params.agentId).store.getSessions();
        this.broadcastToWorkspace(ws.workspaceKey, params.agentId, {
          type: 'daemon/sessionsUpdated',
          payload: { sessions },
        });
        return { sessions } satisfies DaemonRpcResponseMap['sessions/delete'];
      }

      case 'prompt/send': {
        const params = this.decodeRpcParams(method, rawParams);
        const ws = this.workspaceManager.getOrCreate(params.cwd);
        this.personalAgent.handleUserManualPrompt(ws.workspaceKey, params.agentId, params.sessionId);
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
            ...(params.historyRefs && params.historyRefs.length > 0
              ? { historyRefs: params.historyRefs }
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
            params.skillRefs,
            params.historyRefs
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
        const params = this.decodeRpcParams(method, rawParams);
        const ws = this.workspaceManager.getOrCreate(params.cwd);
        await ws.cancelTurn(params.agentId, params.sessionId);
        return { ok: true } satisfies DaemonRpcResponseMap['prompt/cancel'];
      }

      case 'config/setOption': {
        const params = this.decodeRpcParams(method, rawParams);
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
        const params = this.decodeRpcParams(method, rawParams);
        const config = this.updateConfig(params.patch);
        return { config } satisfies DaemonRpcResponseMap['config/update'];
      }

      case 'keepalive/togglePause': {
        const params = this.decodeRpcParams(method, rawParams);
        if (!params.cwd) {
          const paused = typeof params.paused === 'boolean' ? params.paused : !this.workspaceManager.isGlobalKeepalivePaused();
          this.workspaceManager.setGlobalKeepalivePaused(paused);
          for (const ws of this.workspaceManager.list()) {
            this.broadcastKeepaliveStatusesForWorkspace(ws);
          }
          return { paused } satisfies DaemonRpcResponseMap['keepalive/togglePause'];
        }
        const ws = this.workspaceManager.getOrCreate(params.cwd);
        const paused =
          typeof params.paused === 'boolean'
            ? (ws.keepalive.setPaused(params.paused), params.paused)
            : ws.keepalive.togglePaused();
        this.broadcastKeepaliveStatusesForWorkspace(ws);
        return { paused } satisfies DaemonRpcResponseMap['keepalive/togglePause'];
      }

      case 'quota/get': {
        const params = this.decodeRpcParams(method, rawParams);
        const quota = await this.quotaCache.getForModel(params.modelId, {
          force: params.force,
          cwd: params.cwd,
        });
        return { quota } satisfies DaemonRpcResponseMap['quota/get'];
      }

      case 'git/branch': {
        const params = this.decodeRpcParams(method, rawParams);
        const ws = this.workspaceManager.getOrCreate(params.cwd);
        const branch = await ws.getGitBranch();
        return { branch } satisfies DaemonRpcResponseMap['git/branch'];
      }

      case 'slashCommands/get': {
        const params = this.decodeRpcParams(method, rawParams);
        const ws = this.workspaceManager.getOrCreate(params.cwd);
        const commands = await ws.getSlashCommands(params.agentId);
        return { commands } satisfies DaemonRpcResponseMap['slashCommands/get'];
      }

      case 'dashboard/get': {
        const params = this.decodeRpcParams(method, rawParams);
        const range = params.range ?? 'day';
        return this.buildDashboardPayload(range);
      }

      case 'dashboard/focus': {
        const params = this.decodeRpcParams(method, rawParams);
        const delivered = this.broadcastToWorkspace(
          normalizeWorkspacePath(params.workspaceKey),
          params.agentId,
          {
            type: 'daemon/focusSession',
            payload: { agentId: params.agentId, sessionId: params.sessionId },
          }
        );
        return { ok: true, delivered } satisfies DaemonRpcResponseMap['dashboard/focus'];
      }

      case 'dashboard/updateConfig': {
        const params = this.decodeRpcParams(method, rawParams);
        const updated = this.updateConfig(params);
        for (const ws of this.workspaceManager.list()) {
          this.broadcastKeepaliveStatusesForWorkspace(ws);
        }
        return {
          ok: true,
          keepaliveConfig: {
            enabledAgents: updated.keepaliveAgents,
            intervalSeconds: updated.keepaliveIntervalSeconds,
            maxDurationMinutes: updated.keepaliveMaxDurationMinutes,
            maxConcurrent: updated.keepaliveMaxConcurrent,
          },
        } satisfies DaemonRpcResponseMap['dashboard/updateConfig'];
      }

      case 'keepalive/session': {
        const params = this.decodeRpcParams(method, rawParams);
        const applied = this.workspaceManager.setSessionKeepaliveEnabled(
          params.workspaceKey,
          params.agentId,
          params.sessionId,
          params.enabled
        );
        if (params.enabled) {
          this.enforceGlobalKeepaliveLimit();
        }
        if (applied) {
          const ws = this.findWorkspaceByKey(params.workspaceKey);
          const status = ws?.getKeepaliveStatus(params.agentId, params.sessionId) ?? null;
          if (status) {
            this.broadcastToWorkspace(params.workspaceKey, params.agentId, {
              type: 'daemon/keepaliveStatus',
              payload: { sessionId: params.sessionId, status },
            });
          }
        }
        return { ok: true, enabled: params.enabled } satisfies DaemonRpcResponseMap['keepalive/session'];
      }

      case 'keepalive/bulk': {
        const params = this.decodeRpcParams(method, rawParams);
        const updatedCount = this.workspaceManager.setAllSessionsKeepaliveEnabled(params.enabled);
        if (params.enabled) {
          this.enforceGlobalKeepaliveLimit();
        }
        for (const ws of this.workspaceManager.list()) {
          this.broadcastKeepaliveStatusesForWorkspace(ws);
        }
        return {
          ok: true,
          enabled: params.enabled,
          updatedCount,
        } satisfies DaemonRpcResponseMap['keepalive/bulk'];
      }

      case 'quotas/refresh': {
        const quotas = await this.quotaCache.getAll({ force: true });
        return { ok: true, quotas } satisfies DaemonRpcResponseMap['quotas/refresh'];
      }

      case 'workspaces/list': {
        return {
          workspaces: this.listKnownWorkspaces(),
        } satisfies DaemonRpcResponseMap['workspaces/list'];
      }

      case 'workspaces/add': {
        const params = this.decodeRpcParams(method, rawParams);
        const workspace = this.addKnownWorkspace(params.cwd);
        return { ok: true, workspace } satisfies DaemonRpcResponseMap['workspaces/add'];
      }

      case 'workspaces/remove': {
        const params = this.decodeRpcParams(method, rawParams);
        return {
          ok: true,
          removed: this.removeKnownWorkspace(params.cwd),
        } satisfies DaemonRpcResponseMap['workspaces/remove'];
      }

      case 'pairing/get': {
        return this.runPairing(
          Effect.gen(function* () {
            const pairing = yield* PairingService;
            const lan = yield* pairing.getLanInfo;
            const tokens = yield* pairing.listTokens(auth.isLoopback);
            return { lan, tokens } satisfies DaemonRpcResponseMap['pairing/get'];
          })
        );
      }

      case 'pairing/setLan': {
        return this.runPairing(
          Effect.gen(function* () {
            const params = yield* Schema.decodeUnknownEffect(
              DaemonRpcRequestSchemas['pairing/setLan']
            )(rawParams);
            const pairing = yield* PairingService;
            const lan = yield* pairing.setLanEnabled(params.enabled, auth.isLoopback);
            return { ok: true, lan } satisfies DaemonRpcResponseMap['pairing/setLan'];
          })
        );
      }

      case 'pairing/createToken': {
        return this.runPairing(
          Effect.gen(function* () {
            const params = yield* Schema.decodeUnknownEffect(
              DaemonRpcRequestSchemas['pairing/createToken']
            )(rawParams ?? {});
            const pairing = yield* PairingService;
            const created = yield* pairing.createToken(params.label, auth.isLoopback);
            const lan = yield* pairing.getLanInfo;
            const pairingUrls = lan.urls.map(
              (u) => `${u}?token=${encodeURIComponent(created.token)}`
            );
            return {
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
            } satisfies DaemonRpcResponseMap['pairing/createToken'];
          })
        );
      }

      case 'pairing/revokeToken': {
        return this.runPairing(
          Effect.gen(function* () {
            const params = yield* Schema.decodeUnknownEffect(
              DaemonRpcRequestSchemas['pairing/revokeToken']
            )(rawParams);
            const pairing = yield* PairingService;
            const removed = yield* pairing.revokeToken(params.id, auth.isLoopback);
            if (!removed) {
              return yield* Effect.fail(new Error('Token not found'));
            }
            return { ok: true, id: params.id } satisfies DaemonRpcResponseMap['pairing/revokeToken'];
          })
        );
      }

      case 'personalAgent/bot': {
        return this.personalAgent.botCommand(this.decodeRpcParams(method, rawParams));
      }

      case 'personalAgent/get': {
        const params = this.decodeRpcParams(method, rawParams);
        return this.personalAgent.getState(params.personalAgentId);
      }

      case 'personalAgent/updateProfile': {
        const params = this.decodeRpcParams(method, rawParams);
        const profile = this.personalAgent.updateProfile(params);
        return { profile } satisfies DaemonRpcResponseMap['personalAgent/updateProfile'];
      }

      case 'personalAgent/send': {
        const params = this.decodeRpcParams(method, rawParams);
        return this.personalAgent.sendMessage({
          personalAgentId: params.personalAgentId,
          prompt: params.prompt as string | ContentBlock[],
          displayPrompt: params.displayPrompt,
        });
      }

      case 'personalAgent/cancel': {
        const params = this.decodeRpcParams(method, rawParams);
        return this.personalAgent.cancelTurn(params.personalAgentId);
      }

      case 'personalAgent/newChat': {
        const params = this.decodeRpcParams(method, rawParams);
        return this.personalAgent.newChat(params.personalAgentId);
      }

      case 'personalAgent/switchChat': {
        const params = this.decodeRpcParams(method, rawParams);
        return this.personalAgent.switchChat(params.sessionId, params.personalAgentId);
      }

      case 'personalAgent/configSetOption': {
        const params = this.decodeRpcParams(method, rawParams);
        const sessionConfig = await this.personalAgent.setConfigOption(params);
        return { sessionConfig } satisfies DaemonRpcResponseMap['personalAgent/configSetOption'];
      }

      case 'personalAgent/tasks/create': {
        const params = this.decodeRpcParams(method, rawParams);
        const task = this.personalAgent.createTask(params);
        return { task } satisfies DaemonRpcResponseMap['personalAgent/tasks/create'];
      }

      case 'personalAgent/tasks/update': {
        const params = this.decodeRpcParams(method, rawParams);
        const task = this.personalAgent.updateTask(params.id, params);
        return { task } satisfies DaemonRpcResponseMap['personalAgent/tasks/update'];
      }

      case 'personalAgent/tasks/delete': {
        const params = this.decodeRpcParams(method, rawParams);
        this.personalAgent.deleteTask(params.id);
        return { ok: true, id: params.id } satisfies DaemonRpcResponseMap['personalAgent/tasks/delete'];
      }

      case 'personalAgent/tasks/control': {
        const params = this.decodeRpcParams(method, rawParams);
        const task = await this.personalAgent.controlTask(params.id, params.action);
        return { task } satisfies DaemonRpcResponseMap['personalAgent/tasks/control'];
      }

      case 'personalAgent/tasks/getReceipt': {
        const params = this.decodeRpcParams(method, rawParams);
        return this.personalAgent.getTaskReceipt(params.id);
      }

      case 'personalAgent/approvals/create': {
        const params = this.decodeRpcParams(method, rawParams);
        const approval = this.personalAgent.createApproval(params);
        return { approval } satisfies DaemonRpcResponseMap['personalAgent/approvals/create'];
      }

      case 'personalAgent/approvals/decide': {
        const params = this.decodeRpcParams(method, rawParams);
        const result = await this.personalAgent.decideApproval(params);
        await this.personalAgent.tickBot();
        return result;
      }

      case 'personalAgent/memories/create': {
        const params = this.decodeRpcParams(method, rawParams);
        const memory = this.personalAgent.createMemory(params);
        return { memory } satisfies DaemonRpcResponseMap['personalAgent/memories/create'];
      }

      case 'personalAgent/memories/delete': {
        const params = this.decodeRpcParams(method, rawParams);
        this.personalAgent.deleteMemory(params.id);
        return { ok: true, id: params.id } satisfies DaemonRpcResponseMap['personalAgent/memories/delete'];
      }

      case 'personalAgent/summaries/compact': {
        const params = this.decodeRpcParams(method, rawParams);
        return this.personalAgent.compactSummaries(params.personalAgentId);
      }

      default:
        throw new Error(`Unknown RPC method: ${String(method)}`);
    }
  }
}
