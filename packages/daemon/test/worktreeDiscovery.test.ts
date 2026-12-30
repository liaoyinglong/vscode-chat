import { describe, expect, it } from 'vitest';
import {
  discoverWorktreesForPaths,
  parseGitWorktreePorcelain,
} from '../src/worktreeDiscovery.js';

describe('worktreeDiscovery', () => {
  it('parses main worktree, linked worktrees, and detached HEAD while skipping bare/prunable entries', () => {
    const stdout = [
      'worktree /repos/vscode-chat',
      'HEAD 1111111222222333333',
      'branch refs/heads/main',
      '',
      'worktree /repos/vscode-chat-wt-ui',
      'HEAD aaaaaaa333333444444',
      'branch refs/heads/feat/nsh-multi-chat',
      '',
      'worktree /repos/vscode-chat-detached',
      'HEAD 9876543abcdef012345',
      'detached',
      '',
      'worktree /repos/vscode-chat-gone',
      'HEAD 5555555666666777777',
      'branch refs/heads/old',
      'prunable gitdir file points to non-existent location',
    ].join('\n');

    expect(parseGitWorktreePorcelain(stdout)).toEqual([
      { cwd: '/repos/vscode-chat', branch: 'main', isMainWorktree: true },
      { cwd: '/repos/vscode-chat-wt-ui', branch: 'feat/nsh-multi-chat', isMainWorktree: false },
      { cwd: '/repos/vscode-chat-detached', branch: '9876543', isMainWorktree: false },
    ]);
  });

  it('auto-discovers sibling worktrees from main repo without querying git twice for the same repo', () => {
    const calls: string[] = [];
    const porcelain = [
      'worktree /repos/vscode-chat',
      'HEAD 1111111',
      'branch refs/heads/main',
      '',
      'worktree /repos/vscode-chat-ui',
      'HEAD 2222222',
      'branch refs/heads/feat/ui',
      '',
      'worktree /repos/vscode-chat-relay',
      'HEAD 3333333',
      'branch refs/heads/exp/relay',
    ].join('\n');

    const { byWorkspaceKey, discoveredSiblings } = discoverWorktreesForPaths(
      ['/repos/vscode-chat', '/repos/vscode-chat-ui', '/repos/plain-folder'],
      (p) => p,
      (cwd) => {
        calls.push(cwd);
        if (cwd.startsWith('/repos/vscode-chat')) return porcelain;
        return null;
      }
    );

    expect(calls).toEqual(['/repos/vscode-chat', '/repos/plain-folder']);
    expect(byWorkspaceKey.get('/repos/vscode-chat')).toMatchObject({
      repoKey: '/repos/vscode-chat',
      repoName: 'vscode-chat',
      branch: 'main',
      isMainWorktree: true,
    });
    expect(byWorkspaceKey.get('/repos/vscode-chat-ui')).toMatchObject({
      repoKey: '/repos/vscode-chat',
      repoName: 'vscode-chat',
      branch: 'feat/ui',
      isMainWorktree: false,
    });
    expect(discoveredSiblings).toEqual([
      {
        cwd: '/repos/vscode-chat-relay',
        workspaceKey: '/repos/vscode-chat-relay',
        repoKey: '/repos/vscode-chat',
        repoName: 'vscode-chat',
        branch: 'exp/relay',
        isMainWorktree: false,
      },
    ]);
  });
});
