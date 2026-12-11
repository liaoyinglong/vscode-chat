import type { ContentBlock } from '@agentclientprotocol/sdk';
import * as vscode from 'vscode';
import type {
  AgentDescriptor,
  AgentId,
  ChatUiSettings,
  ExtensionToWebviewMessage,
  SectionDisplayMode,
  UsageQuotaState,
  WebviewToExtensionMessage,
} from '../shared/protocol.js';
import { AgyAcpClient } from './acpClient.js';
import type { AgentBackend } from './agentBackend.js';
import { openNativeDiff, openWorkspaceFile, registerDiffProvider } from './diffProvider.js';
import { PiBackend } from './piBackend.js';
import { SessionStore } from './sessionStore.js';
import { readAgyUsageQuota, readGitBranch } from './usageService.js';
import {
  ChatSidebarViewProvider,
  openChatTabPanel,
  type WebviewRegistrationMeta,
} from './webviewHost.js';
import {
  buildPromptWithContext,
  getActiveSelectionContexts,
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

function readChatSettings(): ChatUiSettings {
  const cfg = vscode.workspace.getConfiguration('vscodeChat');
  return {
    defaultAgent: parseAgentId(cfg.get<string>('defaultAgent', 'agy')),
    piCommand: cfg.get<string>('piCommand', 'pi').trim() || 'pi',
    defaultModel: cfg.get<string>('defaultModel', '').trim(),
    defaultEffort: cfg.get<string>('defaultEffort', '').trim(),
    toolCallsDefaultState: parseSectionMode(cfg.get<string>('toolCallsDefaultState', 'collapsed')),
    thoughtDefaultState: parseSectionMode(cfg.get<string>('thoughtDefaultState', 'collapsed')),
  };
}

interface AgentRuntime {
  backend: AgentBackend;
  store: SessionStore;
  sessionsSyncInFlight: Promise<void> | null;
}

export function activate(context: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel('VSCode Chat');
  const workspaceCwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? process.cwd();
  const diffProvider = registerDiffProvider(context);
  let currentSettings = readChatSettings();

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
  agyBackend.setDefaultConfig(currentSettings);
  piBackend.setDefaultConfig({ defaultEffort: currentSettings.defaultEffort });

  const runtimes: Record<AgentId, AgentRuntime> = {
    agy: { backend: agyBackend, store: new SessionStore(), sessionsSyncInFlight: null },
    pi: { backend: piBackend, store: new SessionStore(), sessionsSyncInFlight: null },
  };

  type WebviewSender = (msg: ExtensionToWebviewMessage) => void;
  interface WebviewViewState {
    agentId: AgentId;
    activeSessionId: string | null;
    placement: 'sidebar' | 'tab';
    setTitle?: (title: string) => void;
  }

  const webviewStates = new Map<WebviewSender, WebviewViewState>();
  let latestGitBranch: string | null = null;
  let latestQuota: UsageQuotaState | null = null;
  let telemetryInFlight: Promise<void> | null = null;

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
    const runtime = runtimes[viewState.agentId];
    const sid = viewState.activeSessionId;
    const session = sid ? runtime.store.getSessions().find((s) => s.id === sid) : undefined;
    const label = session?.title?.trim();
    const runningPrefix = sid && runtime.store.isSessionStreaming(sid) ? '● ' : '';
    const agentPrefix = viewState.agentId === 'pi' ? '[pi] ' : '';
    viewState.setTitle(
      label && label !== 'New Thread'
        ? `${runningPrefix}${agentPrefix}${label.slice(0, 28)}`
        : `${runningPrefix}${agentPrefix}VSCode Chat`
    );
  };

  const setViewActiveSession = (
    post: WebviewSender,
    agentId: AgentId,
    sessionId: string | null
  ): void => {
    const viewState = webviewStates.get(post);
    const runtime = runtimes[agentId];
    if (viewState) {
      viewState.agentId = agentId;
      viewState.activeSessionId = sessionId;
      updateTabTitleForView(viewState);
    }
    post({
      type: 'host/activeSessionChanged',
      payload: {
        agentId,
        sessionId,
        connectionState: runtime.backend.connectionState,
        connectionError: runtime.backend.connectionError,
        config: runtime.backend.getSessionConfig(sessionId),
        usage: runtime.backend.getSessionUsage(sessionId),
      },
    });
  };

  const refreshTelemetry = async (): Promise<void> => {
    if (telemetryInFlight) {
      return telemetryInFlight;
    }
    telemetryInFlight = (async () => {
      const modelId = runtimes.agy.backend.sessionConfig?.modelId;
      const [branch, quota] = await Promise.all([
        readGitBranch(workspaceCwd),
        readAgyUsageQuota(workspaceCwd, modelId),
      ]);
      latestGitBranch = branch;
      latestQuota = quota;
      broadcastAll({
        type: 'host/telemetry',
        payload: { gitBranch: branch, quota },
      });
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
          for (const viewState of webviewStates.values()) {
            if (viewState.agentId === agentId) {
              updateTabTitleForView(viewState);
            }
          }
          if (agentId === 'agy') {
            void refreshTelemetry();
          }
          void refreshSessionsForAgent(agentId);
          break;
        case 'acp/sessionConfig':
          if (agentId === 'agy') {
            void refreshTelemetry();
          }
          break;
        case 'acp/error':
          runtime.store.recordError(event.payload.sessionId, event.payload.message);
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
            type: 'host/sessionsUpdated',
            payload: { sessions: nextRuntime.store.getSessions() },
          });
          void refreshSessionsForAgent(nextAgent);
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
          setViewActiveSession(post, agentId, targetId);
          if (!runtime.store.isLoaded(targetId) || !runtime.backend.hasLiveSession(targetId)) {
            const turns = await runtime.backend.loadSession(targetId, workspaceCwd);
            runtime.store.setSessionTurns(targetId, turns);
            broadcastSessionsForAgent(agentId);
            setViewActiveSession(post, agentId, targetId);
          }
          break;
        }
        case 'acp/deleteSession':
          break;
        case 'acp/sendPrompt': {
          const { agentId: activeAgent, sessionId: liveSessionId } =
            await ensureLiveSessionForView(post, message.payload.sessionId);
          const activeRuntime = runtimes[activeAgent];
          activeRuntime.store.appendUserTurn(liveSessionId, message.payload.text);
          broadcastSessionsForAgent(activeAgent);
          const promptText = buildPromptWithContext(
            message.payload.text,
            message.payload.mentions,
            message.payload.selections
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
          await runtimes[activeAgent].backend.setConfigOption(
            sid,
            message.payload.configId,
            message.payload.value
          );
          break;
        }
        case 'webview/refreshTelemetry':
          await refreshTelemetry();
          break;
        case 'webview/ready':
          void refreshTelemetry();
          void refreshSessionsForAgent(agentId);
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
      setTitle: meta.setTitle,
    };
    webviewStates.set(send, viewState);
    updateTabTitleForView(viewState);
    return () => {
      const closedState = webviewStates.get(send);
      webviewStates.delete(send);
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
        selections: getActiveSelectionContexts(workspaceCwd),
        gitBranch: latestGitBranch,
        quota: latestQuota,
        sessionConfig: runtime.backend.getSessionConfig(activeId),
        contextUsage: runtime.backend.getSessionUsage(activeId),
        settings: currentSettings,
      };
    },
    onMessage: (msg: WebviewToExtensionMessage, post: WebviewSender) => {
      void handleWebviewMessage(msg, post);
    },
    onWebviewRegistered: registerSender,
  };

  const sidebarProvider = new ChatSidebarViewProvider(sharedHostOptions);

  const broadcastSelection = () => {
    broadcastAll({
      type: 'host/selectionChanged',
      payload: { selections: getActiveSelectionContexts(workspaceCwd) },
    });
  };

  context.subscriptions.push(
    output,
    { dispose: () => eventSubs.forEach((s) => s.unsubscribe()) },
    { dispose: () => agyBackend.dispose() },
    { dispose: () => piBackend.dispose() },
    vscode.window.onDidChangeTextEditorSelection(() => broadcastSelection()),
    vscode.window.onDidChangeActiveTextEditor(() => broadcastSelection()),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('vscodeChat')) {
        currentSettings = readChatSettings();
        agyBackend.setDefaultConfig(currentSettings);
        piBackend.setDefaultConfig({ defaultEffort: currentSettings.defaultEffort });
        piBackend.updateCommand(currentSettings.piCommand);
        broadcastAll({
          type: 'host/settingsUpdated',
          payload: { settings: currentSettings },
        });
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
    })
  );
}

export function deactivate(): void {
  // Disposed via context.subscriptions
}
