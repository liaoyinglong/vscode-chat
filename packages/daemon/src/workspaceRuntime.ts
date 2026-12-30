import type { ContentBlock } from '@agentclientprotocol/sdk';
import {
  isSameCacheDrop,
  type AgentId,
  type AgentMessageFrom,
  CacheDropInfo,
  ContextUsageState,
  HistorySessionRef,
  HistorySessionSummary,
  KeepaliveSessionStatus,
  PersistedSession,
  PersistedTurnSkillRef,
  SessionConfigState,
  SlashCommandItem,
} from '@vscode-chat/shared/protocol';
import { AgyAcpClient } from './acpClient.js';
import type { AgentBackend, AgentEvent } from './agentBackend.js';
import {
  type DaemonConfig,
  type LastUsedAgentConfig,
  loadWorkspaceState,
  normalizeWorkspacePath,
  saveWorkspaceState,
  type WorkspacePersistedState,
} from './config.js';
import { KeepaliveManager, type OpenSessionDescriptor } from './keepalive.js';
import {
  formatHistoryRefsContext,
  prependHistoryContextToPrompt,
  type ReferencedHistorySessionInput,
} from './historyContext.js';
import {
  buildSessionConfigFromCache,
  loadCachedAgentModelConfig,
  saveCachedAgentModelConfig,
} from './modelConfigCache.js';
import type { ModelPricingService } from './modelPricingService.js';
import { AGENT_IDS } from '@vscode-chat/shared/protocol';
import { RpcBackend } from './rpcBackend.js';
import { type SessionReplyState, SessionStore } from './sessionStore.js';
import { mergeSlashItems, scanLocalSkills } from './skillScanner.js';
import {
  type AttachmentInput,
  type DailySessionUsageRow,
  type DailyUsageTotals,
  DuneSqliteStore,
  type SessionRangeUsageRow,
  type UsageRangeTotals,
} from './sqliteStore.js';
import { readGitBranch, readGitHubRepo } from './usageService.js';

const LOCAL_SKILLS_CACHE_TTL_MS = 60_000;

