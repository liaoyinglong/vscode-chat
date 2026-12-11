import * as crypto from 'node:crypto';
import * as vscode from 'vscode';
import type {
  AcpConnectionState,
  EditorSelectionContext,
  ExtensionToWebviewMessage,
  PersistedSession,
  WebviewPlacement,
  WebviewToExtensionMessage,
} from '../shared/protocol.js';

export interface WebviewHostOptions {
  extensionUri: vscode.Uri;
  placement: WebviewPlacement;
  getInitState: () => {
    connectionState: AcpConnectionState;
    activeSessionId: string | null;
    sessions: PersistedSession[];
    selection: EditorSelectionContext | null;
  };
  onMessage: (message: WebviewToExtensionMessage, post: (msg: ExtensionToWebviewMessage) => void) => void;
  onWebviewRegistered?: (post: (msg: ExtensionToWebviewMessage) => void) => () => void;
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
  options: WebviewHostOptions
): vscode.Disposable {
  webview.options = {
    enableScripts: true,
    localResourceRoots: [vscode.Uri.joinPath(options.extensionUri, 'dist', 'webview')],
  };
  webview.html = buildWebviewHtml(webview, options.extensionUri);

  const post = (msg: ExtensionToWebviewMessage): void => {
    void webview.postMessage(msg);
  };

  const unregister = options.onWebviewRegistered?.(post);

  const msgDisposable = webview.onDidReceiveMessage((raw: unknown) => {
    if (!raw || typeof raw !== 'object' || !('type' in raw)) {
      return;
    }
    const message = raw as WebviewToExtensionMessage;
    if (message.type === 'webview/ready') {
      const workspaceName = vscode.workspace.workspaceFolders?.[0]?.name ?? null;
      const initState = options.getInitState();
      post({
        type: 'host/init',
        payload: {
          placement: options.placement,
          workspaceName,
          connectionState: initState.connectionState,
          activeSessionId: initState.activeSessionId,
          sessions: initState.sessions,
          selection: initState.selection,
        },
      });
    }
    options.onMessage(message, post);
  });

  return {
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
    const disposable = attachWebviewBridge(webviewView.webview, {
      ...this.options,
      placement: 'sidebar',
    });
    webviewView.onDidDispose(() => disposable.dispose());
  }
}

export function openChatTabPanel(
  options: Omit<WebviewHostOptions, 'placement'>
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

  const disposable = attachWebviewBridge(panel.webview, {
    ...options,
    placement: 'tab',
  });
  panel.onDidDispose(() => disposable.dispose());
  return panel;
}
