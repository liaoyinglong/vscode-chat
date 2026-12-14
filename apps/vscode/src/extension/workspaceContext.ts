import * as path from 'node:path';
import * as vscode from 'vscode';
import type { ReviewCommentItem, WorkspaceFileItem } from '@vscode-chat/shared/protocol';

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

export function formatReviewCommentsSection(comments: ReviewCommentItem[]): string {
  const blocks = comments.map((item, idx) => {
    const lineRange =
      item.startLine === item.endLine ? `${item.startLine}` : `${item.startLine}-${item.endLine}`;
    const sideTag = item.diffSide ? ` (${item.diffSide})` : '';
    const header = `${idx + 1}. ${item.relativePath}:${lineRange}${sideTag}`;
    const snippet = item.codeSnippet.trim()
      ? `\n\`\`\`\n${item.codeSnippet}\n\`\`\``
      : '';
    return `${header}${snippet}\nComment: ${item.body}`;
  });
  return `Code review comments:\n\n${blocks.join('\n\n')}`;
}

export function buildPromptWithContext(
  text: string,
  mentions?: string[],
  reviewComments?: ReviewCommentItem[] | null
): string {
  const sections: string[] = [];
  if (mentions && mentions.length > 0) {
    sections.push(
      `Referenced workspace files:\n${mentions.map((m) => `- ${m}`).join('\n')}`
    );
  }
  if (reviewComments && reviewComments.length > 0) {
    sections.push(formatReviewCommentsSection(reviewComments));
  }
  if (sections.length === 0) {
    return text;
  }
  const trimmed = text.trim();
  if (!trimmed) {
    return sections.join('\n\n');
  }
  return `${sections.join('\n\n')}\n\n${trimmed}`;
}
