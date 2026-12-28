import * as crypto from 'node:crypto';
import * as vscode from 'vscode';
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
  ReviewCommentItem,
  SessionConfigState,
  SlashCommandItem,
  UsageQuotaState,
  WebviewPlacement,
  WebviewToExtensionMessage,
} from '@vscode-chat/shared/protocol';

export interface WebviewRegistrationMeta {
  placement: WebviewPlacement;
  initialAgentId?: AgentId;
  initialSessionId?: string | null;
  setTitle?: (title: string) => void;
  setBadge?: (badge: vscode.ViewBadge | undefined) => void;
  isVisible?: () => boolean;
  reveal?: () => void;
}

export interface WebviewHostOptions {
  extensionUri: vscode.Uri;
  placement: WebviewPlacement;
  getInitState: (post: (msg: ExtensionToWebviewMessage) => void) => {
    agentId: AgentId;
    availableAgents: AgentDescriptor[];
    connectionState: AcpConnectionState;
    activeSessionId: string | null;
    sessions: PersistedSession[];
    reviewComments: ReviewCommentItem[];
    gitBranch?: string | null;
    githubRepo?: string | null;
    quota?: UsageQuotaState | null;
    sessionConfig?: SessionConfigState | null;
    contextUsage?: ContextUsageState | null;
    keepaliveStatus?: KeepaliveSessionStatus | null;
    slashItems?: SlashCommandItem[];
    historySessions?: HistorySessionSummary[];
    settings?: ChatUiSettings;
  };
  onMessage: (message: WebviewToExtensionMessage, post: (msg: ExtensionToWebviewMessage) => void) => void;
  onWebviewRegistered?: (
    post: (msg: ExtensionToWebviewMessage) => void,
    meta: WebviewRegistrationMeta
  ) => () => void;
  onWebviewActivated?: (post: (msg: ExtensionToWebviewMessage) => void) => void;
  onWebviewVisibilityChanged?: (
    post: (msg: ExtensionToWebviewMessage) => void,
    visible: boolean
  ) => void;
}

export function buildWebviewHtml(webview: vscode.Webview, extensionUri: vscode.Uri): string {
  const scriptUri = webview.asWebviewUri(
    vscode.Uri.joinPath(extensionUri, 'dist', 'webview', 'webview.js')
  );
  const styleUri = webview.asWebviewUri(
    vscode.Uri.joinPath(extensionUri, 'dist', 'webview', 'assets', 'stylex.css')
  );
  const nonce = crypto.randomBytes(16).toString('hex');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; font-src ${webview.cspSource}; img-src ${webview.cspSource} data:;" />
  <style>
    html, body, #root {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      overflow: hidden;
    }
    @layer base {
      *, *::before, *::after {
        box-sizing: border-box;
      }
      button, input, textarea, select {
        font: inherit;
        color: inherit;
        border: 0;
        margin: 0;
        background: transparent;
      }
      * {
        scrollbar-width: thin;
        scrollbar-color: var(--vscode-scrollbarSlider-background, rgba(128,128,128,0.3)) transparent;
      }
      ::-webkit-scrollbar {
        width: 6px;
        height: 6px;
      }
      ::-webkit-scrollbar-track {
        background: transparent;
      }
      ::-webkit-scrollbar-thumb {
        background: var(--vscode-scrollbarSlider-background, rgba(128,128,128,0.3));
        border-radius: 999px;
      }
      ::-webkit-scrollbar-thumb:hover {
        background: var(--vscode-scrollbarSlider-hoverBackground, rgba(128,128,128,0.5));
      }
    }
  </style>
  <link rel="stylesheet" href="${styleUri.toString()}" />
  <title>VSCode Chat</title>
</head>
<body>
  <div id="root"></div>
  <script type="module" nonce="${nonce}" src="${scriptUri.toString()}"></script>
