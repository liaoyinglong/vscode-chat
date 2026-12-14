import * as crypto from 'node:crypto';
import type { ContentBlock } from '@agentclientprotocol/sdk';
import * as vscode from 'vscode';
import type {
  AgentDescriptor,
  AgentId,
  ChatUiSettings,
  ExtensionToWebviewMessage,
  SectionDisplayMode,
  SlashCommandItem,
  UsageQuotaState,
  WebviewToExtensionMessage,
} from '../shared/protocol.js';
import { AgyAcpClient } from './acpClient.js';
import type { AgentBackend } from './agentBackend.js';
import { openNativeDiff, openWorkspaceFile, registerDiffProvider } from './diffProvider.js';
import {
  clampKeepaliveConfig,
  DEFAULT_KEEPALIVE_AGENTS,
  DEFAULT_KEEPALIVE_INTERVAL_SECONDS,
  DEFAULT_KEEPALIVE_MAX_DURATION_MINUTES,
  KeepaliveManager,
  type OpenSessionDescriptor,
} from './keepalive.js';
import { PiBackend } from './piBackend.js';
import { ReviewCommentManager } from './reviewComments.js';
import { SessionStore, type CachedSessionSummary } from './sessionStore.js';
import { mergeSlashItems, scanLocalSkills } from './skillScanner.js';
import {
  readAgyUsageQuota,
  readGitBranch,
  resolveQuotaGroupKey,
  type QuotaGroupKey,
} from './usageService.js';
import {
  ChatSidebarViewProvider,
  openChatTabPanel,
  type WebviewRegistrationMeta,
} from './webviewHost.js';
import {
  buildPromptWithContext,
  formatReviewCommentsSection,
  searchWorkspaceFiles,
} from './workspaceContext.js';

const AVAILABLE_AGENTS: AgentDescriptor[] = [
  { id: 'agy', name: 'Antigravity', shortName: 'agy' },
  { id: 'pi', name: 'Pi', shortName: 'pi' },
];

function parseSectionMode(value: unknown): SectionDisplayMode {
  return value === 'expanded' || value === 'hidden' ? value : 'collapsed';
}

function parseAgentId(value: unknown): AgentId {
  return value === 'pi' ? 'pi' : 'agy';
}

function clampFontSize(value: unknown): number {
  const num = typeof value === 'number' && Number.isFinite(value) ? value : 14;
  return Math.min(24, Math.max(10, Math.round(num)));
}

function readChatSettings(): ChatUiSettings {
  const cfg = vscode.workspace.getConfiguration('vscodeChat');
  const keepalive = clampKeepaliveConfig({
    enabledAgents: cfg.get<AgentId[]>('keepaliveAgents', DEFAULT_KEEPALIVE_AGENTS),
    intervalSeconds: cfg.get<number>(
      'keepaliveIntervalSeconds',
      DEFAULT_KEEPALIVE_INTERVAL_SECONDS
    ),
    maxDurationMinutes: cfg.get<number>(
      'keepaliveMaxDurationMinutes',
      DEFAULT_KEEPALIVE_MAX_DURATION_MINUTES
    ),
  });
  return {
    defaultAgent: parseAgentId(cfg.get<string>('defaultAgent', 'agy')),
    piCommand: cfg.get<string>('piCommand', 'pi').trim() || 'pi',
    defaultModel: cfg.get<string>('defaultModel', '').trim(),
    defaultEffort: cfg.get<string>('defaultEffort', '').trim(),
    toolCallsDefaultState: parseSectionMode(cfg.get<string>('toolCallsDefaultState', 'collapsed')),
    thoughtDefaultState: parseSectionMode(cfg.get<string>('thoughtDefaultState', 'collapsed')),
    fontSize: clampFontSize(cfg.get<number>('fontSize', 14)),
    keepaliveAgents: keepalive.enabledAgents,
    keepaliveIntervalSeconds: keepalive.intervalSeconds,
    keepaliveMaxDurationMinutes: keepalive.maxDurationMinutes,
  };
}

const QUOTA_CACHE_KEY = 'vscodeChat.quotaCache.v1';
const LOCAL_SKILLS_CACHE_TTL_MS = 60_000;

