import * as path from 'node:path';
import * as vscode from 'vscode';

const DIFF_SCHEME = 'vscode-chat-diff';

export class VirtualDiffContentProvider implements vscode.TextDocumentContentProvider {
  private readonly contents = new Map<string, string>();
  private counter = 0;

  public storeContent(filePath: string, side: 'before' | 'after', content: string): vscode.Uri {
    const id = `${++this.counter}-${side}-${path.basename(filePath)}`;
    this.contents.set(id, content);
    return vscode.Uri.from({
      scheme: DIFF_SCHEME,
      path: `/${id}`,
      query: filePath,
    });
  }

  public provideTextDocumentContent(uri: vscode.Uri): string {
    const key = uri.path.startsWith('/') ? uri.path.slice(1) : uri.path;
    return this.contents.get(key) ?? '';
  }

  public dispose(): void {
    this.contents.clear();
  }
}

export function registerDiffProvider(
  context: vscode.ExtensionContext
): VirtualDiffContentProvider {
  const provider = new VirtualDiffContentProvider();
  context.subscriptions.push(
    provider,
    vscode.workspace.registerTextDocumentContentProvider(DIFF_SCHEME, provider)
  );
  return provider;
}

export async function openNativeDiff(
  provider: VirtualDiffContentProvider,
  params: { path: string; oldText?: string | null; newText: string; title?: string }
): Promise<void> {
  const leftUri = provider.storeContent(params.path, 'before', params.oldText ?? '');
  const rightUri = provider.storeContent(params.path, 'after', params.newText);
  const label = params.title ?? `${path.basename(params.path)} (ACP Diff)`;
  await vscode.commands.executeCommand('vscode.diff', leftUri, rightUri, label);
}

export function resolveWorkspacePath(rawPath: string, workspaceCwd: string): string {
  if (path.isAbsolute(rawPath)) {
    return rawPath;
  }
  return path.resolve(workspaceCwd, rawPath);
}

export async function openWorkspaceFile(
  rawPath: string,
  workspaceCwd: string,
  line?: number | null
): Promise<void> {
  const resolved = resolveWorkspacePath(rawPath, workspaceCwd);
  const uri = vscode.Uri.file(resolved);
  const doc = await vscode.workspace.openTextDocument(uri);
  const editor = await vscode.window.showTextDocument(doc, { preview: true });
  if (typeof line === 'number' && line > 0) {
    const zeroBased = Math.max(0, Math.min(line - 1, doc.lineCount - 1));
    const pos = new vscode.Position(zeroBased, 0);
    editor.selection = new vscode.Selection(pos, pos);
    editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
  }
}
