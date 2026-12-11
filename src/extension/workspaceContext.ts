import * as path from 'node:path';
import * as vscode from 'vscode';
import type { EditorSelectionContext, WorkspaceFileItem } from '../shared/protocol.js';

const MAX_SELECTION_CHARS = 8000;

export function getActiveSelectionContext(workspaceCwd: string): EditorSelectionContext | null {
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.selection.isEmpty) {
    return null;
  }
  const doc = editor.document;
  if (doc.uri.scheme !== 'file') {
    return null;
  }
  const rawText = doc.getText(editor.selection);
  if (!rawText.trim()) {
    return null;
  }
  const text =
    rawText.length > MAX_SELECTION_CHARS
      ? `${rawText.slice(0, MAX_SELECTION_CHARS)}\n... [truncated]`
      : rawText;
  const fullPath = doc.uri.fsPath;
  const relativePath = path.relative(workspaceCwd, fullPath) || path.basename(fullPath);

  return {
    path: fullPath,
    relativePath,
    startLine: editor.selection.start.line + 1,
    endLine: editor.selection.end.line + 1,
    text,
  };
}

export async function searchWorkspaceFiles(
  query: string,
  workspaceCwd: string
): Promise<WorkspaceFileItem[]> {
  const uris = await vscode.workspace.findFiles(
    '**/*',
    '**/{node_modules,.git,dist,.next,build,target}/**',
    250
  );
  const needle = query.trim().toLowerCase();
  const items: WorkspaceFileItem[] = [];

  for (const uri of uris) {
    const fullPath = uri.fsPath;
    const relativePath = path.relative(workspaceCwd, fullPath) || path.basename(fullPath);
    if (!needle || relativePath.toLowerCase().includes(needle)) {
      items.push({ relativePath, fullPath });
    }
  }

  items.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  return items.slice(0, 15);
}

export function buildPromptWithContext(
  text: string,
  mentions?: string[],
  selection?: EditorSelectionContext | null
): string {
  const sections: string[] = [];
  if (mentions && mentions.length > 0) {
    sections.push(
      `Referenced workspace files:\n${mentions.map((m) => `- ${m}`).join('\n')}`
    );
  }
  if (selection) {
    sections.push(
      `Active editor selection (${selection.relativePath}:${selection.startLine}-${selection.endLine}):\n\`\`\`\n${selection.text}\n\`\`\``
    );
  }
  if (sections.length === 0) {
    return text;
  }
  return `${sections.join('\n\n')}\n\n${text}`;
}