function normalizeWorkspaceKey(cwd: string): string {
  const normalized = cwd.replace(/\\/g, '/').replace(/\/+$/, '');
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

interface AgentRuntime {
  backend: AgentBackend;
  store: SessionStore;
  sessionsSyncInFlight: Promise<void> | null;
  localSkills: SlashCommandItem[];
  skillsLastScannedAt: number;
  skillsScanInFlight: Promise<void> | null;
}

export function activate(context: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel('VSCode Chat');
  const workspaceCwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? process.cwd();
  const workspaceCacheScope = crypto
    .createHash('sha256')
    .update(normalizeWorkspaceKey(workspaceCwd))
    .digest('hex')
    .slice(0, 12);
  const diffProvider = registerDiffProvider(context);
  let currentSettings = readChatSettings();

  interface LastUsedAgentConfig {
    model?: string;
    effort?: string;
  }

  const lastUsedConfigKey = (agentId: AgentId) => `vscodeChat.lastUsedConfig.${agentId}`;
  const lastUsedConfigs: Record<AgentId, LastUsedAgentConfig> = {
    agy: context.globalState.get<LastUsedAgentConfig>(lastUsedConfigKey('agy'), {}),
    pi: context.globalState.get<LastUsedAgentConfig>(lastUsedConfigKey('pi'), {}),
  };

  const resolveEffectiveDefaults = (
    agentId: AgentId
  ): { defaultModel?: string; defaultEffort?: string } => {
    const saved = lastUsedConfigs[agentId];
    return {
      defaultModel:
        saved.model?.trim() ||
        (agentId === 'agy' ? currentSettings.defaultModel : '') ||
        undefined,
      defaultEffort: saved.effort?.trim() || currentSettings.defaultEffort || undefined,
    };
  };

  const getEffectiveSettingsForAgent = (agentId: AgentId): ChatUiSettings => {
    const eff = resolveEffectiveDefaults(agentId);
    return {
      ...currentSettings,
      defaultModel: eff.defaultModel ?? '',
      defaultEffort: eff.defaultEffort ?? '',
    };
  };

  const agyBackend = new AgyAcpClient({
    agentId: 'agy',
    cwd: workspaceCwd,
    onLog: (line) => output.appendLine(line),
  });
  const piBackend = new PiBackend({
    command: currentSettings.piCommand,
    cwd: workspaceCwd,
    onLog: (line) => output.appendLine(line),
  });
  agyBackend.setDefaultConfig(resolveEffectiveDefaults('agy'));
  piBackend.setDefaultConfig(resolveEffectiveDefaults('pi'));

  const hiddenKey = (agentId: AgentId) => `vscodeChat.hiddenSessions.${agentId}`;
  const sessionSummariesKey = (agentId: AgentId) =>
    `vscodeChat.sessionSummaries.${workspaceCacheScope}.${agentId}`;
  const localSkillsCacheKey = (agentId: AgentId) =>
    `vscodeChat.localSkills.${workspaceCacheScope}.${agentId}`;

  const loadCachedSummaries = (agentId: AgentId): CachedSessionSummary[] => {
    const raw = context.workspaceState.get<CachedSessionSummary[]>(sessionSummariesKey(agentId), []);
    return Array.isArray(raw) ? raw : [];
  };

  const loadCachedSkills = (agentId: AgentId): SlashCommandItem[] => {
    const raw = context.workspaceState.get<SlashCommandItem[]>(localSkillsCacheKey(agentId), []);
    return Array.isArray(raw) ? raw : [];
  };

  const persistSessionSummaries = (agentId: AgentId): void => {
    void context.workspaceState.update(
      sessionSummariesKey(agentId),
      runtimes[agentId].store.getSessionSummaries()
    );
  };

  const runtimes: Record<AgentId, AgentRuntime> = {
    agy: {
      backend: agyBackend,
      store: new SessionStore(
        context.workspaceState.get<string[]>(hiddenKey('agy'), []),
        loadCachedSummaries('agy')
      ),
      sessionsSyncInFlight: null,
      localSkills: loadCachedSkills('agy'),
      skillsLastScannedAt: 0,
      skillsScanInFlight: null,
    },
    pi: {
      backend: piBackend,
      store: new SessionStore(
        context.workspaceState.get<string[]>(hiddenKey('pi'), []),
        loadCachedSummaries('pi')
      ),
      sessionsSyncInFlight: null,
      localSkills: loadCachedSkills('pi'),
      skillsLastScannedAt: 0,
      skillsScanInFlight: null,
    },
  };
  const keepalive = new KeepaliveManager({
    enabledAgents: currentSettings.keepaliveAgents,
    intervalSeconds: currentSettings.keepaliveIntervalSeconds,
    maxDurationMinutes: currentSettings.keepaliveMaxDurationMinutes,
  });

  type WebviewSender = (msg: ExtensionToWebviewMessage) => void;
  interface WebviewViewState {
    agentId: AgentId;
    activeSessionId: string | null;
    placement: 'sidebar' | 'tab';
    unreadCount: number;
    setTitle?: (title: string) => void;
    setBadge?: (badge: vscode.ViewBadge | undefined) => void;
    isVisible: () => boolean;
    reveal?: () => void;
  }

  const webviewStates = new Map<WebviewSender, WebviewViewState>();
  const activeKeepaliveTurns = new Set<string>();
  const statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  statusBarItem.command = 'vscodeChat.focusAttention';
  const rawQuotaCache = context.globalState.get<Partial<Record<QuotaGroupKey, UsageQuotaState>>>(
    QUOTA_CACHE_KEY,
    {}
  );
  const quotaCacheByGroup: Partial<Record<QuotaGroupKey, UsageQuotaState>> =
    rawQuotaCache && typeof rawQuotaCache === 'object' ? { ...rawQuotaCache } : {};
  const initialQuotaGroup = resolveQuotaGroupKey(resolveEffectiveDefaults('agy').defaultModel);
  let lastActiveWebview: WebviewSender | null = null;
  let latestGitBranch: string | null = null;
  let latestQuota: UsageQuotaState | null = quotaCacheByGroup[initialQuotaGroup] ?? null;
  let telemetryInFlight: Promise<void> | null = null;

  const resolveReviewTargetWebview = (): WebviewSender | null => {
    if (lastActiveWebview && webviewStates.has(lastActiveWebview)) {
      return lastActiveWebview;
    }
    const first = webviewStates.keys().next();
    return first.done ? null : first.value;
  };

  let reviewComments: ReviewCommentManager;

  const syncReviewCommentsToViews = (): void => {
    const comments = reviewComments.getComments();
    const target = resolveReviewTargetWebview();
    for (const send of webviewStates.keys()) {
      send({
        type: 'host/reviewCommentsUpdated',
        payload: { comments: send === target ? comments : [] },
      });
    }
  };

  reviewComments = new ReviewCommentManager(workspaceCwd, () => {
    syncReviewCommentsToViews();
  });

  const markWebviewActive = (post: WebviewSender): void => {
    if (!webviewStates.has(post) || lastActiveWebview === post) {
      return;
    }
    lastActiveWebview = post;
    syncReviewCommentsToViews();
  };

  const broadcastAll = (msg: ExtensionToWebviewMessage): void => {
    for (const send of webviewStates.keys()) {
      send(msg);
    }
  };

  const broadcastToAgent = (agentId: AgentId, msg: ExtensionToWebviewMessage): void => {
    for (const [send, view] of webviewStates.entries()) {
      if (view.agentId === agentId) {
        send(msg);
      }
    }
  };

  const getMergedSlashItems = (agentId: AgentId): SlashCommandItem[] => {
    const runtime = runtimes[agentId];
    return mergeSlashItems(runtime.backend.getAvailableCommands(), runtime.localSkills);
  };

  const broadcastSlashItemsForAgent = (agentId: AgentId): void => {
    broadcastToAgent(agentId, {
      type: 'host/slashItemsUpdated',
      payload: {
        agentId,
        items: getMergedSlashItems(agentId),
      },
    });
  };

  const refreshLocalSkillsForAgent = async (
    agentId: AgentId,
    force = false
  ): Promise<void> => {
    const runtime = runtimes[agentId];
    if (
      !force &&
      runtime.skillsLastScannedAt > 0 &&
      Date.now() - runtime.skillsLastScannedAt < LOCAL_SKILLS_CACHE_TTL_MS
    ) {
      return;
    }
    if (runtime.skillsScanInFlight) {
      return runtime.skillsScanInFlight;
    }
    runtime.skillsScanInFlight = (async () => {
      try {
        runtime.localSkills = await scanLocalSkills(agentId, workspaceCwd);
        runtime.skillsLastScannedAt = Date.now();
        void context.workspaceState.update(localSkillsCacheKey(agentId), runtime.localSkills);
        broadcastSlashItemsForAgent(agentId);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        output.appendLine(`[${agentId}:scanLocalSkills] ${msg}`);
      }
    })().finally(() => {
      runtime.skillsScanInFlight = null;
    });
    return runtime.skillsScanInFlight;
  };

  void refreshLocalSkillsForAgent('agy', true);
  void refreshLocalSkillsForAgent('pi', true);

  const broadcastKeepaliveStatuses = (): void => {
    for (const [send, view] of webviewStates.entries()) {
      send({
        type: 'host/keepaliveStatus',
        payload: {
          status: keepalive.getSessionStatus(view.agentId, view.activeSessionId),
        },
      });
    }
  };

  const notifyNewlyCappedKeepalive = (): void => {
    for (const notice of keepalive.consumeNewlyCapped()) {
      output.appendLine(
        `[keepalive:${notice.agentId}] capped (${notice.count}/${notice.maxCount}, ${notice.maxDurationMinutes}m) for ${notice.sessionId}`
      );
      void vscode.window.showWarningMessage(
        `"${notice.title}" (${notice.agentId}) cache 保活已达上限 (${notice.count}/${notice.maxCount}，${notice.maxDurationMinutes}m)，已停止自动保活`
      );
    }
  };

  const updateTabTitleForView = (viewState: WebviewViewState): void => {
    if (!viewState.setTitle) {
      return;
    }
    const runtime = runtimes[viewState.agentId];
    const sid = viewState.activeSessionId;
    const session = sid ? runtime.store.getSessions().find((s) => s.id === sid) : undefined;
    const label = session?.title?.trim();
    const isStreaming = Boolean(sid && runtime.store.isSessionStreaming(sid));
    const statusPrefix = isStreaming ? '● ' : viewState.unreadCount > 0 ? '✦ ' : '';
    const agentPrefix = viewState.agentId === 'pi' ? '[pi] ' : '';
    viewState.setTitle(
      label && label !== 'New Thread'
        ? `${statusPrefix}${agentPrefix}${label.slice(0, 28)}`
        : `${statusPrefix}${agentPrefix}VSCode Chat`
    );
  };

  const syncAttentionIndicators = (): void => {
    let totalUnread = 0;
    let anyStreaming = false;
    let sidebarView: WebviewViewState | undefined;

    for (const view of webviewStates.values()) {
      updateTabTitleForView(view);
      totalUnread += view.unreadCount;
      if (view.placement === 'sidebar') {
        sidebarView = view;
      }
      if (
        view.activeSessionId &&
        runtimes[view.agentId].store.isSessionStreaming(view.activeSessionId)
      ) {
        anyStreaming = true;
      }
    }

    if (sidebarView?.setBadge) {
      if (sidebarView.unreadCount > 0) {
        sidebarView.setBadge({
          value: sidebarView.unreadCount,
          tooltip: `VSCode Chat 有 ${sidebarView.unreadCount} 条未读回复`,
        });
      } else {
        sidebarView.setBadge(undefined);
      }
    }

    if (totalUnread > 0) {
      statusBarItem.text = `$(bell-dot) Chat: ${totalUnread} 条新回复`;
      statusBarItem.tooltip = '点击跳转到有新回复的 VSCode Chat';
      statusBarItem.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
      statusBarItem.show();
    } else if (anyStreaming) {
      statusBarItem.text = '$(sync~spin) Chat: 生成中…';
      statusBarItem.tooltip = 'VSCode Chat 正在生成回复，点击查看';
      statusBarItem.backgroundColor = undefined;
      statusBarItem.show();
    } else {
      statusBarItem.backgroundColor = undefined;
      statusBarItem.hide();
    }
  };

  const markUnreadForSession = (agentId: AgentId, sessionId: string | undefined): void => {
    if (!sessionId) {
      return;
    }
    const turnKey = `${agentId}:${sessionId}`;
    if (activeKeepaliveTurns.delete(turnKey)) {
      return;
    }
    for (const view of webviewStates.values()) {
      if (
        view.agentId === agentId &&
        view.activeSessionId === sessionId &&
        !view.isVisible()
      ) {
        view.unreadCount += 1;
      }
    }
  };

  const handleWebviewVisibilityChanged = (post: WebviewSender, visible: boolean): void => {
    const view = webviewStates.get(post);
    if (!view) {
      return;
    }
    if (visible && view.unreadCount > 0) {
      view.unreadCount = 0;
      syncAttentionIndicators();
    }
  };

  const setViewActiveSession = (
    post: WebviewSender,
    agentId: AgentId,
    sessionId: string | null,
    loadingSessionId: string | null = null
  ): void => {
    const viewState = webviewStates.get(post);
    const runtime = runtimes[agentId];
    if (viewState) {
      viewState.agentId = agentId;
      viewState.activeSessionId = sessionId;
      if (viewState.isVisible()) {
        viewState.unreadCount = 0;
      }
      syncAttentionIndicators();
    }
    post({
      type: 'host/activeSessionChanged',
      payload: {
        agentId,
        sessionId,
        loadingSessionId,
        connectionState: runtime.backend.connectionState,
        connectionError: runtime.backend.connectionError,
        config: runtime.backend.getSessionConfig(sessionId),
        usage: runtime.backend.getSessionUsage(sessionId),
        keepaliveStatus: keepalive.getSessionStatus(agentId, sessionId),
        slashItems: getMergedSlashItems(agentId),
      },
    });
  };

  const refreshTelemetry = async (): Promise<void> => {
    if (telemetryInFlight) {
      return telemetryInFlight;
    }
    telemetryInFlight = (async () => {
      const modelId = runtimes.agy.backend.sessionConfig?.modelId;
      const groupKey = resolveQuotaGroupKey(modelId);
      const branchTask = readGitBranch(workspaceCwd).then((branch) => {
        latestGitBranch = branch;
        broadcastAll({
          type: 'host/telemetry',
          payload: { gitBranch: branch },
        });
      });
      const quotaTask = readAgyUsageQuota(workspaceCwd, modelId).then((quota) => {
        if (quota.error) {
          output.appendLine(`[telemetry] agy usage failed: ${quota.error}`);
        }
        if (quota.windows.length > 0) {
          quotaCacheByGroup[groupKey] = quota;
          latestQuota = quota;
          void context.globalState.update(QUOTA_CACHE_KEY, quotaCacheByGroup);
        } else if (!latestQuota) {
          latestQuota = quotaCacheByGroup[groupKey] ?? quota;
        }
        broadcastAll({
          type: 'host/telemetry',
          payload: { quota: latestQuota },
        });
      });
      await Promise.all([branchTask, quotaTask]);
    })().finally(() => {
      telemetryInFlight = null;
    });
    return telemetryInFlight;
  };

  const broadcastSessionsForAgent = (agentId: AgentId): void => {
    const runtime = runtimes[agentId];
    const sessions = runtime.store.getSessions();
    for (const viewState of webviewStates.values()) {
      if (viewState.agentId === agentId) {
        updateTabTitleForView(viewState);
      }
    }
    broadcastToAgent(agentId, {
      type: 'host/sessionsUpdated',
      payload: { sessions },
    });
  };

  const refreshSessionsForAgent = async (agentId: AgentId): Promise<void> => {
    const runtime = runtimes[agentId];
    if (runtime.sessionsSyncInFlight) {
      return runtime.sessionsSyncInFlight;
    }
    runtime.sessionsSyncInFlight = (async () => {
      try {
        const listed = await runtime.backend.listSessions(workspaceCwd);
        runtime.store.syncFromAcp(listed);
        persistSessionSummaries(agentId);
        broadcastSessionsForAgent(agentId);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        output.appendLine(`[${agentId}:listSessions] ${msg}`);
      }
    })().finally(() => {
      runtime.sessionsSyncInFlight = null;
    });
    return runtime.sessionsSyncInFlight;
  };

  const eventSubs = (['agy', 'pi'] as const).map((agentId) => {
    const runtime = runtimes[agentId];
    return runtime.backend.events$.subscribe((event) => {
      switch (event.type) {
        case 'acp/sessionCreated':
          runtime.store.ensureSession(event.payload.sessionId, false);
          persistSessionSummaries(agentId);
          broadcastSessionsForAgent(agentId);
          return;
        case 'acp/agentMessageChunk':
          runtime.store.appendAssistantChunk(event.payload.sessionId, event.payload.text);
          break;
        case 'acp/agentThoughtChunk':
          runtime.store.appendThoughtChunk(event.payload.sessionId, event.payload.text);
          break;
        case 'acp/toolCall':
          runtime.store.upsertToolCall(event.payload.sessionId, event.payload);
          break;
        case 'acp/turnFinished':
          runtime.store.finishTurn(event.payload.sessionId, event.payload.stopReason);
          persistSessionSummaries(agentId);
          keepalive.recordTurnFinished(agentId, event.payload.sessionId);
          notifyNewlyCappedKeepalive();
          broadcastKeepaliveStatuses();
          markUnreadForSession(agentId, event.payload.sessionId);
          syncAttentionIndicators();
          if (agentId === 'agy') {
            void refreshTelemetry();
          }
          void refreshSessionsForAgent(agentId);
          break;
        case 'acp/availableCommands':
          broadcastSlashItemsForAgent(agentId);
          return;
        case 'acp/sessionConfig':
          if (agentId === 'agy') {
            const cachedForModel =
              quotaCacheByGroup[resolveQuotaGroupKey(event.payload.config.modelId)];
            if (cachedForModel && cachedForModel !== latestQuota) {
              latestQuota = cachedForModel;
              broadcastAll({
                type: 'host/telemetry',
                payload: { quota: latestQuota },
              });
            }
            void refreshTelemetry();
          }
          break;
        case 'acp/error':
          runtime.store.recordError(event.payload.sessionId, event.payload.message);
          if (event.payload.sessionId) {
            keepalive.recordTurnError(agentId, event.payload.sessionId, event.payload.message);
            broadcastKeepaliveStatuses();
          }
          markUnreadForSession(agentId, event.payload.sessionId);
          syncAttentionIndicators();
          break;
      }
      broadcastToAgent(agentId, event);
    });
  });

  const ensureLiveSessionForView = async (
    post: WebviewSender,
    requestedSessionId?: string
  ): Promise<{ agentId: AgentId; sessionId: string }> => {
    const viewState = webviewStates.get(post);
    const agentId: AgentId = viewState?.agentId ?? currentSettings.defaultAgent;
    const runtime = runtimes[agentId];
    const candidate = requestedSessionId ?? viewState?.activeSessionId ?? null;
    if (candidate) {
      if (runtime.backend.hasLiveSession(candidate)) {
        if (viewState && viewState.activeSessionId !== candidate) {
          setViewActiveSession(post, agentId, candidate);
        }
        return { agentId, sessionId: candidate };
      }
      const isKnownSession = runtime.store.getSessions().some((s) => s.id === candidate);
      if (isKnownSession) {
        const turns = await runtime.backend.loadSession(candidate, workspaceCwd);
        runtime.store.setSessionTurns(candidate, turns);
        broadcastSessionsForAgent(agentId);
        setViewActiveSession(post, agentId, candidate);
        return { agentId, sessionId: candidate };
      }
    }
    const created = await runtime.backend.createSession(workspaceCwd);
    runtime.store.ensureSession(created, false);
    broadcastSessionsForAgent(agentId);
    setViewActiveSession(post, agentId, created);
    return { agentId, sessionId: created };
  };

  const handleWebviewMessage = async (
    message: WebviewToExtensionMessage,
    post: WebviewSender
  ): Promise<void> => {
    const viewState = webviewStates.get(post);
    const agentId: AgentId = viewState?.agentId ?? currentSettings.defaultAgent;
    const runtime = runtimes[agentId];

    try {
      switch (message.type) {
        case 'webview/ping':
          post({ type: 'host/pong', payload: { timestamp: Date.now() } });
          break;
        case 'webview/openTab':
          void vscode.commands.executeCommand('vscodeChat.openTab');
          break;
        case 'webview/openSettings':
          void vscode.commands.executeCommand('workbench.action.openSettings', 'vscodeChat.');
          break;
        case 'webview/openDiff':
          await openNativeDiff(diffProvider, message.payload);
          break;
        case 'webview/openFile':
          await openWorkspaceFile(
            message.payload.path,
            workspaceCwd,
            message.payload.line,
            message.payload.endLine
          );
          break;
        case 'webview/searchFiles': {
          const files = await searchWorkspaceFiles(message.payload.query, workspaceCwd);
          post({
            type: 'host/workspaceFiles',
            payload: { query: message.payload.query, files },
          });
          break;
        }
        case 'acp/switchAgent': {
          const nextAgent = message.payload.agentId;
          const nextRuntime = runtimes[nextAgent];
          setViewActiveSession(post, nextAgent, null);
          post({
            type: 'host/settingsUpdated',
            payload: { settings: getEffectiveSettingsForAgent(nextAgent) },
          });
          post({
            type: 'host/sessionsUpdated',
            payload: { sessions: nextRuntime.store.getSessions() },
          });
          void refreshSessionsForAgent(nextAgent);
          void refreshLocalSkillsForAgent(nextAgent);
          if (message.payload.ensureConfig && !nextRuntime.backend.sessionConfig) {
            const created = await nextRuntime.backend.createSession(workspaceCwd);
            nextRuntime.store.ensureSession(created, false);
            broadcastSessionsForAgent(nextAgent);
            setViewActiveSession(post, nextAgent, created);
          }
          break;
        }
        case 'acp/newSession': {
          const created = await runtime.backend.createSession(workspaceCwd);
          runtime.store.ensureSession(created, false);
          broadcastSessionsForAgent(agentId);
          setViewActiveSession(post, agentId, created);
          break;
        }
        case 'acp/switchSession': {
          const targetId = message.payload.sessionId;
          const needsLoad =
            !runtime.store.isLoaded(targetId) || !runtime.backend.hasLiveSession(targetId);
          setViewActiveSession(post, agentId, targetId, needsLoad ? targetId : null);
          if (needsLoad) {
            try {
              const turns = await runtime.backend.loadSession(targetId, workspaceCwd);
              runtime.store.setSessionTurns(targetId, turns);
              broadcastSessionsForAgent(agentId);
            } finally {
              if (viewState?.activeSessionId === targetId) {
                setViewActiveSession(post, agentId, targetId, null);
              }
            }
          }
          break;
        }
        case 'acp/deleteSession': {
          const targetId = message.payload.sessionId;
          if (runtime.store.isSessionStreaming(targetId)) {
            await runtime.backend.cancelTurn(targetId);
          }
          await runtime.backend.deleteSession?.(targetId);
          runtime.store.removeSession(targetId);
          await context.workspaceState.update(
            hiddenKey(agentId),
            runtime.store.getHiddenSessionIds().slice(-200)
          );
          persistSessionSummaries(agentId);
          for (const [send, view] of webviewStates.entries()) {
            if (view.agentId === agentId && view.activeSessionId === targetId) {
              setViewActiveSession(send, agentId, null);
            }
          }
          broadcastSessionsForAgent(agentId);
          break;
        }
        case 'acp/sendPrompt': {
          const { agentId: activeAgent, sessionId: liveSessionId } =
            await ensureLiveSessionForView(post, message.payload.sessionId);
          const activeRuntime = runtimes[activeAgent];
          const attachedReviews = message.payload.reviewCommentIds?.length
            ? reviewComments.consumeComments(message.payload.reviewCommentIds)
            : [];
          const rawUserText = message.payload.text.trim();
          const storedUserText =
            attachedReviews.length > 0
              ? rawUserText
                ? `${formatReviewCommentsSection(attachedReviews)}\n\n${rawUserText}`
                : formatReviewCommentsSection(attachedReviews)
              : message.payload.text;
          activeRuntime.store.appendUserTurn(liveSessionId, storedUserText);
          const activeSession = activeRuntime.store
            .getSessions()
            .find((s) => s.id === liveSessionId);
          keepalive.recordUserPrompt(
            activeAgent,
            liveSessionId,
            activeSession?.title ?? 'Thread'
          );
          broadcastKeepaliveStatuses();
          broadcastSessionsForAgent(activeAgent);
          syncAttentionIndicators();
          const promptText = buildPromptWithContext(
            rawUserText,
            message.payload.mentions,
            attachedReviews
          );
          const images = message.payload.images ?? [];
          if (images.length > 0) {
            const blocks: ContentBlock[] = [
              { type: 'text', text: promptText },
              ...images.map(
                (img): ContentBlock => ({
                  type: 'image',
                  data: img.data,
                  mimeType: img.mimeType,
                })
              ),
            ];
            await activeRuntime.backend.sendPrompt(liveSessionId, blocks);
          } else {
            await activeRuntime.backend.sendPrompt(liveSessionId, promptText);
          }
          break;
        }
        case 'acp/cancelTurn':
          await runtime.backend.cancelTurn(message.payload.sessionId);
          break;
        case 'acp/setConfigOption': {
          const { agentId: activeAgent, sessionId: sid } = await ensureLiveSessionForView(
            post,
            message.payload.sessionId
          );
          const backend = runtimes[activeAgent].backend;
          await backend.setConfigOption(
            sid,
            message.payload.configId,
            message.payload.value
          );
          const cfg = backend.getSessionConfig(sid);
          const lowerCfgId = message.payload.configId.toLowerCase();
          const isModel =
            message.payload.configId === (cfg?.modelConfigId ?? 'model') ||
            lowerCfgId === 'model';
          const isEffort =
            message.payload.configId === (cfg?.effortConfigId ?? 'thought_level') ||
            lowerCfgId.includes('thought') ||
            lowerCfgId.includes('effort') ||
            lowerCfgId.includes('thinking');
          if (isModel || isEffort) {
            lastUsedConfigs[activeAgent] = {
              ...lastUsedConfigs[activeAgent],
              ...(isModel ? { model: message.payload.value } : {}),
              ...(isEffort ? { effort: message.payload.value } : {}),
            };
            await context.globalState.update(
              lastUsedConfigKey(activeAgent),
              lastUsedConfigs[activeAgent]
            );
            backend.setDefaultConfig(resolveEffectiveDefaults(activeAgent));
            broadcastToAgent(activeAgent, {
              type: 'host/settingsUpdated',
              payload: { settings: getEffectiveSettingsForAgent(activeAgent) },
            });
          }
          break;
        }
        case 'webview/refreshTelemetry':
          await refreshTelemetry();
          break;
        case 'webview/removeReviewComment':
          reviewComments.removeComment(message.payload.id);
          break;
        case 'webview/clearReviewComments':
          reviewComments.clearAll();
          break;
        case 'webview/revealReviewComment':
          await reviewComments.revealComment(message.payload.id);
          break;
        case 'keepalive/togglePause':
          keepalive.togglePaused();
          broadcastKeepaliveStatuses();
          break;
        case 'webview/ready':
          void refreshTelemetry();
          void refreshSessionsForAgent(agentId);
          void refreshLocalSkillsForAgent(agentId);
          break;
      }
    } catch (err) {
      const text = err instanceof Error ? err.message : String(err);
      output.appendLine(`[error:${agentId}] ${text}`);
      post({ type: 'acp/error', payload: { message: text } });
    }
  };

  const registerSender = (send: WebviewSender, meta: WebviewRegistrationMeta) => {
    const viewState: WebviewViewState = {
      agentId: meta.initialAgentId ?? currentSettings.defaultAgent,
      activeSessionId: meta.initialSessionId ?? null,
      placement: meta.placement,
      unreadCount: 0,
      setTitle: meta.setTitle,
      setBadge: meta.setBadge,
      isVisible: meta.isVisible ?? (() => true),
      reveal: meta.reveal,
    };
    webviewStates.set(send, viewState);
    if (!lastActiveWebview) {
      lastActiveWebview = send;
    }
    syncAttentionIndicators();
    return () => {
      const closedState = webviewStates.get(send);
      webviewStates.delete(send);
      if (lastActiveWebview === send) {
        lastActiveWebview = null;
        syncReviewCommentsToViews();
      }
      syncAttentionIndicators();
      if (closedState?.placement === 'tab' && closedState.activeSessionId) {
        const sid = closedState.activeSessionId;
        const closedRuntime = runtimes[closedState.agentId];
        if (closedRuntime.store.isSessionStreaming(sid)) {
          const session = closedRuntime.store.getSessions().find((s) => s.id === sid);
          const title = session?.title?.trim() || 'Active thread';
          void vscode.window
            .showWarningMessage(
              `Chat "${title}" is still generating a reply in the background.`,
              'Reopen Tab',
              'Stop Generation'
            )
            .then((choice) => {
              if (choice === 'Reopen Tab') {
                openChatTabPanel(sharedHostOptions, {
                  agentId: closedState.agentId,
                  sessionId: sid,
                });
              } else if (choice === 'Stop Generation') {
                void closedRuntime.backend.cancelTurn(sid);
              }
            });
        }
      }
    };
  };

  const sharedHostOptions = {
    extensionUri: context.extensionUri,
    getInitState: (post: WebviewSender) => {
      const view = webviewStates.get(post);
      const activeAgent: AgentId = view?.agentId ?? currentSettings.defaultAgent;
      const activeId = view?.activeSessionId ?? null;
      const runtime = runtimes[activeAgent];
      return {
        agentId: activeAgent,
        availableAgents: AVAILABLE_AGENTS,
        connectionState: runtime.backend.connectionState,
        activeSessionId: activeId,
        sessions: runtime.store.getSessions(),
        reviewComments:
          resolveReviewTargetWebview() === post ? reviewComments.getComments() : [],
        gitBranch: latestGitBranch,
        quota: latestQuota,
        sessionConfig: runtime.backend.getSessionConfig(activeId),
        contextUsage: runtime.backend.getSessionUsage(activeId),
        keepaliveStatus: keepalive.getSessionStatus(activeAgent, activeId),
        slashItems: getMergedSlashItems(activeAgent),
        settings: getEffectiveSettingsForAgent(activeAgent),
      };
    },
    onMessage: (msg: WebviewToExtensionMessage, post: WebviewSender) => {
      void handleWebviewMessage(msg, post);
    },
    onWebviewRegistered: registerSender,
    onWebviewActivated: markWebviewActive,
    onWebviewVisibilityChanged: handleWebviewVisibilityChanged,
  };

  const sidebarProvider = new ChatSidebarViewProvider(sharedHostOptions);

  const runKeepaliveTick = () => {
    const openMap = new Map<string, OpenSessionDescriptor>();
    for (const view of webviewStates.values()) {
      if (!view.activeSessionId) {
        continue;
      }
      const runtime = runtimes[view.agentId];
      if (!runtime.backend.hasLiveSession(view.activeSessionId)) {
        continue;
      }
      const key = `${view.agentId}:${view.activeSessionId}`;
      if (!openMap.has(key)) {
        const session = runtime.store.getSessions().find((s) => s.id === view.activeSessionId);
        openMap.set(key, {
          agentId: view.agentId,
          sessionId: view.activeSessionId,
          title: session?.title ?? 'Thread',
          isStreaming: runtime.store.isSessionStreaming(view.activeSessionId),
        });
      }
    }

    keepalive.syncOpenSessions(Array.from(openMap.values()));

    const due = keepalive.dueSessions(Date.now());
    for (const item of due) {
      const runtime = runtimes[item.agentId];
      if (
        !runtime.backend.hasLiveSession(item.sessionId) ||
        runtime.store.isSessionStreaming(item.sessionId)
      ) {
        continue;
      }
      const prompt = keepalive.markPingStarted(item.agentId, item.sessionId);
      if (!prompt) {
        continue;
      }
      output.appendLine(`[keepalive:${item.agentId}] ${item.sessionId} -> ${prompt}`);
      activeKeepaliveTurns.add(`${item.agentId}:${item.sessionId}`);
      runtime.store.appendUserTurn(item.sessionId, prompt);
      broadcastSessionsForAgent(item.agentId);
      broadcastKeepaliveStatuses();

      void runtime.backend.sendPrompt(item.sessionId, prompt).then(
        () => {
          keepalive.markPingSent(item.agentId, item.sessionId);
          notifyNewlyCappedKeepalive();
          broadcastKeepaliveStatuses();
        },
        (err) => {
          const errMsg = err instanceof Error ? err.message : String(err);
          output.appendLine(`[keepalive:${item.agentId}] failed (${item.sessionId}): ${errMsg}`);
          keepalive.markPingFailed(item.agentId, item.sessionId, errMsg);
          broadcastKeepaliveStatuses();
        }
      );
    }

    notifyNewlyCappedKeepalive();
    broadcastKeepaliveStatuses();
  };

  const keepaliveTimer = setInterval(runKeepaliveTick, 10_000);

  context.subscriptions.push(
    output,
    statusBarItem,
    reviewComments,
    { dispose: () => clearInterval(keepaliveTimer) },
    { dispose: () => eventSubs.forEach((s) => s.unsubscribe()) },
    { dispose: () => agyBackend.dispose() },
    { dispose: () => piBackend.dispose() },
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('vscodeChat')) {
        currentSettings = readChatSettings();
        if (e.affectsConfiguration('vscodeChat.defaultModel')) {
          lastUsedConfigs.agy = { ...lastUsedConfigs.agy, model: undefined };
          void context.globalState.update(lastUsedConfigKey('agy'), lastUsedConfigs.agy);
        }
        if (e.affectsConfiguration('vscodeChat.defaultEffort')) {
          lastUsedConfigs.agy = { ...lastUsedConfigs.agy, effort: undefined };
          lastUsedConfigs.pi = { ...lastUsedConfigs.pi, effort: undefined };
          void context.globalState.update(lastUsedConfigKey('agy'), lastUsedConfigs.agy);
          void context.globalState.update(lastUsedConfigKey('pi'), lastUsedConfigs.pi);
        }
        agyBackend.setDefaultConfig(resolveEffectiveDefaults('agy'));
        piBackend.setDefaultConfig(resolveEffectiveDefaults('pi'));
        piBackend.updateCommand(currentSettings.piCommand);
        keepalive.updateConfig({
          enabledAgents: currentSettings.keepaliveAgents,
          intervalSeconds: currentSettings.keepaliveIntervalSeconds,
          maxDurationMinutes: currentSettings.keepaliveMaxDurationMinutes,
        });
        notifyNewlyCappedKeepalive();
        broadcastKeepaliveStatuses();
        for (const [send, view] of webviewStates.entries()) {
          send({
            type: 'host/settingsUpdated',
            payload: { settings: getEffectiveSettingsForAgent(view.agentId) },
          });
        }
      }
    }),
    vscode.window.registerWebviewViewProvider(
      ChatSidebarViewProvider.viewType,
      sidebarProvider,
      { webviewOptions: { retainContextWhenHidden: true } }
    ),
    vscode.commands.registerCommand('vscodeChat.openTab', () => {
      openChatTabPanel(sharedHostOptions);
    }),
    vscode.commands.registerCommand('vscodeChat.newSession', async () => {
      const runtime = runtimes[currentSettings.defaultAgent];
      await runtime.backend.createSession(workspaceCwd);
    }),
    vscode.commands.registerCommand('vscodeChat.focusAttention', () => {
      const views = Array.from(webviewStates.values());
      const unread = views.find((v) => v.unreadCount > 0);
      if (unread?.reveal) {
        unread.reveal();
        return;
      }
      const streaming = views.find(
        (v) =>
          v.activeSessionId &&
          runtimes[v.agentId].store.isSessionStreaming(v.activeSessionId)
      );
      if (streaming?.reveal) {
        streaming.reveal();
        return;
      }
      const target = lastActiveWebview ? webviewStates.get(lastActiveWebview) : views[0];
      if (target?.reveal) {
        target.reveal();
        return;
      }
      void vscode.commands.executeCommand('vscodeChat.sidebarView.focus');
    }),
    vscode.commands.registerCommand('vscodeChat.toggleKeepalive', () => {
      const paused = keepalive.togglePaused();
      broadcastKeepaliveStatuses();
      void vscode.window.showInformationMessage(
        paused ? 'VSCode Chat: Keep-Alive paused.' : 'VSCode Chat: Keep-Alive resumed.'
      );
    })
  );
}

export function deactivate(): void {
  // Disposed via context.subscriptions
}
