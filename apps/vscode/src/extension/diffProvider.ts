import * as path from 'node:path';
import * as vscode from 'vscode';
import { normalizeFileUriPath, parseFileReference } from '@vscode-chat/shared/fileLink';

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

async function statPath(uri: vscode.Uri): Promise<vscode.FileStat | null> {
  try {
    return await vscode.workspace.fs.stat(uri);
  } catch {
    return null;
  }
}

async function revealDirectory(uri: vscode.Uri): Promise<void> {
  const inWorkspace = vscode.workspace.getWorkspaceFolder(uri) !== undefined;
  await vscode.commands.executeCommand(inWorkspace ? 'revealInExplorer' : 'revealFileInOS', uri);
}

function expandBraceCandidates(filePath: string, limit = 20): string[] {
  const match = /^(.*?)\{([^}]+)\}(.*)$/.exec(filePath);
  if (!match || !match[2].includes(',')) {
    return [];
  }
  const [, prefix, inner, suffix] = match;
  return inner
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .slice(0, limit)
    .map((part) => `${prefix}${part}${suffix}`);
}

async function openFileUriAtRange(
  uri: vscode.Uri,
  startLine: number | null,
  stopLine: number | null
): Promise<void> {
  if (typeof startLine !== 'number' || startLine <= 0) {
    await vscode.commands.executeCommand('vscode.open', uri, { preview: true });
    return;
  }

  const doc = await vscode.workspace.openTextDocument(uri);
  const editor = await vscode.window.showTextDocument(doc, { preview: true });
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

async function tryHandleBracePath(
  resolved: string,
  workspaceCwd: string,
  startLine: number | null,
  stopLine: number | null
): Promise<boolean> {
  const candidates = expandBraceCandidates(resolved);
  if (candidates.length === 0) {
    return false;
  }

  const existingFiles: { label: string; uri: vscode.Uri }[] = [];
  const existingDirs: vscode.Uri[] = [];
  for (const candidate of candidates) {
    const candidateUri = vscode.Uri.file(resolveWorkspacePath(candidate, workspaceCwd));
    const stat = await statPath(candidateUri);
    if (!stat) continue;
    if ((stat.type & vscode.FileType.Directory) !== 0) {
      existingDirs.push(candidateUri);
    } else {
      existingFiles.push({ label: path.basename(candidate), uri: candidateUri });
    }
  }

  if (existingFiles.length === 1) {
    await openFileUriAtRange(existingFiles[0].uri, startLine, stopLine);
    return true;
  }
  if (existingFiles.length > 1) {
    const picked = await vscode.window.showQuickPick(
      existingFiles.map((f) => ({ label: f.label, description: f.uri.fsPath, uri: f.uri })),
      { placeHolder: 'Select file to open' }
    );
    if (picked) {
      await openFileUriAtRange(picked.uri, startLine, stopLine);
    }
    return true;
  }

  const prefixBeforeBrace = resolved.slice(0, resolved.indexOf('{')).replace(/[/\\]+$/, '');
  if (prefixBeforeBrace) {
    const parentUri = vscode.Uri.file(prefixBeforeBrace);
    const parentStat = await statPath(parentUri);
    if (parentStat && (parentStat.type & vscode.FileType.Directory) !== 0) {
      await revealDirectory(parentUri);
      return true;
    }
  }
  if (existingDirs.length > 0) {
    await revealDirectory(existingDirs[0]);
    return true;
  }
  return false;
}

export async function openWorkspaceFile(
  rawPath: string,
  workspaceCwd: string,
  line?: number | null,
  endLine?: number | null
): Promise<void> {
  const parsed = parseFileReference(rawPath);
  const cleanPath = parsed?.path ?? normalizeFileUriPath(rawPath);
  const startLine = line ?? parsed?.line ?? null;
  const stopLine = endLine ?? parsed?.endLine ?? null;

  const resolved = resolveWorkspacePath(cleanPath, workspaceCwd);
  const uri = vscode.Uri.file(resolved);
  const stat = await statPath(uri);

  if (stat) {
    if ((stat.type & vscode.FileType.Directory) !== 0) {
      await revealDirectory(uri);
      return;
    }
    await openFileUriAtRange(uri, startLine, stopLine);
    return;
  }

  if (await tryHandleBracePath(resolved, workspaceCwd, startLine, stopLine)) {
    return;
  }

  void vscode.window.showWarningMessage(`File not found: ${resolved}`);
}
