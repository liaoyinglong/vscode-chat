import type {
  ExtensionToWebviewMessage,
  WebviewToExtensionMessage,
} from '@vscode-chat/shared/protocol';

interface VsCodeWebviewApi {
  postMessage: (message: WebviewToExtensionMessage) => void;
}

declare function acquireVsCodeApi(): VsCodeWebviewApi;

let cachedApi: VsCodeWebviewApi | null = null;

function getVsCodeApi(): VsCodeWebviewApi {
  if (cachedApi) {
    return cachedApi;
  }
  if (typeof acquireVsCodeApi === 'function') {
    cachedApi = acquireVsCodeApi();
    return cachedApi;
  }
  cachedApi = {
    postMessage: () => {},
  };
  return cachedApi;
}

export function postToExtension(message: WebviewToExtensionMessage): void {
  getVsCodeApi().postMessage(message);
}

export function onExtensionMessage(
  handler: (message: ExtensionToWebviewMessage) => void
): () => void {
  const listener = (event: MessageEvent<ExtensionToWebviewMessage>) => {
    if (event.data && typeof event.data === 'object' && 'type' in event.data) {
      handler(event.data);
    }
  };
  window.addEventListener('message', listener);
  return () => window.removeEventListener('message', listener);
}
