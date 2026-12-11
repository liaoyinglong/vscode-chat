import * as path from 'node:path';
import * as vscode from 'vscode';
import type { EditorSelectionContext, WorkspaceFileItem } from '../shared/protocol.js';

const MAX_SELECTION_CHARS = 8000;

export function getActiveSelectionContexts(workspaceCwd: string): EditorSelectionContext[] {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    return [];
  }
  const doc = editor.document;
  if (doc.uri.scheme !== 'file') {
    return [];
  }
  const nonEmpty = editor.selections
    .filter((sel) => !sel.isEmpty)
    .sort((a, b) => a.start.line - b.start.line || a.start.character - b.start.character);
  if (nonEmpty.length === 0) {
    return [];
  }

  const fullPath = doc.uri.fsPath;
  const relativePath = path.relative(workspaceCwd, fullPath) || path.basename(fullPath);
  const contexts: EditorSelectionContext[] = [];
  let remainingChars = MAX_SELECTION_CHARS;

  for (const sel of nonEmpty) {
    const rawText = doc.getText(sel);
    if (!rawText.trim() || remainingChars <= 0) {
      continue;
    }
    const text =
      rawText.length > remainingChars
        ? `${rawText.slice(0, remainingChars)}\n... [truncated]`
        : rawText;
    remainingChars -= rawText.length;
    contexts.push({
      path: fullPath,
      relativePath,
      startLine: sel.start.line + 1,
      endLine: sel.end.line + 1,
      text,
    });
  }

  return contexts;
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
  selections?: EditorSelectionContext[] | null
): string {
  const sections: string[] = [];
  if (mentions && mentions.length > 0) {
    sections.push(
      `Referenced workspace files:\n${mentions.map((m) => `- ${m}`).join('\n')}`
    );
  }
  if (selections && selections.length > 0) {
    for (const selection of selections) {
      sections.push(
        `Active editor selection (${selection.relativePath}:${selection.startLine}-${selection.endLine}):\n\`\`\`\n${selection.text}\n\`\`\``
      );
    }
  }
  if (sections.length === 0) {
    return text;
  }
  return `${sections.join('\n\n')}\n\n${text}`;
}