</body>
</html>`;
}

export function attachWebviewBridge(
  webview: vscode.Webview,
  options: WebviewHostOptions,
  extra?: {
    setTitle?: (title: string) => void;
    setBadge?: (badge: vscode.ViewBadge | undefined) => void;
    isVisible?: () => boolean;
    reveal?: () => void;
    initialAgentId?: AgentId;
    initialSessionId?: string | null;
  }
): { post: (msg: ExtensionToWebviewMessage) => void; dispose: () => void } {
  webview.options = {
    enableScripts: true,
    localResourceRoots: [vscode.Uri.joinPath(options.extensionUri, 'dist', 'webview')],
  };
  webview.html = buildWebviewHtml(webview, options.extensionUri);

  const post = (msg: ExtensionToWebviewMessage): void => {
    void webview.postMessage(msg);
  };

  const unregister = options.onWebviewRegistered?.(post, {
    placement: options.placement,
    initialAgentId: extra?.initialAgentId,
    initialSessionId: extra?.initialSessionId,
    setTitle: extra?.setTitle,
    setBadge: extra?.setBadge,
    isVisible: extra?.isVisible,
    reveal: extra?.reveal,
  });

  const msgDisposable = webview.onDidReceiveMessage((raw: unknown) => {
    if (!raw || typeof raw !== 'object' || !('type' in raw)) {
      return;
    }
    const message = raw as WebviewToExtensionMessage;
    if (message.type !== 'webview/ping') {
      options.onWebviewActivated?.(post);
    }
    if (message.type === 'webview/ready') {
      const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
      const workspaceName = workspaceFolder?.name ?? null;
      const workspaceRoot = workspaceFolder?.uri.fsPath ?? null;
      const initState = options.getInitState(post);
      post({
        type: 'host/init',
        payload: {
          placement: options.placement,
          workspaceName,
          workspaceRoot,
          agentId: initState.agentId,
          availableAgents: initState.availableAgents,
          connectionState: initState.connectionState,
          activeSessionId: initState.activeSessionId,
          sessions: initState.sessions,
          reviewComments: initState.reviewComments,
          gitBranch: initState.gitBranch ?? null,
          githubRepo: initState.githubRepo ?? null,
          quota: initState.quota ?? null,
          sessionConfig: initState.sessionConfig ?? null,
          contextUsage: initState.contextUsage ?? null,
          keepaliveStatus: initState.keepaliveStatus ?? null,
          slashItems: initState.slashItems ?? [],
          historySessions: initState.historySessions ?? [],
          settings: initState.settings,
        },
      });
    }
    options.onMessage(message, post);
  });

  return {
    post,
    dispose: () => {
      msgDisposable.dispose();
      unregister?.();
    },
  };
}

export class ChatSidebarViewProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 'vscodeChat.sidebarView';

  constructor(private readonly options: Omit<WebviewHostOptions, 'placement'>) {}

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    const bridge = attachWebviewBridge(
      webviewView.webview,
      {
        ...this.options,
        placement: 'sidebar',
      },
      {
        setTitle: (title) => {
          webviewView.title = title;
        },
        setBadge: (badge) => {
          webviewView.badge = badge;
        },
        isVisible: () => webviewView.visible,
        reveal: () => webviewView.show(false),
      }
    );
    if (webviewView.visible) {
      this.options.onWebviewActivated?.(bridge.post);
      this.options.onWebviewVisibilityChanged?.(bridge.post, true);
      bridge.post({ type: 'host/focusComposer' });
    }
    const visibilitySub = webviewView.onDidChangeVisibility(() => {
      this.options.onWebviewVisibilityChanged?.(bridge.post, webviewView.visible);
      if (webviewView.visible) {
        this.options.onWebviewActivated?.(bridge.post);
        bridge.post({ type: 'host/focusComposer' });
      }
    });
    webviewView.onDidDispose(() => {
      visibilitySub.dispose();
      bridge.dispose();
    });
  }
}

export function openChatTabPanel(
  options: Omit<WebviewHostOptions, 'placement'>,
  initial?: { agentId?: AgentId; sessionId?: string | null }
): vscode.WebviewPanel {
  const panel = vscode.window.createWebviewPanel(
    'vscodeChat.tabView',
    'VSCode Chat',
    vscode.ViewColumn.Beside,
    {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [vscode.Uri.joinPath(options.extensionUri, 'dist', 'webview')],
    }
  );
  panel.iconPath = {
    light: vscode.Uri.joinPath(options.extensionUri, 'media', 'chat-icon-light.svg'),
    dark: vscode.Uri.joinPath(options.extensionUri, 'media', 'chat-icon-dark.svg'),
  };

  const bridge = attachWebviewBridge(
    panel.webview,
    {
      ...options,
      placement: 'tab',
    },
    {
      initialAgentId: initial?.agentId,
      initialSessionId: initial?.sessionId,
      setTitle: (title) => {
        panel.title = title;
      },
      isVisible: () => panel.active,
      reveal: () => panel.reveal(panel.viewColumn, false),
    }
  );
  options.onWebviewActivated?.(bridge.post);
  options.onWebviewVisibilityChanged?.(bridge.post, panel.active);
  if (panel.active) {
    bridge.post({ type: 'host/focusComposer' });
  }
  const viewStateSub = panel.onDidChangeViewState((e) => {
    options.onWebviewVisibilityChanged?.(bridge.post, e.webviewPanel.active);
    if (e.webviewPanel.active) {
      options.onWebviewActivated?.(bridge.post);
      bridge.post({ type: 'host/focusComposer' });
    }
  });
  panel.onDidDispose(() => {
    viewStateSub.dispose();
    bridge.dispose();
  });
  return panel;
}
