import type { ContentBlock } from '@agentclientprotocol/sdk';
import * as vscode from 'vscode';
import type {
  ChatUiSettings,
  ExtensionToWebviewMessage,
  SectionDisplayMode,
  UsageQuotaState,
  WebviewToExtensionMessage,
} from '../shared/protocol.js';
import { AgyAcpClient } from './acpClient.js';
import { openNativeDiff, openWorkspaceFile, registerDiffProvider } from './diffProvider.js';
import { SessionStore } from './sessionStore.js';
import { readAgyUsageQuota, readGitBranch } from './usageService.js';
import { ChatSidebarViewProvider, openChatTabPanel } from './webviewHost.js';
import {
  buildPromptWithContext,
  getActiveSelectionContexts,
  searchWorkspaceFiles,
} from './workspaceContext.js';

function parseSectionMode(value: unknown): SectionDisplayMode {
  return value === 'expanded' || value === 'hidden' ? value : 'collapsed';
}

function readChatSettings(): ChatUiSettings {
  const cfg = vscode.workspace.getConfiguration('vscodeChat');
  return {
    defaultModel: cfg.get<string>('defaultModel', '').trim(),
    defaultEffort: cfg.get<string>('defaultEffort', '').trim(),
    toolCallsDefaultState: parseSectionMode(cfg.get<string>('toolCallsDefaultState', 'collapsed')),
    thoughtDefaultState: parseSectionMode(cfg.get<string>('thoughtDefaultState', 'collapsed')),
  };
}

