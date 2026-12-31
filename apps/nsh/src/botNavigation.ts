import type {
  BotRun,
  DaemonKnownWorkspacePayload,
  PersonalApprovalItem,
  PersonalAgentStatePayload,
} from '@vscode-chat/shared/daemonProtocol';
import type { AgentId } from '@vscode-chat/shared/protocol';
import type { DashboardSession } from '@vscode-chat/client-core';

export type BotPage = 'chat' | 'new-chat' | 'project' | 'dashboard' | 'runs' | 'routines' | 'history' | 'items' | 'memory' | 'settings' | 'connection';
export type ProjectSortMode = 'recent' | 'status' | 'name';
export type SettingsSection = 'general' | 'context' | 'memory' | 'routines' | 'identity';
export type BotFocus = { kind: 'run' | 'approval'; id: string };
export type ActivityRow =
  | { kind: 'run'; run: BotRun; approvals: PersonalApprovalItem[] }
  | { kind: 'approval'; approval: PersonalApprovalItem };

export interface ProjectSessionItem {
  sessionId: string;
  cwd: string;
  workspaceKey: string;
  agentId: AgentId;
  title: string;
  isStreaming: boolean;
  updatedAt: number;
  repoName: string;
  branch: string | null;
}

export interface ProjectWorktreeItem {
  cwd: string;
  workspaceKey: string;
  branch: string | null;
  isMainWorktree: boolean;
  sessions: ProjectSessionItem[];
}

export interface ProjectRepoGroup {
  repoKey: string;
  repoName: string;
  worktrees: ProjectWorktreeItem[];
}

export interface ActiveProjectSelection {
  cwd: string;
  workspaceKey: string;
  agentId: AgentId;
  sessionId: string | null;
  repoName: string;
  branch: string | null;
  title: string;
}

export function groupWorkspacesByRepo(
  workspaces: readonly DaemonKnownWorkspacePayload[],
  dashboardSessions: readonly DashboardSession[],
  options?: {
    sortMode?: ProjectSortMode;
    archivedRepoKeys?: ReadonlySet<string>;
  }
): {
  repos: ProjectRepoGroup[];
  archivedRepos: ProjectRepoGroup[];
  activeSessions: ProjectSessionItem[];
} {
  const byWorkspaceKey = new Map<string, DaemonKnownWorkspacePayload>();
  for (const ws of workspaces) {
    byWorkspaceKey.set(ws.workspaceKey, ws);
  }

  const sessionsByWs = new Map<string, ProjectSessionItem[]>();
  const activeSessions: ProjectSessionItem[] = [];

  for (const s of dashboardSessions) {
    const ws = byWorkspaceKey.get(s.workspaceKey);
    const repoName = ws?.repoName ?? ws?.name ?? s.workspaceKey.split(/[/\\]/).pop() ?? s.workspaceKey;
    const branch = ws?.branch ?? null;
    const isStreaming =
      s.replyState === 'responding' || s.replyState === 'running_tool' || s.sending;
    const item: ProjectSessionItem = {
      sessionId: s.sessionId,
      cwd: ws?.cwd ?? s.workspaceKey,
      workspaceKey: s.workspaceKey,
      agentId: s.agentId,
      title: s.title || 'Untitled session',
      isStreaming,
      updatedAt: s.idleSince ?? s.createdAt ?? 0,
      repoName,
      branch,
    };
    const list = sessionsByWs.get(s.workspaceKey) ?? [];
    list.push(item);
    sessionsByWs.set(s.workspaceKey, list);
    if (isStreaming || s.needsAttention) {
      activeSessions.push(item);
    }
  }

  activeSessions.sort((a, b) => b.updatedAt - a.updatedAt);

  const repoMap = new Map<string, ProjectRepoGroup>();
  for (const ws of workspaces) {
    const repoKey = ws.repoKey ?? ws.workspaceKey;
    const repoName = ws.repoName ?? ws.name;
    let group = repoMap.get(repoKey);
    if (!group) {
      group = { repoKey, repoName, worktrees: [] };
      repoMap.set(repoKey, group);
    }
    const sessions = [...(sessionsByWs.get(ws.workspaceKey) ?? [])].sort((a, b) => {
      if (a.isStreaming !== b.isStreaming) return a.isStreaming ? -1 : 1;
      return b.updatedAt - a.updatedAt;
    });
    group.worktrees.push({
      cwd: ws.cwd,
      workspaceKey: ws.workspaceKey,
      branch: ws.branch ?? null,
      isMainWorktree: ws.isMainWorktree ?? true,
      sessions,
    });
  }

  const repos = [...repoMap.values()].map((group) => ({
    ...group,
    worktrees: [...group.worktrees].sort((a, b) => {
      if (a.isMainWorktree !== b.isMainWorktree) return a.isMainWorktree ? -1 : 1;
      const aActive = a.sessions.some((s) => s.isStreaming) ? 1 : 0;
      const bActive = b.sessions.some((s) => s.isStreaming) ? 1 : 0;
      if (aActive !== bActive) return bActive - aActive;
      if (a.sessions.length !== b.sessions.length) return b.sessions.length - a.sessions.length;
      return (a.branch ?? a.cwd).localeCompare(b.branch ?? b.cwd);
    }),
  }));

  const sortMode = options?.sortMode ?? 'recent';
  const compareRepos = (a: ProjectRepoGroup, b: ProjectRepoGroup) => {
    if (sortMode === 'name') {
      return a.repoName.localeCompare(b.repoName);
    }
    if (sortMode === 'status') {
      const aActive = a.worktrees.some((w) => w.sessions.some((s) => s.isStreaming)) ? 1 : 0;
      const bActive = b.worktrees.some((w) => w.sessions.some((s) => s.isStreaming)) ? 1 : 0;
      if (aActive !== bActive) return bActive - aActive;
    }
    const aLatest = Math.max(0, ...a.worktrees.flatMap((w) => w.sessions.map((s) => s.updatedAt)));
    const bLatest = Math.max(0, ...b.worktrees.flatMap((w) => w.sessions.map((s) => s.updatedAt)));
    if (aLatest !== bLatest) return bLatest - aLatest;
    return a.repoName.localeCompare(b.repoName);
  };

  repos.sort(compareRepos);

  const archivedSet = options?.archivedRepoKeys;
  if (!archivedSet || archivedSet.size === 0) {
    return { repos, archivedRepos: [], activeSessions };
  }

  return {
    repos: repos.filter((r) => !archivedSet.has(r.repoKey)),
    archivedRepos: repos.filter((r) => archivedSet.has(r.repoKey)),
    activeSessions,
  };
}

