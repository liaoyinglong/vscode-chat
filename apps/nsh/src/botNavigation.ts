import type { BotRun, PersonalApprovalItem, PersonalAgentStatePayload } from '@vscode-chat/shared/daemonProtocol';

export type BotPage = 'chat' | 'runs' | 'routines' | 'history' | 'items' | 'memory' | 'settings';
export type BotFocus = { kind: 'run' | 'approval'; id: string };
export type ActivityRow =
  | { kind: 'run'; run: BotRun; approvals: PersonalApprovalItem[] }
  | { kind: 'approval'; approval: PersonalApprovalItem };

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
