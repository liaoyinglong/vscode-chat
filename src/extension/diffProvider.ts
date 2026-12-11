import * as path from 'node:path';
import * as vscode from 'vscode';
import { parseFileReference } from '../shared/fileLink.js';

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
  line?: number | null,
  endLine?: number | null
): Promise<void> {
  const parsed = parseFileReference(rawPath);
  const cleanPath = parsed?.path ?? rawPath;
  const startLine = line ?? parsed?.line ?? null;
  const stopLine = endLine ?? parsed?.endLine ?? null;

  const resolved = resolveWorkspacePath(cleanPath, workspaceCwd);
  const uri = vscode.Uri.file(resolved);
  const doc = await vscode.workspace.openTextDocument(uri);
  const editor = await vscode.window.showTextDocument(doc, { preview: true });
  if (typeof startLine === 'number' && startLine > 0) {
    const startZero = Math.max(0, Math.min(startLine - 1, doc.lineCount - 1));
    const startPos = new vscode.Position(startZero, 0);
    if (typeof stopLine === 'number' && stopLine >= startLine) {
      const endZero = Math.max(startZero, Math.min(stopLine - 1, doc.lineCount - 1));
      const endPos = doc.lineAt(endZero).range.end;
      editor.selection = new vscode.Selection(startPos, endPos);
      editor.revealRange(new vscode.Range(startPos, endPos), vscode.TextEditorRevealType.InCenter);
    } else {
      editor.selection = new vscode.Selection(startPos, startPos);
      editor.revealRange(
        new vscode.Range(startPos, startPos),
        vscode.TextEditorRevealType.InCenter
      );
    }
  }
}