export const activityGroups = [
  { id: 'needs', title: 'Needs you', color: '#d29922' },
  { id: 'running', title: 'In progress', color: '#35b782' },
  { id: 'queued', title: 'Queued', color: '#a0a6b1' },
  { id: 'attention', title: 'Interrupted / failed', color: '#e06c75' },
  { id: 'recent', title: 'Recent', color: '#8b949e' },
] as const;
export type ActivityGroup = (typeof activityGroups)[number]['id'];

export function activityRows(state: PersonalAgentStatePayload | null): Record<ActivityGroup, ActivityRow[]> {
  const groups: Record<ActivityGroup, ActivityRow[]> = { needs: [], running: [], queued: [], attention: [], recent: [] };
  const pending = (state?.approvals ?? []).filter((approval) => approval.status === 'pending');
  const linked = new Set<string>();
  const runs = [...(state?.bot?.runs ?? [])].sort((a, b) =>
    (b.finishedAt ?? b.startedAt ?? b.createdAt) - (a.finishedAt ?? a.startedAt ?? a.createdAt)
  );
  for (const run of runs) {
    const approvals = pending.filter((approval) => run.approvalIds.includes(approval.id) && !linked.has(approval.id));
    approvals.forEach((approval) => linked.add(approval.id));
    const group: ActivityGroup =
      approvals.length || run.status === 'waiting_approval' ? 'needs'
        : run.status === 'running' ? 'running'
        : run.status === 'queued' ? 'queued'
        : run.status === 'interrupted' || run.status === 'failed' ? 'attention'
        : 'recent';
    groups[group].push({ kind: 'run', run, approvals });
  }
  for (const approval of pending) {
    if (!linked.has(approval.id)) groups.needs.push({ kind: 'approval', approval });
  }
  return groups;
}

export const rowFocus = (row: ActivityRow): BotFocus =>
  row.kind === 'run' ? { kind: 'run', id: row.run.id } : { kind: 'approval', id: row.approval.id };
export const rowTitle = (row: ActivityRow) => row.kind === 'run' ? row.run.title : row.approval.title;
export const sameFocus = (a: BotFocus | null, b: BotFocus | null) => a?.kind === b?.kind && a?.id === b?.id;
