import * as path from 'node:path';
import * as vscode from 'vscode';
import { normalizeFileUriPath } from '@vscode-chat/shared/fileLink';
import {
  formatReferencedSkillsBlock,
  type PersistedTurnSkillRef,
  type ReviewCommentItem,
  type SlashCommandItem,
  type WorkspaceFileItem,
} from '@vscode-chat/shared/protocol';

function collectOpenEditorFilePaths(): string[] {
  const seen = new Set<string>();
  const paths: string[] = [];
  const addUri = (uri: vscode.Uri | undefined) => {
    if (!uri || (uri.scheme !== 'file' && uri.scheme !== 'git')) {
      return;
    }
    const fsPath = uri.fsPath;
    if (fsPath && !seen.has(fsPath)) {
      seen.add(fsPath);
      paths.push(fsPath);
    }
  };

  addUri(vscode.window?.activeTextEditor?.document?.uri);

  for (const group of vscode.window?.tabGroups?.all ?? []) {
    for (const tab of group.tabs) {
      const input = tab.input as
        | { uri?: vscode.Uri; modified?: vscode.Uri; original?: vscode.Uri }
        | undefined;
      addUri(input?.uri ?? input?.modified ?? input?.original);
    }
  }

  return paths;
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
  const openPaths = collectOpenEditorFilePaths();
  const openRank = new Map<string, number>();
  openPaths.forEach((p, idx) => openRank.set(p, idx));

  const seenFullPaths = new Set<string>();
  const items: WorkspaceFileItem[] = [];
  const pushPath = (fullPath: string) => {
    if (!fullPath || seenFullPaths.has(fullPath)) {
      return;
    }
    seenFullPaths.add(fullPath);
    const relativePath = (path.relative(workspaceCwd, fullPath) || path.basename(fullPath)).replace(
      /\\/g,
      '/'
    );
    if (!needle || relativePath.toLowerCase().includes(needle)) {
      items.push({ relativePath, fullPath });
    }
  };

  for (const openPath of openPaths) {
    const rel = path.relative(workspaceCwd, openPath);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
      pushPath(openPath);
    }
  }
  for (const uri of uris) {
    pushPath(uri.fsPath);
  }

  items.sort((a, b) => {
    const rankA = openRank.get(a.fullPath);
    const rankB = openRank.get(b.fullPath);
    if (rankA !== undefined && rankB !== undefined) {
      return rankA - rankB;
    }
    if (rankA !== undefined) {
      return -1;
    }
    if (rankB !== undefined) {
      return 1;
    }
    return a.relativePath.localeCompare(b.relativePath);
  });
  return items.slice(0, 15);
}

/**
 * Converts dropped `file://` URIs or raw paths into workspace-relative paths
 * when inside `workspaceCwd`, or preserves the absolute path otherwise.
 */
export function resolveDroppedFilePaths(
  uris: string[],
  workspaceCwd: string
): string[] {
  const seen = new Set<string>();
  const resolved: string[] = [];

  for (const raw of uris) {
    const trimmed = raw.trim();
    if (!trimmed || /^https?:\/\//i.test(trimmed) || /^mailto:/i.test(trimmed)) {
      continue;
    }

    let fsPath: string;
    if (/^(file|git):/i.test(trimmed)) {
      try {
        const parsed = vscode.Uri.parse(trimmed);
        if (parsed.scheme === 'git' && parsed.query) {
          try {
            const meta = JSON.parse(parsed.query) as { path?: unknown };
            fsPath =
              typeof meta.path === 'string' && meta.path.trim()
                ? meta.path.trim()
                : parsed.fsPath;
          } catch {
            fsPath = parsed.fsPath;
          }
        } else {
          fsPath = parsed.fsPath;
        }
      } catch {
        fsPath = normalizeFileUriPath(trimmed);
      }
    } else {
      fsPath = trimmed;
    }

    if (!fsPath) {
      continue;
    }

    const relative = path.relative(workspaceCwd, fsPath).replace(/\\/g, '/');
    const displayPath =
      relative && !relative.startsWith('..') && !path.isAbsolute(relative)
        ? relative
        : fsPath;

    if (!seen.has(displayPath)) {
      seen.add(displayPath);
      resolved.push(displayPath);
    }
  }

  return resolved;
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

export function resolveReferencedSkills(
  text: string,
  slashItems: SlashCommandItem[]
): SlashCommandItem[] {
  if (!text || slashItems.length === 0) {
    return [];
  }
  const byName = new Map<string, SlashCommandItem>();
  for (const item of slashItems) {
    if (item.kind !== 'skill' || !item.filePath) {
      continue;
    }
    const key = item.name.replace(/^\/+/, '').replace(/^skill:/i, '').toLowerCase();
    if (key && !byName.has(key)) {
      byName.set(key, item);
    }
  }
  if (byName.size === 0) {
    return [];
  }

  const matched: SlashCommandItem[] = [];
  const seen = new Set<string>();
  const tokenPattern = /(?<![A-Za-z0-9_./:-])\/(?:skill:)?([A-Za-z0-9][A-Za-z0-9._-]*)/gi;
  let match: RegExpExecArray | null;
  while ((match = tokenPattern.exec(text)) !== null) {
    const key = match[1].replace(/\.+$/, '').toLowerCase();
    const skill = byName.get(key);
    if (skill && !seen.has(key)) {
      seen.add(key);
      matched.push(skill);
    }
  }
  return matched;
}

export function formatReferencedSkillsSection(skills: SlashCommandItem[]): string {
  const refs: PersistedTurnSkillRef[] = skills
    .filter((s): s is SlashCommandItem & { filePath: string } => Boolean(s.filePath))
    .map((s) => ({ name: s.name, filePath: s.filePath }));
  return formatReferencedSkillsBlock(refs);
}

export function buildPromptWithContext(
  text: string,
  mentions?: string[],
  reviewComments?: ReviewCommentItem[] | null,
  referencedSkills?: SlashCommandItem[] | null
): string {
  const prefixSections: string[] = [];
  if (mentions && mentions.length > 0) {
    prefixSections.push(
      `Referenced workspace files:\n${mentions.map((m) => `- ${m}`).join('\n')}`
    );
  }
  if (reviewComments && reviewComments.length > 0) {
    prefixSections.push(formatReviewCommentsSection(reviewComments));
  }
  const suffixSections: string[] = [];
  const validSkills = referencedSkills?.filter((s) => Boolean(s.filePath)) ?? [];
  if (validSkills.length > 0) {
    suffixSections.push(formatReferencedSkillsSection(validSkills));
  }
  if (prefixSections.length === 0 && suffixSections.length === 0) {
    return text;
  }
  const parts: string[] = [...prefixSections];
  const trimmed = text.trim();
  if (trimmed) {
    parts.push(trimmed);
  }
  parts.push(...suffixSections);
  return parts.join('\n\n');
}
