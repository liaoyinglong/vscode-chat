import * as vscode from 'vscode';
import type {
  ExtensionToWebviewMessage,
  WebviewToExtensionMessage,
} from '../shared/protocol.js';
import { AgyAcpClient } from './acpClient.js';
import { openNativeDiff, openWorkspaceFile, registerDiffProvider } from './diffProvider.js';
import { SessionStore } from './sessionStore.js';
import { ChatSidebarViewProvider, openChatTabPanel } from './webviewHost.js';
import {
  buildPromptWithContext,
  getActiveSelectionContext,
  searchWorkspaceFiles,
} from './workspaceContext.js';

export function activate(context: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel('VSCode Chat (ACP)');
  const workspaceCwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? process.cwd();
  const diffProvider = registerDiffProvider(context);
  const sessionStore = new SessionStore(context.workspaceState);
  const acpClient = new AgyAcpClient({
    cwd: workspaceCwd,
    onLog: (line) => output.appendLine(line),
  });

  const webviewSenders = new Set<(msg: ExtensionToWebviewMessage) => void>();

  const broadcast = (msg: ExtensionToWebviewMessage): void => {
    for (const send of webviewSenders) {
      send(msg);
    }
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
        break;
      case 'acp/error':
        sessionStore.recordError(event.payload.sessionId, event.payload.message);
        break;
    }
    broadcast(event);
  });

  const ensureLiveSessionForPrompt = async (requestedSessionId?: string): Promise<string> => {
    const candidate = requestedSessionId ?? sessionStore.getActiveSessionId();
    if (candidate && acpClient.hasLiveSession(candidate)) {
      return candidate;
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
        case 'webview/openDiff':
          await openNativeDiff(diffProvider, message.payload);
          break;
        case 'webview/openFile':
          await openWorkspaceFile(message.payload.path, workspaceCwd, message.payload.line);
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
        case 'acp/switchSession':
          sessionStore.setActiveSession(message.payload.sessionId);
          broadcastSessions();
          break;
        case 'acp/deleteSession':
          sessionStore.deleteSession(message.payload.sessionId);
          broadcastSessions();
          break;
        case 'acp/sendPrompt': {
          const liveSessionId = await ensureLiveSessionForPrompt(message.payload.sessionId);
          sessionStore.appendUserTurn(liveSessionId, message.payload.text);
          broadcastSessions();
          const promptText = buildPromptWithContext(
            message.payload.text,
            message.payload.mentions,
            message.payload.selection
          );
          await acpClient.sendPrompt(liveSessionId, promptText);
          break;
        }
        case 'acp/cancelTurn':
          await acpClient.cancelTurn(message.payload.sessionId);
          break;
        case 'webview/ready':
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
      selection: getActiveSelectionContext(workspaceCwd),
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
      payload: { selection: getActiveSelectionContext(workspaceCwd) },
    });
  };

  context.subscriptions.push(
    output,
    { dispose: () => eventSub.unsubscribe() },
    { dispose: () => acpClient.dispose() },
    vscode.window.onDidChangeTextEditorSelection(() => broadcastSelection()),
    vscode.window.onDidChangeActiveTextEditor(() => broadcastSelection()),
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
