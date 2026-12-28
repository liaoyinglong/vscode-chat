import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { ContentBlock } from '@agentclientprotocol/sdk';
import {
  DEFAULT_DAEMON_CONFIG,
  getDaemonConfigPath,
  loadDaemonConfig,
  normalizeWorkspacePath,
  resolveQuotaGroupKey,
  saveDaemonConfig,
} from '@vscode-chat/daemon/client';
import type { DaemonConfigPayload } from '@vscode-chat/shared/daemonProtocol';
import { AGENT_IDS, isAgentId } from '@vscode-chat/shared/protocol';
import type {
  AcpConnectionState,
  AgentDescriptor,
  AgentId,
  ChatUiSettings,
  ContextUsageState,
  ExtensionToWebviewMessage,
  HistorySessionSummary,
  KeepaliveSessionStatus,
  PersistedSession,
  SectionDisplayMode,
  SessionConfigState,
  SlashCommandItem,
  UsageQuotaState,
  WebviewToExtensionMessage,
} from '@vscode-chat/shared/protocol';
import * as vscode from 'vscode';
import { DaemonClient } from './daemonClient.js';
import { openNativeDiff, openWorkspaceFile, registerDiffProvider } from './diffProvider.js';
import { ReviewCommentManager } from './reviewComments.js';
import {
  ChatSidebarViewProvider,
  openChatTabPanel,
  type WebviewRegistrationMeta,
} from './webviewHost.js';
import {
  buildPromptWithContext,
  formatReviewCommentsSection,
  resolveDroppedFilePaths,
  resolveReferencedSkills,
  searchWorkspaceFiles,
} from './workspaceContext.js';
import {
  matchPasteboardPathsByFileNames,
  readMacDragPasteboardPaths,
} from './dragPasteboard.js';

const AVAILABLE_AGENTS: AgentDescriptor[] = [
  { id: 'agy', name: 'Antigravity', shortName: 'agy' },
  { id: 'pi', name: 'Pi', shortName: 'pi' },
  { id: 'omp', name: 'OMP', shortName: 'omp' },
];

function parseSectionMode(value: unknown): SectionDisplayMode {
  return value === 'expanded' || value === 'hidden' ? value : 'collapsed';
}

function clampFontSize(value: unknown): number {
  const num = typeof value === 'number' && Number.isFinite(value) ? value : 14;
  return Math.min(24, Math.max(10, Math.round(num)));
}

interface UiOnlySettings {
  toolCallsDefaultState: SectionDisplayMode;
  thoughtDefaultState: SectionDisplayMode;
  fontSize: number;
}

function readUiSettings(): UiOnlySettings {
  const cfg = vscode.workspace.getConfiguration('vscodeChat');
  return {
    toolCallsDefaultState: parseSectionMode(cfg.get<string>('toolCallsDefaultState', 'collapsed')),
    thoughtDefaultState: parseSectionMode(cfg.get<string>('thoughtDefaultState', 'collapsed')),
    fontSize: clampFontSize(cfg.get<number>('fontSize', 14)),
  };
}

function findExecutableInPath(command: string): string | undefined {
  const pathEnv = process.env.PATH ?? '';
  if (!pathEnv) {
    return undefined;
  }
  const exts =
    process.platform === 'win32'
      ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)
      : [''];
  for (const dir of pathEnv.split(path.delimiter)) {
    const trimmed = dir.trim();
    if (!trimmed) {
      continue;
    }
    for (const ext of exts) {
      const candidate = path.join(trimmed, `${command}${ext}`);
      try {
        if (!fs.statSync(candidate).isFile()) {
          continue;
        }
        fs.accessSync(candidate, fs.constants.X_OK);
        return candidate;
      } catch {
        // not executable or does not exist
      }
    }
  }
  return undefined;
}

function resolveDaemonCliPath(extensionPath: string): string | undefined {
  const envPath = process.env.DUNEAGENT_CLI?.trim();
  if (envPath && fs.existsSync(envPath)) {
    return envPath;
  }
  let realExtensionPath = extensionPath;
  try {
    realExtensionPath = fs.realpathSync(extensionPath);
  } catch {
    // keep original path
  }
  const devCandidate = path.resolve(realExtensionPath, '../../packages/daemon/dist/cli.js');
  if (fs.existsSync(devCandidate)) {
    return devCandidate;
  }
  const pathCandidate = findExecutableInPath('duneagent');
  if (pathCandidate) {
    return pathCandidate;
  }
  const bundledCandidate = path.resolve(realExtensionPath, 'dist/daemon/cli.js');
  if (fs.existsSync(bundledCandidate)) {
    return bundledCandidate;
  }
  return undefined;
}

interface AgentMirrorState {
  connectionState: AcpConnectionState;
  connectionError?: string;
  sessions: PersistedSession[];
  streamingSessions: Set<string>;
  sessionConfig: SessionConfigState | null;
  sessionConfigById: Map<string, SessionConfigState>;
  usageById: Map<string, ContextUsageState>;
  keepaliveById: Map<string, KeepaliveSessionStatus>;
  slashItems: SlashCommandItem[];
}

function createAgentMirror(): AgentMirrorState {
  return {
    connectionState: 'disconnected',
    sessions: [],
    streamingSessions: new Set<string>(),
    sessionConfig: null,
    sessionConfigById: new Map(),
    usageById: new Map(),
    keepaliveById: new Map(),
    slashItems: [],
  };
}