export function activate(context: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel('VSCode Chat (ACP)');
  const workspaceCwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? process.cwd();
  const diffProvider = registerDiffProvider(context);
  const sessionStore = new SessionStore();
  const acpClient = new AgyAcpClient({
    cwd: workspaceCwd,
    onLog: (line) => output.appendLine(line),
  });
  let currentSettings = readChatSettings();
  acpClient.setDefaultConfig(currentSettings);

  const webviewSenders = new Set<(msg: ExtensionToWebviewMessage) => void>();
  let latestGitBranch: string | null = null;
  let latestQuota: UsageQuotaState | null = null;
  let telemetryInFlight: Promise<void> | null = null;

  const broadcast = (msg: ExtensionToWebviewMessage): void => {
    for (const send of webviewSenders) {
      send(msg);
    }
  };

  const refreshTelemetry = async (): Promise<void> => {
    if (telemetryInFlight) {
      return telemetryInFlight;
    }
    telemetryInFlight = (async () => {
      const modelId = acpClient.sessionConfig?.modelId;
      const [branch, quota] = await Promise.all([
        readGitBranch(workspaceCwd),
        readAgyUsageQuota(workspaceCwd, modelId),
      ]);
      latestGitBranch = branch;
      latestQuota = quota;
      broadcast({
        type: 'host/telemetry',
        payload: { gitBranch: branch, quota },
      });
    })().finally(() => {
      telemetryInFlight = null;
    });
    return telemetryInFlight;
  };

  const broadcastSessions = (): void => {
    broadcast({
      type: 'host/sessionsUpdated',
      payload: {
        activeSessionId: sessionStore.getActiveSessionId(),
        sessions: sessionStore.getSessions(),
      },
    });
  };

  let sessionsSyncInFlight: Promise<void> | null = null;
  const refreshSessionsFromAcp = async (): Promise<void> => {
    if (sessionsSyncInFlight) {
      return sessionsSyncInFlight;
    }
    sessionsSyncInFlight = (async () => {
      try {
        const listed = await acpClient.listSessions(workspaceCwd);
        sessionStore.syncFromAcp(listed);
        broadcastSessions();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        output.appendLine(`[session/list] ${msg}`);
      }
    })().finally(() => {
      sessionsSyncInFlight = null;
    });
    return sessionsSyncInFlight;
  };

  const eventSub = acpClient.events$.subscribe((event) => {
    switch (event.type) {
      case 'acp/sessionCreated':
        sessionStore.ensureSession(event.payload.sessionId);
        broadcastSessions();
        break;
      case 'acp/agentMessageChunk':
        sessionStore.appendAssistantChunk(event.payload.sessionId, event.payload.text);
        break;
      case 'acp/agentThoughtChunk':
        sessionStore.appendThoughtChunk(event.payload.sessionId, event.payload.text);
        break;
      case 'acp/toolCall':
        sessionStore.upsertToolCall(event.payload.sessionId, event.payload);
        break;
      case 'acp/turnFinished':
        sessionStore.finishTurn(event.payload.sessionId, event.payload.stopReason);
        void refreshTelemetry();
        void refreshSessionsFromAcp();
        break;
      case 'acp/sessionConfig':
        void refreshTelemetry();
        break;
      case 'acp/error':
        sessionStore.recordError(event.payload.sessionId, event.payload.message);
        break;
    }
    broadcast(event);
  });

  const ensureLiveSessionForPrompt = async (requestedSessionId?: string): Promise<string> => {
    const candidate = requestedSessionId ?? sessionStore.getActiveSessionId();
    if (candidate) {
      if (acpClient.hasLiveSession(candidate)) {
        return candidate;
      }
      const isKnownAcpSession = sessionStore.getSessions().some((s) => s.id === candidate);
      if (isKnownAcpSession) {
        const turns = await acpClient.loadSession(candidate, workspaceCwd);
        sessionStore.setSessionTurns(candidate, turns);
        sessionStore.setActiveSession(candidate);
        broadcastSessions();
        return candidate;
      }
    }
    const created = await acpClient.createSession(workspaceCwd);
    sessionStore.ensureSession(created);
    broadcastSessions();
    return created;
  };

  const handleWebviewMessage = async (
    message: WebviewToExtensionMessage,
    post: (msg: ExtensionToWebviewMessage) => void
  ): Promise<void> => {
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
        case 'acp/newSession':
          await acpClient.createSession(workspaceCwd);
          break;
        case 'acp/switchSession': {
          const targetId = message.payload.sessionId;
          sessionStore.setActiveSession(targetId);
          broadcastSessions();
          if (!sessionStore.isLoaded(targetId) || !acpClient.hasLiveSession(targetId)) {
            const turns = await acpClient.loadSession(targetId, workspaceCwd);
            sessionStore.setSessionTurns(targetId, turns);
            broadcastSessions();
          }
          break;
        }
        case 'acp/deleteSession':
          break;
        case 'acp/sendPrompt': {
          const liveSessionId = await ensureLiveSessionForPrompt(message.payload.sessionId);
          sessionStore.appendUserTurn(liveSessionId, message.payload.text);
          broadcastSessions();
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
            await acpClient.sendPrompt(liveSessionId, blocks);
          } else {
            await acpClient.sendPrompt(liveSessionId, promptText);
          }
          break;
        }
        case 'acp/cancelTurn':
          await acpClient.cancelTurn(message.payload.sessionId);
          break;
        case 'acp/setConfigOption': {
          const sid = await ensureLiveSessionForPrompt(message.payload.sessionId);
          await acpClient.setConfigOption(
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
          void refreshSessionsFromAcp();
          break;
      }
    } catch (err) {
      const text = err instanceof Error ? err.message : String(err);
      output.appendLine(`[error] ${text}`);
      post({ type: 'acp/error', payload: { message: text } });
    }
  };

  const registerSender = (send: (msg: ExtensionToWebviewMessage) => void) => {
    webviewSenders.add(send);
    return () => webviewSenders.delete(send);
  };

  const sharedHostOptions = {
    extensionUri: context.extensionUri,
    getInitState: () => ({
      connectionState: acpClient.connectionState,
      activeSessionId: sessionStore.getActiveSessionId(),
      sessions: sessionStore.getSessions(),
      selections: getActiveSelectionContexts(workspaceCwd),
      gitBranch: latestGitBranch,
      quota: latestQuota,
      sessionConfig: acpClient.sessionConfig,
      contextUsage: acpClient.getSessionUsage(sessionStore.getActiveSessionId()),
      settings: currentSettings,
    }),
    onMessage: (msg: WebviewToExtensionMessage, post: (m: ExtensionToWebviewMessage) => void) => {
      void handleWebviewMessage(msg, post);
    },
    onWebviewRegistered: registerSender,
  };

  const sidebarProvider = new ChatSidebarViewProvider(sharedHostOptions);

  const broadcastSelection = () => {
    broadcast({
      type: 'host/selectionChanged',
      payload: { selections: getActiveSelectionContexts(workspaceCwd) },
    });
  };

  context.subscriptions.push(
    output,
    { dispose: () => eventSub.unsubscribe() },
    { dispose: () => acpClient.dispose() },
    vscode.window.onDidChangeTextEditorSelection(() => broadcastSelection()),
    vscode.window.onDidChangeActiveTextEditor(() => broadcastSelection()),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('vscodeChat')) {
        currentSettings = readChatSettings();
        acpClient.setDefaultConfig(currentSettings);
        broadcast({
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
    vscode.commands.registerCommand('vscodeChat.newSession', () => {
      void acpClient.createSession(workspaceCwd);
    })
  );
}

export function deactivate(): void {}
