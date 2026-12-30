import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export interface ParsedWorktreeEntry {
  cwd: string;
  branch: string | null;
  isMainWorktree: boolean;
}

export interface WorktreeMetadata {
  cwd: string;
  workspaceKey: string;
  repoKey: string;
  repoName: string;
  branch: string | null;
  isMainWorktree: boolean;
}

/**
 * Parses `git worktree list --porcelain` output into concrete non-bare worktrees.
 * Git always lists the main working tree first.
 */
export function parseGitWorktreePorcelain(stdout: string): ParsedWorktreeEntry[] {
  const blocks = stdout
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);

  const entries: ParsedWorktreeEntry[] = [];
  for (const block of blocks) {
    let cwd = '';
    let head = '';
    let branch: string | null = null;
    let isBare = false;
    let isPrunable = false;

    for (const rawLine of block.split('\n')) {
      const line = rawLine.trim();
      if (line.startsWith('worktree ')) {
        cwd = line.slice('worktree '.length).trim();
      } else if (line.startsWith('HEAD ')) {
        head = line.slice('HEAD '.length).trim();
      } else if (line.startsWith('branch ')) {
        const ref = line.slice('branch '.length).trim();
        branch = ref.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : ref;
      } else if (line === 'bare') {
        isBare = true;
      } else if (line.startsWith('prunable')) {
        isPrunable = true;
      }
    }

    if (!cwd || isBare || isPrunable) {
      continue;
    }

    entries.push({
      cwd,
      branch: branch ?? (head ? head.slice(0, 7) : null),
      isMainWorktree: entries.length === 0,
    });
  }

  return entries;
}

export type RunGitWorktreeList = (cwd: string) => string | null;

function defaultRunGitWorktreeList(cwd: string): string | null {
  try {
    if (!fs.existsSync(cwd)) {
      return null;
    }
    return execFileSync('git', ['-C', cwd, 'worktree', 'list', '--porcelain'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 1500,
    });
  } catch {
    return null;
  }
}

/**
 * Discovers Git worktree metadata and sibling worktrees for a list of workspace directories.
 * Non-git or inaccessible paths are safely skipped without throwing.
 */
export function discoverWorktreesForPaths(
  cwds: readonly string[],
  normalize: (p: string) => string,
  runGit: RunGitWorktreeList = defaultRunGitWorktreeList
): {
  byWorkspaceKey: Map<string, WorktreeMetadata>;
  discoveredSiblings: WorktreeMetadata[];
} {
  const byWorkspaceKey = new Map<string, WorktreeMetadata>();
  const discoveredSiblings: WorktreeMetadata[] = [];
  const inputKeys = new Set(cwds.map((c) => normalize(c)));
  const seenSiblingKeys = new Set<string>();

  for (const cwd of cwds) {
    const key = normalize(cwd);
    if (byWorkspaceKey.has(key)) {
      continue;
    }
    const raw = runGit(cwd);
    if (!raw) {
      continue;
    }
    const parsed = parseGitWorktreePorcelain(raw);
    if (parsed.length === 0) {
      continue;
    }
    const main = parsed[0]!;
    const repoKey = normalize(main.cwd);
    const repoName = path.basename(main.cwd) || main.cwd;

    for (const entry of parsed) {
      const entryKey = normalize(entry.cwd);
      const meta: WorktreeMetadata = {
        cwd: entry.cwd,
        workspaceKey: entryKey,
        repoKey,
        repoName,
        branch: entry.branch,
        isMainWorktree: entry.isMainWorktree,
      };
      byWorkspaceKey.set(entryKey, meta);
      if (!inputKeys.has(entryKey) && !seenSiblingKeys.has(entryKey)) {
        seenSiblingKeys.add(entryKey);
        discoveredSiblings.push(meta);
      }
    }
  }

  return { byWorkspaceKey, discoveredSiblings };
}