export function activate(context: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel('VSCode Chat');
  const workspaceCwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? process.cwd();
  const workspaceKey = normalizeWorkspacePath(workspaceCwd);
  const diffProvider = registerDiffProvider(context);

  let uiSettings = readUiSettings();
  let daemonConfig: DaemonConfigPayload = { ...DEFAULT_DAEMON_CONFIG };
  let latestGitBranch: string | null = null;
  let latestGitHubRepo: string | null = null;
  let latestQuota: UsageQuotaState | null = null;
  let latestHistorySessions: HistorySessionSummary[] = [];

  const refreshHistorySessions = async () => {
    try {
      const res = await daemon.request('sessions/listAll', { cwd: workspaceCwd });
      latestHistorySessions = res.sessions ?? [];
      broadcastAll({
        type: 'host/historySessionsUpdated',
        payload: { sessions: latestHistorySessions },
      });
    } catch {
      // ignore transient history list errors
    }
  };

  const mirrors: Record<AgentId, AgentMirrorState> = {
    agy: createAgentMirror(),
    pi: createAgentMirror(),
    omp: createAgentMirror(),
  };

  const getCombinedSettings = (): ChatUiSettings => ({
    defaultAgent: daemonConfig.defaultAgent,
    piCommand: daemonConfig.piCommand,
    ompCommand: daemonConfig.ompCommand ?? 'omp',
    defaultModel: daemonConfig.defaultModel,
    defaultEffort: daemonConfig.defaultEffort,
    toolCallsDefaultState: uiSettings.toolCallsDefaultState,
    thoughtDefaultState: uiSettings.thoughtDefaultState,
    fontSize: uiSettings.fontSize,
    keepaliveAgents: daemonConfig.keepaliveAgents,
    keepaliveIntervalSeconds: daemonConfig.keepaliveIntervalSeconds,
    keepaliveMaxDurationMinutes: daemonConfig.keepaliveMaxDurationMinutes,
  });

  type WebviewSender = (msg: ExtensionToWebviewMessage) => void;
  interface WebviewViewState {
    panelId: string;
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
  let lastActiveWebview: WebviewSender | null = null;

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

  const updateTabTitleForView = (viewState: WebviewViewState): void => {
    if (!viewState.setTitle) {
      return;
    }
    const mirror = mirrors[viewState.agentId];
    const sid = viewState.activeSessionId;
    const session = sid ? mirror.sessions.find((s) => s.id === sid) : undefined;
    const label = session?.title?.trim();
    const isStreaming = Boolean(sid && mirror.streamingSessions.has(sid));
    const statusPrefix = isStreaming ? '● ' : viewState.unreadCount > 0 ? '✦ ' : '';
    const agentPrefix = viewState.agentId === 'agy' ? '' : `[${viewState.agentId}] `;
    viewState.setTitle(
      label && label !== 'New Thread'
        ? `${statusPrefix}${agentPrefix}${label.slice(0, 28)}`
        : `${statusPrefix}${agentPrefix}${viewState.placement === 'sidebar' ? 'New Thread' : 'Dune'}`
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
      if (view.activeSessionId && mirrors[view.agentId].streamingSessions.has(view.activeSessionId)) {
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
      if (view.agentId === agentId && view.activeSessionId === sessionId && !view.isVisible()) {
        view.unreadCount += 1;
        daemon.subscribePanel({
          clientPanelId: view.panelId,
          cwd: workspaceCwd,
          agentId: view.agentId,
          sessionId: view.activeSessionId,
          unreadCount: view.unreadCount,
        });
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
      daemon.subscribePanel({
        clientPanelId: view.panelId,
        cwd: workspaceCwd,
        agentId: view.agentId,
        sessionId: view.activeSessionId,
        unreadCount: 0,
      });
      syncAttentionIndicators();
    }
  };

  let hasConnectedDaemon = false;

  const daemon = new DaemonClient({
    cliEntryPath: resolveDaemonCliPath(context.extensionPath),
    log: (msg) => output.appendLine(`[daemon] ${msg}`),
    onConnectionChange: (connected, error) => {
      if (!connected) {
        for (const agentId of AGENT_IDS) {
          mirrors[agentId].connectionState = error ? 'error' : 'disconnected';
          mirrors[agentId].connectionError = error;
          broadcastToAgent(agentId, {
            type: 'acp/connectionState',
            payload: { agentId, state: mirrors[agentId].connectionState, error },
          });
        }
      } else {
        const isReconnect = hasConnectedDaemon;
        hasConnectedDaemon = true;
        void restoreAgentFromDaemon('agy', isReconnect);
        void restoreAgentFromDaemon('pi', isReconnect);
      }
    },
    onEvent: ({ workspaceKey: eventWorkspaceKey, agentId, event }) => {
      if (event.type === 'daemon/quotaUpdated') {
        const groupKey = resolveQuotaGroupKey(mirrors.agy.sessionConfig?.modelId);
        const nextQuota = event.payload.quotas[groupKey];
        if (nextQuota) {
          latestQuota = nextQuota;
          broadcastAll({
            type: 'host/telemetry',
            payload: { quota: latestQuota },
          });
        }
        return;
      }
      if (eventWorkspaceKey !== workspaceKey) {
        return;
      }
      const mirror = mirrors[agentId];
      switch (event.type) {
        case 'daemon/configUpdated':
          daemonConfig = event.payload.config;
          broadcastAll({
            type: 'host/settingsUpdated',
            payload: { settings: getCombinedSettings() },
          });
          return;

        case 'daemon/focusSession':
          output.appendLine(
            `[focus] daemon/focusSession agent=${event.payload.agentId} session=${event.payload.sessionId}`
          );
          focusOrOpenSession(event.payload.agentId, event.payload.sessionId);
          return;

        case 'daemon/sessionsUpdated':
          mirror.sessions = event.payload.sessions;
          broadcastToAgent(agentId, {
            type: 'host/sessionsUpdated',
            payload: { sessions: mirror.sessions },
          });
          syncAttentionIndicators();
          void refreshHistorySessions();
          return;

        case 'daemon/userTurnAppended': {
          const { sessionId, prompt, timestamp, isKeepalive, skillRefs, historyRefs, agentMessageFrom } =
            event.payload;
          if (isKeepalive) {
            activeKeepaliveTurns.add(`${agentId}:${sessionId}`);
          }
          mirror.streamingSessions.add(sessionId);
          let session = mirror.sessions.find((s) => s.id === sessionId);
          if (!session) {
            session = {
              id: sessionId,
              title: prompt.trim().slice(0, 48) || 'New Thread',
              turns: [],
              createdAt: timestamp,
              updatedAt: timestamp,
            };
            mirror.sessions = [session, ...mirror.sessions];
          }
          const lastTurn = session.turns[session.turns.length - 1];
          const isDuplicateUserTurn =
            lastTurn?.role === 'user' &&
            lastTurn.text === prompt &&
            Math.abs(lastTurn.createdAt - timestamp) < 5000;
          if (!isDuplicateUserTurn) {
            if (session.turns.length === 0 && (!session.title || session.title === 'New Thread')) {
              session.title = prompt.trim().slice(0, 48) || 'New Thread';
            }
            session.turns.push({
              id: `u-${timestamp}-${Math.random().toString(36).slice(2, 6)}`,
              role: 'user',
              text: prompt,
              ...(skillRefs && skillRefs.length > 0 ? { skillRefs } : {}),
              ...(historyRefs && historyRefs.length > 0 ? { historyRefs } : {}),
              ...(agentMessageFrom ? { agentMessageFrom } : {}),
              createdAt: timestamp,
            });
          }
          session.updatedAt = timestamp;
          broadcastToAgent(agentId, {
            type: 'host/sessionsUpdated',
            payload: { sessions: mirror.sessions },
          });
          syncAttentionIndicators();
          return;
        }

        case 'daemon/keepaliveStatus':
          mirror.keepaliveById.set(event.payload.sessionId, event.payload.status);
          for (const [send, view] of webviewStates.entries()) {
            if (view.agentId === agentId && view.activeSessionId === event.payload.sessionId) {
              send({
                type: 'host/keepaliveStatus',
                payload: { status: event.payload.status },
              });
            }
          }
          return;

        case 'daemon/keepaliveCapped':
          output.appendLine(
            `[keepalive:${agentId}] capped (${event.payload.count}/${event.payload.maxCount}, ${event.payload.maxDurationMinutes}m) for ${event.payload.sessionId}`
          );
          void vscode.window.showWarningMessage(
            `"${event.payload.title}" (${agentId}) cache 保活已达上限 (${event.payload.count}/${event.payload.maxCount}，${event.payload.maxDurationMinutes}m)，已停止自动保活`
          );
          return;

        case 'acp/connectionState':
          mirror.connectionState = event.payload.state;
          mirror.connectionError = event.payload.error;
          broadcastToAgent(agentId, event);
          return;

        case 'acp/availableCommands':
          void daemon
            .request('slashCommands/get', { cwd: workspaceCwd, agentId })
            .then(({ commands }) => {
              mirror.slashItems = commands;
              broadcastToAgent(agentId, {
                type: 'host/slashItemsUpdated',
                payload: { agentId, items: commands },
              });
            })
            .catch(() => {});
          return;

        case 'acp/sessionConfig':
          mirror.sessionConfig = event.payload.config;
          if (event.payload.sessionId) {
            mirror.sessionConfigById.set(event.payload.sessionId, event.payload.config);
          }
          if (agentId === 'agy') {
            void refreshTelemetry(event.payload.config.modelId);
          }
          broadcastToAgent(agentId, event);
          return;

        case 'acp/usageUpdate':
          mirror.usageById.set(event.payload.sessionId, event.payload.usage);
          broadcastToAgent(agentId, event);
          return;

        case 'acp/agentMessageChunk':
        case 'acp/agentThoughtChunk':
        case 'acp/toolCall':
          mirror.streamingSessions.add(event.payload.sessionId);
          broadcastToAgent(agentId, event);
          return;

        case 'acp/turnFinished':
          mirror.streamingSessions.delete(event.payload.sessionId);
          markUnreadForSession(agentId, event.payload.sessionId);
          syncAttentionIndicators();
          broadcastToAgent(agentId, event);
          return;

        case 'acp/error':
          if (event.payload.sessionId) {
            mirror.streamingSessions.delete(event.payload.sessionId);
          }
          markUnreadForSession(agentId, event.payload.sessionId);
          syncAttentionIndicators();
          broadcastToAgent(agentId, event);
          return;

        case 'acp/sessionCreated':
        case 'daemon/personalAgentUpdated':
          // The initiating view switches via setViewActiveSession -> host/activeSessionChanged,
          // and session lists sync via daemon/sessionsUpdated. Personal Agent updates are handled
          // by the WebUI dashboard rather than per-workspace VS Code webviews.
          return;

        default:
          broadcastToAgent(agentId, event);
      }
    },
  });

  const refreshTelemetry = async (modelId?: string, forceQuota = false): Promise<void> => {
    try {
      const [branchRes, quotaRes] = await Promise.all([
        daemon.request('git/branch', { cwd: workspaceCwd }),
        daemon.request('quota/get', {
          cwd: workspaceCwd,
          modelId: modelId ?? mirrors.agy.sessionConfig?.modelId,
          force: forceQuota,
        }),
      ]);
      latestGitBranch = branchRes.branch;
      latestQuota = quotaRes.quota;
      broadcastAll({
        type: 'host/telemetry',
        payload: { gitBranch: latestGitBranch, quota: latestQuota },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      output.appendLine(`[telemetry] ${msg}`);
    }
  };

  const initializeAgentFromDaemon = async (agentId: AgentId): Promise<void> => {
    try {
      const res = await daemon.request('workspace/init', { cwd: workspaceCwd, agentId });
      daemonConfig = res.config;
      latestGitBranch = res.gitBranch;
      latestGitHubRepo = res.githubRepo ?? null;
      const mirror = mirrors[agentId];
      mirror.connectionState = res.connectionState;
      mirror.connectionError = res.connectionError;
      mirror.sessionConfig = res.sessionConfig;
      mirror.slashItems = res.slashCommands;

      const shouldUpdateSessions = res.sessions.length > 0 || mirror.sessions.length === 0;
      if (shouldUpdateSessions) {
        mirror.sessions = res.sessions;
      }

      broadcastAll({
        type: 'host/settingsUpdated',
        payload: { settings: getCombinedSettings() },
      });
      broadcastToAgent(agentId, {
        type: 'acp/connectionState',
        payload: { agentId, state: mirror.connectionState, error: mirror.connectionError },
      });
      if (res.sessionConfig) {
        broadcastToAgent(agentId, {
          type: 'acp/sessionConfig',
          payload: { agentId, config: res.sessionConfig },
        });
      }
      if (shouldUpdateSessions) {
        broadcastToAgent(agentId, {
          type: 'host/sessionsUpdated',
          payload: { sessions: mirror.sessions },
        });
      }
      broadcastToAgent(agentId, {
        type: 'host/slashItemsUpdated',
        payload: { agentId, items: mirror.slashItems },
      });
      broadcastAll({
        type: 'host/telemetry',
        payload: { gitBranch: latestGitBranch, githubRepo: latestGitHubRepo },
      });
      syncAttentionIndicators();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      output.appendLine(`[init:${agentId}] ${msg}`);
    }
  };

  const reloadSessionSilently = async (agentId: AgentId, sessionId: string): Promise<void> => {
    try {
      const loaded = await daemon.request('sessions/load', {
        cwd: workspaceCwd,
        agentId,
        sessionId,
      });
      const mirror = mirrors[agentId];
      if (loaded.session) {
        const idx = mirror.sessions.findIndex((s) => s.id === sessionId);
        if (idx >= 0) {
          mirror.sessions[idx] = loaded.session;
        } else {
          mirror.sessions = [loaded.session, ...mirror.sessions];
        }
        broadcastToAgent(agentId, {
          type: 'host/sessionsUpdated',
          payload: { sessions: mirror.sessions },
        });
      }
      if (loaded.sessionConfig) {
        mirror.sessionConfig = loaded.sessionConfig;
        mirror.sessionConfigById.set(sessionId, loaded.sessionConfig);
        broadcastToAgent(agentId, {
          type: 'acp/sessionConfig',
          payload: { agentId, sessionId, config: loaded.sessionConfig },
        });
      }
      if (loaded.usage) {
        mirror.usageById.set(sessionId, loaded.usage);
        broadcastToAgent(agentId, {
          type: 'acp/usageUpdate',
          payload: { agentId, sessionId, usage: loaded.usage },
        });
      }
      if (loaded.keepaliveStatus) {
        mirror.keepaliveById.set(sessionId, loaded.keepaliveStatus);
        for (const [send, view] of webviewStates.entries()) {
          if (view.agentId === agentId && view.activeSessionId === sessionId) {
            send({
              type: 'host/keepaliveStatus',
              payload: { status: loaded.keepaliveStatus },
            });
          }
        }
      }
      mirror.slashItems = loaded.slashCommands;
      broadcastToAgent(agentId, {
        type: 'host/slashItemsUpdated',
        payload: { agentId, items: mirror.slashItems },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      output.appendLine(`[reconnect:${agentId}:load:${sessionId}] ${msg}`);
    }
  };

  const restoreAgentFromDaemon = async (agentId: AgentId, isReconnect: boolean): Promise<void> => {
    await initializeAgentFromDaemon(agentId);
    if (!isReconnect) {
      return;
    }
    const openSessionIds = new Set<string>();
    for (const view of webviewStates.values()) {
      if (
        view.agentId === agentId &&
        view.activeSessionId &&
        !view.activeSessionId.startsWith('pending-')
      ) {
        openSessionIds.add(view.activeSessionId);
      }
    }
    if (openSessionIds.size === 0 && mirrors[agentId].sessions.length === 0) {
      return;
    }
    await syncSessionsFromDaemon(agentId);
    for (const sessionId of openSessionIds) {
      await reloadSessionSilently(agentId, sessionId);
    }
  };

  const syncSessionsFromDaemon = async (agentId: AgentId): Promise<void> => {
    try {
      const { sessions } = await daemon.request('sessions/sync', { cwd: workspaceCwd, agentId });
      mirrors[agentId].sessions = sessions;
      broadcastToAgent(agentId, {
        type: 'host/sessionsUpdated',
        payload: { sessions },
      });
      syncAttentionIndicators();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      output.appendLine(`[${agentId}:sessions/sync] ${msg}`);
    }
  };

  const setViewActiveSession = (
    post: WebviewSender,
    agentId: AgentId,
    sessionId: string | null,
    loadingSessionId: string | null = null
  ): void => {
    const viewState = webviewStates.get(post);
    const mirror = mirrors[agentId];
    if (viewState) {
      viewState.agentId = agentId;
      viewState.activeSessionId = sessionId;
      if (viewState.isVisible()) {
        viewState.unreadCount = 0;
      }
      daemon.subscribePanel({
        clientPanelId: viewState.panelId,
        cwd: workspaceCwd,
        agentId,
        sessionId,
        unreadCount: viewState.unreadCount,
      });
      syncAttentionIndicators();
    }
    post({
      type: 'host/activeSessionChanged',
      payload: {
        agentId,
        sessionId,
        loadingSessionId,
        connectionState: mirror.connectionState,
        connectionError: mirror.connectionError,
        config: (sessionId ? mirror.sessionConfigById.get(sessionId) : null) ?? mirror.sessionConfig,
        usage: sessionId ? mirror.usageById.get(sessionId) ?? null : null,
        keepaliveStatus: sessionId ? mirror.keepaliveById.get(sessionId) ?? null : null,
        slashItems: mirror.slashItems,
      },
    });
  };

  const ensureSessionForView = async (
    post: WebviewSender,
    requestedSessionId?: string
  ): Promise<{ agentId: AgentId; sessionId: string }> => {
    const viewState = webviewStates.get(post);
    const agentId: AgentId = viewState?.agentId ?? daemonConfig.defaultAgent;
    const candidate = requestedSessionId ?? viewState?.activeSessionId ?? null;
    if (candidate) {
      const isKnown = mirrors[agentId].sessions.some((s) => s.id === candidate);
      if (isKnown) {
        if (viewState && viewState.activeSessionId !== candidate) {
          setViewActiveSession(post, agentId, candidate);
        }
        return { agentId, sessionId: candidate };
      }
    }
    const created = await daemon.request('sessions/create', { cwd: workspaceCwd, agentId });
    const mirror = mirrors[agentId];
    if (created.sessionConfig) {
      mirror.sessionConfig = created.sessionConfig;
      mirror.sessionConfigById.set(created.session.id, created.sessionConfig);
    }
    mirror.slashItems = created.slashCommands;
    if (!mirror.sessions.some((s) => s.id === created.session.id)) {
      mirror.sessions = [created.session, ...mirror.sessions];
    }
    setViewActiveSession(post, agentId, created.session.id);
    return { agentId, sessionId: created.session.id };
  };

  const handleWebviewMessage = async (
    message: WebviewToExtensionMessage,
    post: WebviewSender
  ): Promise<void> => {
    const viewState = webviewStates.get(post);
    const agentId: AgentId = viewState?.agentId ?? daemonConfig.defaultAgent;

    try {
      switch (message.type) {
        case 'webview/ping':
          post({ type: 'host/pong', payload: { timestamp: Date.now() } });
          break;
        case 'webview/openTab':
          void vscode.commands.executeCommand('vscodeChat.openTab');
          break;
        case 'webview/openSettings': {
          const picked = await vscode.window.showQuickPick(
            [
              {
                label: '$(gear) Daemon Config (~/.config/duneagent/config.json)',
                description: '默认 Agent、模型、推理强度、CLI 路径与 Keep-Alive',
                action: 'daemon' as const,
              },
              {
                label: '$(paintcan) VS Code UI Settings',
                description: '字号、工具调用与思考过程默认折叠状态',
                action: 'vscode' as const,
              },
              {
                label: '$(graph) Open Dashboard',
                description: '在浏览器中打开本地 duneagent dashboard（用量、会话与 Keep-Alive）',
                action: 'dashboard' as const,
              },
              {
                label: '$(refresh) Restart Daemon',
                description: '重启本地 duneagent daemon 并重新连接当前会话',
                action: 'restartDaemon' as const,
              },
            ],
            { placeHolder: '选择操作' }
          );
          if (picked?.action === 'daemon') {
            void vscode.commands.executeCommand('vscodeChat.openDaemonConfig');
          } else if (picked?.action === 'vscode') {
            void vscode.commands.executeCommand('workbench.action.openSettings', 'vscodeChat.');
          } else if (picked?.action === 'dashboard') {
            void vscode.commands.executeCommand('vscodeChat.openDashboard');
          } else if (picked?.action === 'restartDaemon') {
            void vscode.commands.executeCommand('vscodeChat.restartDaemon');
          }
          break;
        }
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
        case 'webview/resolveDroppedFiles': {
          const source = message.payload.source === 'clipboard' ? 'clipboard' : 'drag';
          let files = resolveDroppedFilePaths(message.payload.uris, workspaceCwd);
          const fileNames = message.payload.fileNames ?? [];
          if (files.length === 0 && fileNames.length > 0) {
            const pbPaths = await readMacDragPasteboardPaths(context.extensionPath, source);
            const matched = matchPasteboardPathsByFileNames(pbPaths, fileNames);
            if (matched.length > 0) {
              files = resolveDroppedFilePaths(matched, workspaceCwd);
            }
          }
          if (files.length > 0) {
            post({
              type: 'host/droppedFilesResolved',
              payload: { files },
            });
          } else if (fileNames.length > 0) {
            post({
              type: 'host/droppedFilesResolved',
              payload: {
                files: [],
                error:
                  source === 'clipboard'
                    ? '无法获取粘贴的非图片文件路径（受 VS Code Webview 沙箱限制）。请从 VS Code 资源管理器拖入，或使用 @ 引用文件。'
                    : '无法获取 Finder 拖入的非图片文件路径（受 VS Code Webview 沙箱限制）。请从 VS Code 资源管理器按住 Shift 拖入，或使用 @ 引用文件。',
              },
            });
          }
          break;
        }
        case 'acp/switchAgent': {
          const nextAgent = message.payload.agentId;
          setViewActiveSession(post, nextAgent, null);
          post({
            type: 'host/settingsUpdated',
            payload: { settings: getCombinedSettings() },
          });
          post({
            type: 'host/sessionsUpdated',
            payload: { sessions: mirrors[nextAgent].sessions },
          });
          if (!mirrors[nextAgent].sessionConfig) {
            await initializeAgentFromDaemon(nextAgent);
          } else {
            void initializeAgentFromDaemon(nextAgent);
          }
          void syncSessionsFromDaemon(nextAgent);
          if (message.payload.ensureConfig && !mirrors[nextAgent].sessionConfig) {
            const created = await daemon.request('sessions/create', {
              cwd: workspaceCwd,
              agentId: nextAgent,
            });
            if (created.sessionConfig) {
              mirrors[nextAgent].sessionConfig = created.sessionConfig;
              mirrors[nextAgent].sessionConfigById.set(created.session.id, created.sessionConfig);
            }
            setViewActiveSession(post, nextAgent, created.session.id);
          }
          break;
        }
        case 'acp/newSession': {
          const created = await daemon.request('sessions/create', { cwd: workspaceCwd, agentId });
          const mirror = mirrors[agentId];
          if (created.sessionConfig) {
            mirror.sessionConfig = created.sessionConfig;
            mirror.sessionConfigById.set(created.session.id, created.sessionConfig);
          }
          mirror.slashItems = created.slashCommands;
          if (!mirror.sessions.some((s) => s.id === created.session.id)) {
            mirror.sessions = [created.session, ...mirror.sessions];
          }
          setViewActiveSession(post, agentId, created.session.id);
          break;
        }
        case 'acp/switchSession': {
          const targetId = message.payload.sessionId;
          const targetAgent = message.payload.agentId ?? agentId;
          if (targetAgent !== agentId) {
            post({
              type: 'host/settingsUpdated',
              payload: { settings: getCombinedSettings() },
            });
            post({
              type: 'host/sessionsUpdated',
              payload: { sessions: mirrors[targetAgent].sessions },
            });
            void initializeAgentFromDaemon(targetAgent);
            void syncSessionsFromDaemon(targetAgent);
          }
          setViewActiveSession(post, targetAgent, targetId, targetId);
          try {
            const loaded = await daemon.request('sessions/load', {
              cwd: workspaceCwd,
              agentId: targetAgent,
              sessionId: targetId,
            });
            const mirror = mirrors[targetAgent];
            if (loaded.session) {
              const idx = mirror.sessions.findIndex((s) => s.id === targetId);
              if (idx >= 0) {
                mirror.sessions[idx] = loaded.session;
              } else {
                mirror.sessions = [loaded.session, ...mirror.sessions];
              }
              broadcastToAgent(targetAgent, {
                type: 'host/sessionsUpdated',
                payload: { sessions: mirror.sessions },
              });
            }
            if (loaded.sessionConfig) {
              mirror.sessionConfig = loaded.sessionConfig;
              mirror.sessionConfigById.set(targetId, loaded.sessionConfig);
            }
            if (loaded.usage) {
              mirror.usageById.set(targetId, loaded.usage);
            }
            if (loaded.keepaliveStatus) {
              mirror.keepaliveById.set(targetId, loaded.keepaliveStatus);
            }
            mirror.slashItems = loaded.slashCommands;
            void refreshHistorySessions();
          } finally {
            if (viewState?.agentId === targetAgent && viewState?.activeSessionId === targetId) {
              setViewActiveSession(post, targetAgent, targetId, null);
            }
          }
          break;
        }
        case 'acp/deleteSession': {
          const targetId = message.payload.sessionId;
          const targetAgent = message.payload.agentId ?? agentId;
          if (mirrors[targetAgent].streamingSessions.has(targetId)) {
            await daemon.request('prompt/cancel', {
              cwd: workspaceCwd,
              agentId: targetAgent,
              sessionId: targetId,
            });
          }
          const { sessions } = await daemon.request('sessions/delete', {
            cwd: workspaceCwd,
            agentId: targetAgent,
            sessionId: targetId,
          });
          mirrors[targetAgent].sessions = sessions;
          broadcastToAgent(targetAgent, {
            type: 'host/sessionsUpdated',
            payload: { sessions },
          });
          for (const [send, view] of webviewStates.entries()) {
            if (view.agentId === targetAgent && view.activeSessionId === targetId) {
              setViewActiveSession(send, targetAgent, null);
            }
          }
          void refreshHistorySessions();
          break;
        }
        case 'acp/sendPrompt': {
          const { agentId: activeAgent, sessionId: liveSessionId } = await ensureSessionForView(
            post,
            message.payload.sessionId
          );
          const attachedReviews = message.payload.reviewCommentIds?.length
            ? reviewComments.consumeComments(message.payload.reviewCommentIds)
            : [];
          const rawUserText = message.payload.text.trim();
          const displayPrompt =
            attachedReviews.length > 0
              ? rawUserText
                ? `${formatReviewCommentsSection(attachedReviews)}\n\n${rawUserText}`
                : formatReviewCommentsSection(attachedReviews)
              : message.payload.text;
          const skillRefs =
            activeAgent === 'agy'
              ? resolveReferencedSkills(rawUserText, mirrors[activeAgent].slashItems)
              : [];
          const promptText = buildPromptWithContext(
            rawUserText,
            message.payload.mentions,
            attachedReviews,
            skillRefs
          );
          const images = message.payload.images ?? [];
          const promptPayload: string | ContentBlock[] =
            images.length > 0
              ? [
                  { type: 'text', text: promptText },
                  ...images.map(
                    (img): ContentBlock => ({
                      type: 'image',
                      data: img.data,
                      mimeType: img.mimeType,
                    })
                  ),
                ]
              : promptText;
          const turnSkillRefs = skillRefs
            .filter((s): s is SlashCommandItem & { filePath: string } => Boolean(s.filePath))
            .map((s) => ({ name: s.name, filePath: s.filePath }));
          await daemon.request('prompt/send', {
            cwd: workspaceCwd,
            agentId: activeAgent,
            sessionId: liveSessionId,
            prompt: promptPayload,
            displayPrompt,
            ...(turnSkillRefs.length > 0 ? { skillRefs: turnSkillRefs } : {}),
            ...(message.payload.historyRefs && message.payload.historyRefs.length > 0
              ? { historyRefs: message.payload.historyRefs }
              : {}),
          });
          break;
        }
        case 'acp/cancelTurn':
          await daemon.request('prompt/cancel', {
            cwd: workspaceCwd,
            agentId,
            sessionId: message.payload.sessionId,
          });
          break;
        case 'acp/setConfigOption': {
          const { agentId: activeAgent, sessionId: sid } = await ensureSessionForView(
            post,
            message.payload.sessionId
          );
          const { sessionConfig } = await daemon.request('config/setOption', {
            cwd: workspaceCwd,
            agentId: activeAgent,
            sessionId: sid,
            configId: message.payload.configId,
            value: message.payload.value,
          });
          if (sessionConfig) {
            mirrors[activeAgent].sessionConfig = sessionConfig;
            mirrors[activeAgent].sessionConfigById.set(sid, sessionConfig);
          }
          break;
        }
        case 'webview/refreshTelemetry':
          await refreshTelemetry(undefined, true);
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
          await daemon.request('keepalive/togglePause', { cwd: workspaceCwd });
          break;
        case 'webview/ready':
          void initializeAgentFromDaemon(agentId);
          void syncSessionsFromDaemon(agentId);
          void refreshTelemetry();
          break;
      }
    } catch (err) {
      const text = err instanceof Error ? err.message : String(err);
      output.appendLine(`[error:${agentId}] ${text}`);
      post({ type: 'acp/error', payload: { message: text } });
    }
  };

  const registerSender = (send: WebviewSender, meta: WebviewRegistrationMeta) => {
    const panelId = `vscode-${meta.placement}-${crypto.randomUUID().slice(0, 8)}`;
    const viewState: WebviewViewState = {
      panelId,
      agentId: meta.initialAgentId ?? daemonConfig.defaultAgent,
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
    daemon.subscribePanel({
      clientPanelId: panelId,
      cwd: workspaceCwd,
      agentId: viewState.agentId,
      sessionId: viewState.activeSessionId,
    });
    syncAttentionIndicators();
    return () => {
      const closedState = webviewStates.get(send);
      webviewStates.delete(send);
      daemon.unsubscribePanel(panelId);
      if (lastActiveWebview === send) {
        lastActiveWebview = null;
        syncReviewCommentsToViews();
      }
      syncAttentionIndicators();
      if (closedState?.placement === 'tab' && closedState.activeSessionId) {
        const sid = closedState.activeSessionId;
        const mirror = mirrors[closedState.agentId];
        if (mirror.streamingSessions.has(sid)) {
          const session = mirror.sessions.find((s) => s.id === sid);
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
                void daemon.request('prompt/cancel', {
                  cwd: workspaceCwd,
                  agentId: closedState.agentId,
                  sessionId: sid,
                });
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
      const activeAgent: AgentId = view?.agentId ?? daemonConfig.defaultAgent;
      const activeId = view?.activeSessionId ?? null;
      const mirror = mirrors[activeAgent];
      return {
        agentId: activeAgent,
        availableAgents: AVAILABLE_AGENTS,
        connectionState: mirror.connectionState,
        activeSessionId: activeId,
        sessions: mirror.sessions,
        reviewComments:
          resolveReviewTargetWebview() === post ? reviewComments.getComments() : [],
        gitBranch: latestGitBranch,
        githubRepo: latestGitHubRepo,
        quota: latestQuota,
        sessionConfig:
          (activeId ? mirror.sessionConfigById.get(activeId) : null) ?? mirror.sessionConfig,
        contextUsage: activeId ? mirror.usageById.get(activeId) ?? null : null,
        keepaliveStatus: activeId ? mirror.keepaliveById.get(activeId) ?? null : null,
        slashItems: mirror.slashItems,
        historySessions: latestHistorySessions,
        settings: getCombinedSettings(),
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

  void daemon.connect().catch((err) => {
    const msg = err instanceof Error ? err.message : String(err);
    output.appendLine(`[daemon] initial connect failed: ${msg}`);
  });

  const focusOrOpenSession = (agentId: AgentId, sessionId: string) => {
    const existing = Array.from(webviewStates.values()).find(
      (v) => v.agentId === agentId && v.activeSessionId === sessionId
    );
    if (existing) {
      output.appendLine(`[focus] revealing existing ${existing.placement} panelId=${existing.panelId}`);
      if (existing.reveal) {
        existing.reveal();
      } else if (existing.placement === 'sidebar') {
        void vscode.commands.executeCommand('vscodeChat.sidebarView.focus');
      }
      return;
    }
    output.appendLine(`[focus] opening new chat tab for agent=${agentId} session=${sessionId}`);
    openChatTabPanel(sharedHostOptions, {
      agentId,
      sessionId,
    });
  };

  context.subscriptions.push(
    output,
    statusBarItem,
    reviewComments,
    daemon,
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('vscodeChat')) {
        uiSettings = readUiSettings();
        broadcastAll({
          type: 'host/settingsUpdated',
          payload: { settings: getCombinedSettings() },
        });
      }
    }),
    vscode.workspace.onDidSaveTextDocument((doc) => {
      const configPath = normalizeWorkspacePath(getDaemonConfigPath());
      if (normalizeWorkspacePath(doc.uri.fsPath) === configPath) {
        const next = loadDaemonConfig();
        void daemon.request('config/update', { patch: next }).catch((err) => {
          const msg = err instanceof Error ? err.message : String(err);
          output.appendLine(`[daemon] failed to reload saved config: ${msg}`);
        });
      }
    }),
    vscode.window.registerWebviewViewProvider(
      ChatSidebarViewProvider.viewType,
      sidebarProvider,
      { webviewOptions: { retainContextWhenHidden: true } }
    ),
    vscode.commands.registerCommand(
      'vscodeChat.addFileToChat',
      async (uri?: vscode.Uri, uris?: vscode.Uri[]) => {
        const rawUris: string[] = [];
        if (Array.isArray(uris) && uris.length > 0) {
          for (const item of uris) {
            if (item instanceof vscode.Uri) {
              rawUris.push(item.toString());
            }
          }
        } else if (uri instanceof vscode.Uri) {
          rawUris.push(uri.toString());
        } else if (vscode.window.activeTextEditor?.document.uri) {
          rawUris.push(vscode.window.activeTextEditor.document.uri.toString());
        }

        const files = resolveDroppedFilePaths(rawUris, workspaceCwd);
        if (files.length === 0) {
          void vscode.window.showInformationMessage('Dune: No file available to add to chat.');
          return;
        }

        const entries = Array.from(webviewStates.entries());
        const targetEntry =
          (lastActiveWebview && webviewStates.has(lastActiveWebview)
            ? ([lastActiveWebview, webviewStates.get(lastActiveWebview)!] as const)
            : undefined) ??
          entries.find(([, view]) => view.isVisible()) ??
          entries[0];
        if (!targetEntry) {
          void vscode.commands.executeCommand('vscodeChat.sidebarView.focus');
          void vscode.window.showInformationMessage(
            'Dune: Chat panel opened. Please run "Add File to Chat" again.'
          );
          return;
        }
        const [sendToTarget, target] = targetEntry;
        if (target.reveal) {
          target.reveal();
        } else if (target.placement === 'sidebar') {
          void vscode.commands.executeCommand('vscodeChat.sidebarView.focus');
        }
        sendToTarget({
          type: 'host/droppedFilesResolved',
          payload: { files },
        });
      }
    ),
    vscode.commands.registerCommand('vscodeChat.openTab', () => {
      openChatTabPanel(sharedHostOptions);
    }),
    vscode.commands.registerCommand('vscodeChat.newSession', async () => {
      await daemon.request('sessions/create', {
        cwd: workspaceCwd,
        agentId: daemonConfig.defaultAgent,
      });
    }),
    vscode.commands.registerCommand('vscodeChat.openDaemonConfig', async () => {
      const configPath = getDaemonConfigPath();
      if (!fs.existsSync(configPath)) {
        saveDaemonConfig({});
      }
      const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(configPath));
      await vscode.window.showTextDocument(doc);
    }),
    vscode.commands.registerCommand('vscodeChat.openDashboard', async () => {
      try {
        if (!daemon.daemonState) {
          await daemon.connect();
        }
        const state = daemon.daemonState;
        if (!state) {
          void vscode.window.showErrorMessage('Dune: Daemon is not running.');
          return;
        }
        const clientHost = state.host === '0.0.0.0' ? '127.0.0.1' : state.host === '::' ? '::1' : state.host;
        const url = `http://${clientHost}:${state.port}/dashboard`;
        await vscode.env.openExternal(vscode.Uri.parse(url));
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        output.appendLine(`[daemon] open dashboard failed: ${message}`);
        void vscode.window.showErrorMessage(`Dune: Failed to open dashboard — ${message}`);
      }
    }),
    vscode.commands.registerCommand('vscodeChat.restartDaemon', async () => {
      try {
        const next = await vscode.window.withProgress(
          {
            location: vscode.ProgressLocation.Notification,
            title: 'Dune: Restarting daemon…',
          },
          () => daemon.restart()
        );
        void vscode.window.showInformationMessage(
          `Dune daemon restarted (pid=${next.pid}).`
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        output.appendLine(`[daemon] restart failed: ${message}`);
        void vscode.window.showErrorMessage(`Dune: Failed to restart daemon — ${message}`);
      }
    }),
    vscode.commands.registerCommand('vscodeChat.focusAttention', () => {
      const views = Array.from(webviewStates.values());
      const unread = views.find((v) => v.unreadCount > 0);
      if (unread?.reveal) {
        unread.reveal();
        return;
      }
      const streaming = views.find(
        (v) => v.activeSessionId && mirrors[v.agentId].streamingSessions.has(v.activeSessionId)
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
    vscode.commands.registerCommand('vscodeChat.toggleKeepalive', async () => {
      const { paused } = await daemon.request('keepalive/togglePause', { cwd: workspaceCwd });
      void vscode.window.showInformationMessage(
        paused ? 'VSCode Chat: Keep-Alive paused.' : 'VSCode Chat: Keep-Alive resumed.'
      );
    }),
    vscode.window.registerUriHandler({
      handleUri(uri) {
        output.appendLine(`[uri] received ${uri.toString(true)}`);
        const normalizedPath = uri.path.replace(/\/+$/, '');
        if (normalizedPath !== '/open') {
          output.appendLine(`[uri] ignored path=${uri.path}`);
          return;
        }
        const params = new URLSearchParams(uri.query);
        const sessionId = params.get('session')?.trim() ?? '';
        const rawAgent = params.get('agent')?.trim();
        const agentId: AgentId = isAgentId(rawAgent) ? rawAgent : daemonConfig.defaultAgent;
        const targetWorkspace = params.get('workspace')?.trim() ?? '';

        output.appendLine(
          `[uri] handle /open agent=${agentId} session=${sessionId || '(none)'} workspace=${targetWorkspace || '(none)'} currentWorkspace=${workspaceKey}`
        );

        if (!sessionId) {
          void vscode.commands.executeCommand('vscodeChat.focusAttention');
          return;
        }

        if (targetWorkspace && normalizeWorkspacePath(targetWorkspace) !== workspaceKey) {
          output.appendLine(
            `[uri] workspace mismatch target=${normalizeWorkspacePath(targetWorkspace)} current=${workspaceKey}`
          );
          void vscode.window.showWarningMessage(
            `Dune: Session belongs to workspace "${targetWorkspace}". Open that window to view it.`
          );
          return;
        }

        focusOrOpenSession(agentId, sessionId);
      },
    })
  );
}

export function deactivate(): void {
  // Disposed via context.subscriptions
}