export function extractPromptImages(
  prompt: string | ContentBlock[],
  displayPrompt: string
): AttachmentInput[] {
  if (!Array.isArray(prompt)) {
    return [];
  }
  const tokens = Array.from(displayPrompt.matchAll(/\[#image\d+\]/g)).map((m) => m[0]);
  const images: AttachmentInput[] = [];
  for (const block of prompt) {
    if (block.type !== 'image' || typeof block.data !== 'string' || !block.data.trim()) {
      continue;
    }
    const index = images.length;
    images.push({
      token: tokens[index] ?? `[#image${index + 1}]`,
      mimeType: typeof block.mimeType === 'string' && block.mimeType ? block.mimeType : 'image/png',
      data: block.data,
    });
  }
  return images;
}

export interface AgentRuntime {
  agentId: AgentId;
  backend: AgentBackend;
  store: SessionStore;
  unsubscribeEvents: () => void;
  sessionsSyncInFlight: Promise<void> | null;
  localSkills: SlashCommandItem[];
  skillsLastScannedAt: number;
  skillsScanInFlight: Promise<void> | null;
}

export interface WorkspaceRuntimeEvent {
  workspaceKey: string;
  cwd: string;
  agentId: AgentId;
  event: AgentEvent;
}

export type WorkspaceEventListener = (evt: WorkspaceRuntimeEvent) => void;

export type AgentBackendCreator = (
  agentId: AgentId,
  opts: { cwd: string; command: string; onLog: (msg: string) => void }
) => AgentBackend;

export interface WorkspaceRuntimeOptions {
  cwd: string;
  homeDir?: string;
  sqliteStore: DuneSqliteStore;
  getConfig: () => DaemonConfig;
  modelPricing?: Pick<ModelPricingService, 'estimateCost'>;
  createBackend?: AgentBackendCreator;
  log?: (msg: string) => void;
  onEvent?: WorkspaceEventListener;
  onKeepaliveActivity?: () => void;
}

export class WorkspaceRuntime {
  public readonly workspaceKey: string;
  public readonly cwd: string;
  private readonly homeDir?: string;
  private readonly sqliteStore: DuneSqliteStore;
  private readonly getConfig: () => DaemonConfig;
  private readonly modelPricing?: Pick<ModelPricingService, 'estimateCost'>;
  private readonly createBackend?: AgentBackendCreator;
  private readonly log: (msg: string) => void;
  private readonly onEvent?: WorkspaceEventListener;
  private readonly onKeepaliveActivity?: () => void;
  private readonly persistedState: WorkspacePersistedState;
  private readonly runtimes: Record<AgentId, AgentRuntime>;
  private readonly lastSeenUsage = new Map<
    string,
    { inputTokens: number; outputTokens: number; cacheReadTokens: number; costUsd: number | null }
  >();
  private readonly lastPersistedCacheDrop = new Map<string, CacheDropInfo>();
  public readonly keepalive: KeepaliveManager;

  constructor(options: WorkspaceRuntimeOptions) {
    this.cwd = options.cwd;
    this.workspaceKey = normalizeWorkspacePath(options.cwd);
    this.homeDir = options.homeDir;
    this.sqliteStore = options.sqliteStore;
    this.getConfig = options.getConfig;
    this.modelPricing = options.modelPricing;
    this.createBackend = options.createBackend;
    this.log = options.log ?? (() => {});
    this.onEvent = options.onEvent;
    this.onKeepaliveActivity = options.onKeepaliveActivity;
    this.persistedState = loadWorkspaceState(this.cwd, this.homeDir);

    const cfg = this.getConfig();
    this.keepalive = new KeepaliveManager({
      enabledAgents: cfg.keepaliveAgents,
      intervalSeconds: cfg.keepaliveIntervalSeconds,
      maxDurationMinutes: cfg.keepaliveMaxDurationMinutes,
      maxConcurrent: cfg.keepaliveMaxConcurrent,
    });
    for (const disabled of this.sqliteStore.listDisabledKeepaliveSessions(this.workspaceKey)) {
      this.keepalive.setSessionPaused(disabled.agentId, disabled.sessionId, true);
    }

    this.runtimes = Object.fromEntries(
      AGENT_IDS.map((agentId) => [agentId, this.createAgentRuntime(agentId)])
    ) as Record<AgentId, AgentRuntime>;
  }

  private createAgentRuntime(agentId: AgentId): AgentRuntime {
    const cfg = this.getConfig();
    const lastUsed = this.persistedState.lastUsedConfig[agentId];
    const defaultModel = lastUsed?.model || cfg.defaultModel;
    const defaultEffort = lastUsed?.effort || cfg.defaultEffort;

    const handleEvent = (event: AgentEvent) => {
      this.applyAgentEventToStore(agentId, event);
      this.onEvent?.({
        workspaceKey: this.workspaceKey,
        cwd: this.cwd,
        agentId,
        event,
      });
    };

    const backendOpts = {
      cwd: this.cwd,
      command:
        agentId === 'pi' ? cfg.piCommand : agentId === 'omp' ? cfg.ompCommand : cfg.agyCommand,
      onLog: (msg: string) => this.log(`[${this.workspaceKey}][${agentId}] ${msg}`),
    };
    const backend: AgentBackend = this.createBackend
      ? this.createBackend(agentId, backendOpts)
      : agentId === 'pi' || agentId === 'omp'
        ? new RpcBackend({ agentId, ...backendOpts })
        : new AgyAcpClient(backendOpts);

    backend.setDefaultConfig({ defaultModel, defaultEffort });
    const unsubscribeEvents = backend.onEvent(handleEvent);

    const store = new SessionStore(
      this.persistedState.hiddenSessionIds[agentId],
      this.persistedState.sessionSummaries[agentId]
    );

    return {
      agentId,
      backend,
      store,
      unsubscribeEvents,
      sessionsSyncInFlight: null,
      localSkills: [],
      skillsLastScannedAt: 0,
      skillsScanInFlight: null,
    };
  }

  private applyAgentEventToStore(agentId: AgentId, event: AgentEvent): void {
    const runtime = this.runtimes[agentId];
    if (!runtime) {
      return;
    }
    switch (event.type) {
      case 'acp/agentMessageChunk':
        runtime.store.appendAssistantChunk(event.payload.sessionId, event.payload.text);
        this.keepalive.recordAgentActivity(agentId, event.payload.sessionId);
        break;
      case 'acp/agentThoughtChunk':
        runtime.store.appendThoughtChunk(event.payload.sessionId, event.payload.text);
        this.keepalive.recordAgentActivity(agentId, event.payload.sessionId);
        break;
      case 'acp/toolCall':
        runtime.store.upsertToolCall(event.payload.sessionId, event.payload);
        this.keepalive.recordAgentActivity(agentId, event.payload.sessionId);
        break;
      case 'acp/turnFinished':
        runtime.store.finishTurn(event.payload.sessionId, event.payload.stopReason);
        this.persistSummaries(agentId);
        this.keepalive.recordTurnFinished(agentId, event.payload.sessionId);
        break;
      case 'acp/error':
        if (event.payload.sessionId) {
          runtime.store.recordError(event.payload.sessionId, event.payload.message);
          this.keepalive.recordTurnError(agentId, event.payload.sessionId, event.payload.message);
        }
        break;
      case 'acp/usageUpdate':
        this.recordDailyUsageDelta(agentId, event.payload.sessionId, event.payload.usage);
        this.recordTurnCacheDrop(agentId, event.payload.sessionId, event.payload.usage);
        break;
      case 'acp/sessionConfig':
        if (event.payload.config.modelId || event.payload.config.effortId) {
          this.recordLastUsedConfig(agentId, {
            model: event.payload.config.modelId || undefined,
            effort: event.payload.config.effortId || undefined,
          });
        }
        saveCachedAgentModelConfig(agentId, event.payload.config, this.homeDir);
        break;
      default:
        break;
    }
  }

  public getRuntime(agentId: AgentId): AgentRuntime {
    return this.runtimes[agentId];
  }

  public applyConfig(cfg: DaemonConfig): void {
    this.keepalive.updateConfig({
      enabledAgents: cfg.keepaliveAgents,
      intervalSeconds: cfg.keepaliveIntervalSeconds,
      maxDurationMinutes: cfg.keepaliveMaxDurationMinutes,
      maxConcurrent: cfg.keepaliveMaxConcurrent,
    });
    for (const agentId of AGENT_IDS) {
      const rt = this.runtimes[agentId];
      const lastUsed = this.persistedState.lastUsedConfig[agentId];
      rt.backend.setDefaultConfig({
        defaultModel: lastUsed?.model || cfg.defaultModel,
        defaultEffort: lastUsed?.effort || cfg.defaultEffort,
      });
      rt.backend.updateCommand?.(
        agentId === 'pi' ? cfg.piCommand : agentId === 'omp' ? cfg.ompCommand : cfg.agyCommand
      );
    }
  }

  public persistSummaries(agentId: AgentId): void {
    const rt = this.runtimes[agentId];
    this.persistedState.sessionSummaries[agentId] = rt.store.getSessionSummaries();
    this.persistedState.hiddenSessionIds[agentId] = rt.store.getHiddenSessionIds();
    saveWorkspaceState(this.cwd, this.persistedState, this.homeDir);
  }

  public recordLastUsedConfig(agentId: AgentId, patch: LastUsedAgentConfig): void {
    const prev = this.persistedState.lastUsedConfig[agentId] ?? {};
    const next: LastUsedAgentConfig = {
      model: patch.model ?? prev.model,
      effort: patch.effort ?? prev.effort,
    };
    if (next.model === prev.model && next.effort === prev.effort) {
      return;
    }
    this.persistedState.lastUsedConfig[agentId] = next;
    saveWorkspaceState(this.cwd, this.persistedState, this.homeDir);
  }

  public async syncSessions(agentId: AgentId): Promise<PersistedSession[]> {
    const rt = this.runtimes[agentId];
    if (rt.sessionsSyncInFlight) {
      await rt.sessionsSyncInFlight;
      return rt.store.getSessions();
    }
    const task = (async () => {
      const remote = await rt.backend.listSessions();
      rt.store.syncFromAcp(remote);
      this.persistSummaries(agentId);
      this.persistSessionTitles(agentId);
    })();
    rt.sessionsSyncInFlight = task;
    try {
      await task;
    } finally {
      rt.sessionsSyncInFlight = null;
    }
    return rt.store.getSessions();
  }

  public async listAllHistorySessions(): Promise<HistorySessionSummary[]> {
    await Promise.allSettled(
      AGENT_IDS.map(async (agentId) => {
        const rt = this.runtimes[agentId];
        if (rt.store.getSessions().length === 0 || rt.backend.connectionState === 'ready') {
          await this.syncSessions(agentId);
        }
      })
    );

    const summaries: HistorySessionSummary[] = [];
    for (const agentId of AGENT_IDS) {
      for (const session of this.runtimes[agentId].store.getSessions()) {
        summaries.push({
          sessionId: session.id,
          agentId,
          title: session.title || 'New Thread',
          updatedAt: session.updatedAt,
          turnCount: session.turns.length,
        });
      }
    }
    summaries.sort((a, b) => b.updatedAt - a.updatedAt);
    return summaries;
  }

  public async ensureSessionLoaded(agentId: AgentId, sessionId: string): Promise<PersistedSession | null> {
    const rt = this.runtimes[agentId];
    if (!rt.store.isLoaded(sessionId) || !rt.backend.hasLiveSession(sessionId)) {
      const turns = await rt.backend.loadSession(sessionId);
      const sessionImages = this.sqliteStore.getSessionImages(
        this.workspaceKey,
        agentId,
        sessionId
      );
      const sessionCacheDrops = this.sqliteStore.getSessionCacheDrops(
        this.workspaceKey,
        agentId,
        sessionId
      );
      const hydratedTurns =
        sessionImages.size > 0 || sessionCacheDrops.size > 0
          ? turns.map((turn, idx) => {
              const images = turn.role === 'user' ? sessionImages.get(idx) : undefined;
              const cacheDrop = turn.role === 'assistant' ? sessionCacheDrops.get(idx) : undefined;
              if ((!images || images.length === 0) && !cacheDrop) {
                return turn;
              }
              return {
                ...turn,
                ...(images && images.length > 0 ? { images } : {}),
                ...(cacheDrop ? { cacheDrop } : {}),
              };
            })
          : turns;
      rt.store.setSessionTurns(sessionId, hydratedTurns);
      this.persistSummaries(agentId);
    }
    return rt.store.getSessions().find((s) => s.id === sessionId) ?? null;
  }

  public async createSession(agentId: AgentId): Promise<PersistedSession> {
    const rt = this.runtimes[agentId];
    const sessionId = await rt.backend.createSession();
    const session = rt.store.ensureSession(sessionId, false);
    this.persistSummaries(agentId);
    return session;
  }

  public async deleteSession(agentId: AgentId, sessionId: string): Promise<void> {
    const rt = this.runtimes[agentId];
    if (rt.backend.deleteSession) {
      await rt.backend.deleteSession(sessionId);
    }
    rt.store.removeSession(sessionId);
    this.sqliteStore.deleteSessionData(this.workspaceKey, agentId, sessionId);
    this.sqliteStore.runGarbageCollection();
    this.persistSummaries(agentId);
  }

  public async sendPrompt(
    agentId: AgentId,
    sessionId: string,
    prompt: string | ContentBlock[],
    displayPrompt: string,
    isKeepalive = false,
    skillRefs?: PersistedTurnSkillRef[],
    historyRefs?: HistorySessionRef[],
    agentMessageFrom?: AgentMessageFrom
  ): Promise<void> {
    const rt = this.runtimes[agentId];
    if (!rt.backend.hasLiveSession(sessionId)) {
      await rt.backend.loadSession(sessionId);
    }
    const promptImages = extractPromptImages(prompt, displayPrompt);
    const savedImages =
      promptImages.length > 0
        ? promptImages.map((img) => ({
            token: img.token,
            mimeType: img.mimeType,
            dataUrl: `data:${img.mimeType};base64,${img.data}`,
          }))
        : undefined;
    const userTurnIndex = rt.store.appendUserTurn(
      sessionId,
      displayPrompt,
      savedImages,
      skillRefs,
      historyRefs,
      agentMessageFrom
    );
    if (promptImages.length > 0) {
      try {
        this.sqliteStore.saveTurnImages({
          workspaceKey: this.workspaceKey,
          agentId,
          sessionId,
          turnIndex: userTurnIndex,
          images: promptImages,
        });
      } catch (err) {
        this.log(
          `[sqlite] failed to persist turn images: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
    this.persistSummaries(agentId);
    if (!isKeepalive) {
      const session = rt.store.getSessions().find((s) => s.id === sessionId);
      this.keepalive.recordUserPrompt(agentId, sessionId, session?.title ?? 'Thread');
      this.onKeepaliveActivity?.();
    }

    let finalPrompt = prompt;
    if (historyRefs && historyRefs.length > 0) {
      const referencedSessions: ReferencedHistorySessionInput[] = [];
      for (const ref of historyRefs) {
        try {
          const loaded = await this.ensureSessionLoaded(ref.agentId, ref.sessionId);
          if (loaded) {
            referencedSessions.push({
              title: loaded.title || ref.title,
              agentId: ref.agentId,
              turns: loaded.turns,
            });
          }
        } catch (err) {
          this.log(
            `[history] failed to load referenced session ${ref.agentId}:${ref.sessionId}: ${
              err instanceof Error ? err.message : String(err)
            }`
          );
        }
      }
      if (referencedSessions.length > 0) {
        const historyContext = formatHistoryRefsContext(referencedSessions);
        finalPrompt = prependHistoryContextToPrompt(prompt, historyContext);
      }
    }

    await rt.backend.sendPrompt(sessionId, finalPrompt);
  }

  public async cancelTurn(agentId: AgentId, sessionId: string): Promise<void> {
    await this.runtimes[agentId].backend.cancelTurn(sessionId);
  }

  public async setConfigOption(
    agentId: AgentId,
    sessionId: string,
    configId: string,
    value: string
  ): Promise<SessionConfigState | null> {
    const rt = this.runtimes[agentId];
    await rt.backend.setConfigOption(sessionId, configId, value);
    if (configId === 'model') {
      this.recordLastUsedConfig(agentId, { model: value });
    } else if (configId === 'reasoning_effort' || configId === 'effort') {
      this.recordLastUsedConfig(agentId, { effort: value });
    }
    return rt.backend.getSessionConfig(sessionId);
  }

  public getSessionConfig(agentId: AgentId, sessionId: string | null): SessionConfigState | null {
    return this.runtimes[agentId].backend.getSessionConfig(sessionId);
  }

  public getInitialSessionConfig(agentId: AgentId): SessionConfigState | null {
    const live = this.runtimes[agentId].backend.sessionConfig;
    if (live) {
      return live;
    }
    const cached = loadCachedAgentModelConfig(agentId, this.homeDir);
    if (!cached) {
      return null;
    }
    const cfg = this.getConfig();
    const lastUsed = this.persistedState.lastUsedConfig[agentId];
    return buildSessionConfigFromCache(cached, {
      modelId: lastUsed?.model || cfg.defaultModel,
      effortId: lastUsed?.effort || cfg.defaultEffort,
    });
  }

  public getSessionUsage(agentId: AgentId, sessionId: string | null): ContextUsageState | null {
    return this.runtimes[agentId].backend.getSessionUsage(sessionId);
  }

  public getSessionReplyState(agentId: AgentId, sessionId: string): SessionReplyState {
    return this.runtimes[agentId].store.getSessionReplyState(sessionId);
  }

  public getSessionTitle(agentId: AgentId, sessionId: string): string | null {
    const summaries = this.persistedState.sessionSummaries[agentId];
    if (!summaries) {
      return null;
    }
    const found = summaries.find((item) => item.id === sessionId);
    return found?.title?.trim() || null;
  }

  public getSessionCreatedAt(agentId: AgentId, sessionId: string): number | null {
    const live = this.runtimes[agentId].store
      .getSessionSummaries()
      .find((item) => item.id === sessionId);
    if (live && Number.isFinite(live.createdAt) && live.createdAt > 0) {
      return live.createdAt;
    }
    const persisted = this.persistedState.sessionSummaries[agentId]?.find(
      (item) => item.id === sessionId
    );
    return persisted && Number.isFinite(persisted.createdAt) && persisted.createdAt > 0
      ? persisted.createdAt
      : null;
  }

  public async getSlashCommands(agentId: AgentId): Promise<SlashCommandItem[]> {
    const rt = this.runtimes[agentId];
    const now = Date.now();
    if (now - rt.skillsLastScannedAt > LOCAL_SKILLS_CACHE_TTL_MS && !rt.skillsScanInFlight) {
      rt.skillsScanInFlight = scanLocalSkills(agentId, this.cwd)
        .then((skills) => {
          rt.localSkills = skills;
          rt.skillsLastScannedAt = Date.now();
        })
        .catch(() => {})
        .finally(() => {
          rt.skillsScanInFlight = null;
        });
    }
    if (rt.skillsScanInFlight && rt.localSkills.length === 0) {
      await rt.skillsScanInFlight;
    }
    const agentCommands = rt.backend.getAvailableCommands();
    return mergeSlashItems(agentCommands, rt.localSkills);
  }

  public async getGitBranch(): Promise<string | null> {
    return readGitBranch(this.cwd);
  }

  public async getGitHubRepo(): Promise<string | null> {
    return readGitHubRepo(this.cwd);
  }

  public refreshKeepaliveSessionStates(): void {
    const states: OpenSessionDescriptor[] = [];
    for (const tracked of this.keepalive.listSessions()) {
      const rt = this.runtimes[tracked.agentId];
      const session = rt.store.getSessions().find((s) => s.id === tracked.sessionId);
      states.push({
        agentId: tracked.agentId,
        sessionId: tracked.sessionId,
        title: session?.title ?? tracked.title,
        isStreaming: rt.store.isSessionStreaming(tracked.sessionId),
      });
    }
    this.keepalive.syncSessionStates(states);
  }

  public removeKeepaliveSession(agentId: AgentId, sessionId: string): boolean {
    return this.keepalive.removeSession(agentId, sessionId);
  }

  public clearKeepaliveSessions(): void {
    this.keepalive.clearSessions();
  }

  private persistSessionTitles(agentId: AgentId): void {
    const rt = this.runtimes[agentId];
    for (const session of rt.store.getSessions()) {
      const title = session.title?.trim();
      if (!title) {
        continue;
      }
      try {
        this.sqliteStore.updateSessionTitle({
          workspaceKey: this.workspaceKey,
          agentId,
          sessionId: session.id,
          title,
        });
      } catch (err) {
        this.log(
          `[sqlite] failed to persist session title: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
  }

  private recordTurnCacheDrop(
    agentId: AgentId,
    sessionId: string,
    usage: ContextUsageState
  ): void {
    const key = `${agentId}:${sessionId}`;
    const drop = usage.lastCacheDrop ?? null;
    if (!drop) {
      this.lastPersistedCacheDrop.delete(key);
      return;
    }
    const prev = this.lastPersistedCacheDrop.get(key);
    if (isSameCacheDrop(prev, drop)) {
      return;
    }
    this.lastPersistedCacheDrop.set(key, drop);
    const turnIndex = this.runtimes[agentId].store.setLastAssistantCacheDrop(sessionId, drop);
    if (turnIndex === null) {
      return;
    }
    try {
      this.sqliteStore.saveTurnCacheDrop({
        workspaceKey: this.workspaceKey,
        agentId,
        sessionId,
        turnIndex,
        cacheDrop: drop,
      });
    } catch (err) {
      this.log(
        `[sqlite] failed to persist turn cache drop: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  private recordDailyUsageDelta(
    agentId: AgentId,
    sessionId: string,
    usage: ContextUsageState
  ): void {
    const key = `${agentId}:${sessionId}`;
    const currentIn = Math.max(0, usage.inputTokens ?? 0);
    const currentOut = Math.max(0, usage.outputTokens ?? 0);
    const currentCacheRead = Math.max(0, usage.cacheReadTokens ?? 0);
    const currentCostUsd =
      typeof usage.costUsd === 'number' && Number.isFinite(usage.costUsd) && usage.costUsd > 0
        ? usage.costUsd
        : null;

    const prev = this.lastSeenUsage.get(key);
    this.lastSeenUsage.set(key, {
      inputTokens: currentIn,
      outputTokens: currentOut,
      cacheReadTokens: currentCacheRead,
      costUsd: currentCostUsd ?? prev?.costUsd ?? null,
    });

    const deltaIn = prev
      ? currentIn >= prev.inputTokens
        ? currentIn - prev.inputTokens
        : currentIn
      : currentIn;
    const deltaOut = prev
      ? currentOut >= prev.outputTokens
        ? currentOut - prev.outputTokens
        : currentOut
      : currentOut;
    const deltaCacheRead = prev
      ? currentCacheRead >= prev.cacheReadTokens
        ? currentCacheRead - prev.cacheReadTokens
        : currentCacheRead
      : currentCacheRead;

    let costUsd: number | null = null;
    let costSource: 'reported' | 'estimated' | null = null;
    if (currentCostUsd !== null) {
      const deltaCost =
        prev?.costUsd != null
          ? currentCostUsd >= prev.costUsd
            ? currentCostUsd - prev.costUsd
            : currentCostUsd
          : currentCostUsd;
      if (deltaCost > 0) {
        costUsd = deltaCost;
        costSource = 'reported';
      }
    } else if (deltaIn > 0 || deltaOut > 0 || deltaCacheRead > 0) {
      const cfg = this.getSessionConfig(agentId, sessionId);
      const estimate = this.modelPricing?.estimateCost(cfg?.modelId ?? null, cfg?.modelName ?? null, {
        inputTokens: deltaIn,
        outputTokens: deltaOut,
        cacheReadTokens: deltaCacheRead,
      });
      if (estimate && estimate.costUsd > 0) {
        costUsd = estimate.costUsd;
        costSource = 'estimated';
      }
    }

    if (deltaIn === 0 && deltaOut === 0 && deltaCacheRead === 0 && costUsd === null) {
      return;
    }

    try {
      this.sqliteStore.addDailyUsage({
        workspaceKey: this.workspaceKey,
        agentId,
        sessionId,
        title: this.getSessionTitle(agentId, sessionId),
        inputTokens: deltaIn,
        outputTokens: deltaOut,
        cacheReadTokens: deltaCacheRead,
        costUsd,
        costSource,
      });
    } catch (err) {
      this.log(
        `[sqlite] failed to persist daily usage: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  public getKeepaliveStatus(agentId: AgentId, sessionId: string | null): KeepaliveSessionStatus | null {
    if (!sessionId) {
      return null;
    }
    return this.keepalive.getSessionStatus(agentId, sessionId);
  }

  public resumeKeepaliveIfEligible(
    agentId: AgentId,
    sessionId: string,
    session: PersistedSession | null
  ): void {
    if (!session) {
      return;
    }
    const isStreaming = this.runtimes[agentId].store.isSessionStreaming(sessionId);
    this.keepalive.recordResumedSession(
      agentId,
      sessionId,
      session.title,
      session.updatedAt,
      session.turns.length > 0,
      Date.now(),
      isStreaming
    );
  }

  public setSessionKeepaliveEnabled(
    agentId: AgentId,
    sessionId: string,
    enabled: boolean
  ): KeepaliveSessionStatus | null {
    this.keepalive.setSessionPaused(agentId, sessionId, !enabled);
    this.sqliteStore.setSessionKeepaliveEnabled(this.workspaceKey, agentId, sessionId, enabled);
    if (enabled && !this.keepalive.getSessionStatus(agentId, sessionId)) {
      const rt = this.runtimes[agentId];
      const session = rt.store.getSessions().find((s) => s.id === sessionId);
      const title = session?.title ?? this.getSessionTitle(agentId, sessionId) ?? 'Thread';
      const isStreaming = rt.store.isSessionStreaming(sessionId);
      const now = Date.now();
      this.keepalive.recordResumedSession(agentId, sessionId, title, now, true, now, isStreaming);
    }
    return this.keepalive.getSessionStatus(agentId, sessionId);
  }

  public dispose(): void {
    for (const agentId of AGENT_IDS) {
      this.runtimes[agentId].unsubscribeEvents();
      this.runtimes[agentId].backend.dispose();
    }
  }
}

export interface WorkspaceRuntimeManagerOptions {
  homeDir?: string;
  sqliteStore?: DuneSqliteStore;
  getConfig: () => DaemonConfig;
  modelPricing?: Pick<ModelPricingService, 'estimateCost'>;
  createBackend?: AgentBackendCreator;
  log?: (msg: string) => void;
  onEvent?: WorkspaceEventListener;
  onKeepaliveActivity?: () => void;
}

export class WorkspaceRuntimeManager {
  private readonly workspaces = new Map<string, WorkspaceRuntime>();
  private readonly homeDir?: string;
  private readonly sqliteStore: DuneSqliteStore;
  private readonly ownsSqliteStore: boolean;
  private readonly getConfig: () => DaemonConfig;
  private readonly modelPricing?: Pick<ModelPricingService, 'estimateCost'>;
  private readonly createBackend?: AgentBackendCreator;
  private readonly log: (msg: string) => void;
  private readonly onEvent?: WorkspaceEventListener;
  private readonly onKeepaliveActivity?: () => void;
  private globalKeepalivePaused = false;

  constructor(options: WorkspaceRuntimeManagerOptions) {
    this.homeDir = options.homeDir;
    this.getConfig = options.getConfig;
    this.modelPricing = options.modelPricing;
    this.createBackend = options.createBackend;
    this.log = options.log ?? (() => {});
    this.onEvent = options.onEvent;
    this.onKeepaliveActivity = options.onKeepaliveActivity;
    if (options.sqliteStore) {
      this.sqliteStore = options.sqliteStore;
      this.ownsSqliteStore = false;
    } else {
      this.sqliteStore = new DuneSqliteStore({
        homeDir: this.homeDir,
        log: this.log,
      });
      this.ownsSqliteStore = true;
    }
  }

  public getOrCreate(cwd: string): WorkspaceRuntime {
    const key = normalizeWorkspacePath(cwd);
    const existing = this.workspaces.get(key);
    if (existing) {
      return existing;
    }
    const created = new WorkspaceRuntime({
      cwd,
      homeDir: this.homeDir,
      sqliteStore: this.sqliteStore,
      getConfig: this.getConfig,
      modelPricing: this.modelPricing,
      createBackend: this.createBackend,
      log: this.log,
      onEvent: this.onEvent,
      onKeepaliveActivity: this.onKeepaliveActivity,
    });
    if (this.globalKeepalivePaused) {
      created.keepalive.setPaused(true);
    }
    this.workspaces.set(key, created);
    return created;
  }

  public get(cwd: string): WorkspaceRuntime | undefined {
    return this.workspaces.get(normalizeWorkspacePath(cwd));
  }

  public release(cwd: string): void {
    const key = normalizeWorkspacePath(cwd);
    const ws = this.workspaces.get(key);
    if (ws) {
      this.workspaces.delete(key);
      ws.dispose();
    }
  }

  public list(): WorkspaceRuntime[] {
    return Array.from(this.workspaces.values());
  }

  public getDailyUsageSummary(date?: string): DailyUsageTotals {
    return this.sqliteStore.getDailyUsageSummary(date);
  }

  public getDailyUsageBySession(date?: string): DailySessionUsageRow[] {
    return this.sqliteStore.getDailyUsageBySession(date);
  }

  public getDailyUsageHistory(days = 14): DailyUsageTotals[] {
    return this.sqliteStore.getDailyUsageHistory(days);
  }

  public getUsageSummaryByRange(startDate: string, endDate: string): UsageRangeTotals {
    return this.sqliteStore.getUsageSummaryByRange(startDate, endDate);
  }

  public getUsageBySessionByRange(startDate: string, endDate: string): SessionRangeUsageRow[] {
    return this.sqliteStore.getUsageBySessionByRange(startDate, endDate);
  }

  public getDailyUsageSeriesByRange(startDate: string, endDate: string): DailyUsageTotals[] {
    return this.sqliteStore.getDailyUsageSeriesByRange(startDate, endDate);
  }

  public isGlobalKeepalivePaused(): boolean {
    const all = this.list();
    if (all.length === 0) {
      return this.globalKeepalivePaused;
    }
    return all.every((ws) => ws.keepalive.isPaused());
  }

  public setGlobalKeepalivePaused(paused: boolean): void {
    this.globalKeepalivePaused = paused;
    for (const ws of this.workspaces.values()) {
      ws.keepalive.setPaused(paused);
    }
  }

  public setAllSessionsKeepaliveEnabled(enabled: boolean): number {
    let updated = 0;
    for (const ws of this.workspaces.values()) {
      for (const session of ws.keepalive.listSessions()) {
        this.sqliteStore.setSessionKeepaliveEnabled(
          ws.workspaceKey,
          session.agentId,
          session.sessionId,
          enabled
        );
        ws.keepalive.setSessionPaused(session.agentId, session.sessionId, !enabled);
        updated += 1;
      }
    }
    return updated;
  }

  public setSessionKeepaliveEnabled(
    workspaceKey: string,
    agentId: AgentId,
    sessionId: string,
    enabled: boolean
  ): boolean {
    const ws = this.workspaces.get(workspaceKey);
    if (ws) {
      ws.setSessionKeepaliveEnabled(agentId, sessionId, enabled);
      return true;
    }
    this.sqliteStore.setSessionKeepaliveEnabled(workspaceKey, agentId, sessionId, enabled);
    return false;
  }

  /**
   * Enforces a global LRU cap on active (non-paused, non-capped) keepalive
   * sessions across all eligible workspaces.
   */
  public enforceGlobalKeepaliveLimit(
    maxConcurrent: number,
    isExcludedWorkspace?: (ws: WorkspaceRuntime) => boolean
  ): Array<{ workspaceKey: string; agentId: AgentId; sessionId: string }> {
    const limit = Math.max(1, Math.round(maxConcurrent));
    const active: Array<{
      ws: WorkspaceRuntime;
      agentId: AgentId;
      sessionId: string;
      lastUserActivityAt: number;
    }> = [];

    for (const ws of this.workspaces.values()) {
      if (isExcludedWorkspace?.(ws)) {
        continue;
      }
      for (const session of ws.keepalive.listSessions()) {
        if (!session.hasActivity || session.capped || session.paused) {
          continue;
        }
        active.push({
          ws,
          agentId: session.agentId,
          sessionId: session.sessionId,
          lastUserActivityAt: session.lastUserActivityAt,
        });
      }
    }

    if (active.length <= limit) {
      return [];
    }

    active.sort((a, b) => {
      if (b.lastUserActivityAt !== a.lastUserActivityAt) {
        return b.lastUserActivityAt - a.lastUserActivityAt;
      }
      const keyA = `${a.ws.workspaceKey}:${a.agentId}:${a.sessionId}`;
      const keyB = `${b.ws.workspaceKey}:${b.agentId}:${b.sessionId}`;
      return keyB.localeCompare(keyA);
    });

    const evicted: Array<{ workspaceKey: string; agentId: AgentId; sessionId: string }> = [];
    for (let i = limit; i < active.length; i += 1) {
      const item = active[i]!;
      if (item.ws.removeKeepaliveSession(item.agentId, item.sessionId)) {
        evicted.push({
          workspaceKey: item.ws.workspaceKey,
          agentId: item.agentId,
          sessionId: item.sessionId,
        });
      }
    }
    return evicted;
  }

  public applyConfig(cfg: DaemonConfig): void {
    for (const ws of this.workspaces.values()) {
      ws.applyConfig(cfg);
    }
  }

  public getSqliteStore(): DuneSqliteStore {
    return this.sqliteStore;
  }

  public disposeAll(): void {
    for (const ws of this.workspaces.values()) {
      ws.dispose();
    }
    this.workspaces.clear();
    if (this.ownsSqliteStore) {
      this.sqliteStore.close();
    }
  }
}
