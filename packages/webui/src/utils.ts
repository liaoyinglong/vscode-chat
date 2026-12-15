import { api } from './api';
import type {
  AgentId,
  ArchivedSession,
  DashboardSession,
  TokenUsage,
  UsageRange,
} from './types';

export const RANGE_STORAGE_KEY = 'dune.dashboard.range';

export const RANGE_META: Record<
  UsageRange,
  { label: string; closedSuffix: string; drawerTitle: string }
> = {
  day: { label: 'Today', closedSuffix: 'closed today', drawerTitle: 'Today tokens' },
  week: { label: 'This week', closedSuffix: 'closed this week', drawerTitle: 'This week tokens' },
  month: { label: 'This month', closedSuffix: 'closed this month', drawerTitle: 'This month tokens' },
};

export function loadSavedRange(): UsageRange {
  try {
    const v = window.localStorage.getItem(RANGE_STORAGE_KEY);
    if (v === 'week' || v === 'month' || v === 'day') return v;
  } catch {
    // ignore storage errors
  }
  return 'day';
}

export function saveRange(range: UsageRange): void {
  try {
    window.localStorage.setItem(RANGE_STORAGE_KEY, range);
  } catch {
    // ignore storage errors
  }
}

export function getItemUsage(item: { periodUsage?: TokenUsage; todayUsage?: TokenUsage } | null | undefined): TokenUsage {
  return item?.periodUsage ?? item?.todayUsage ?? { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };
}

export function sessionCompositeKey(s: { workspaceKey: string; agentId: string; sessionId: string }): string {
  return `${s.workspaceKey}:${s.agentId}:${s.sessionId}`;
}

export function basename(p: string | null | undefined): string {
  if (!p) return '';
  const clean = String(p).replace(/\\/g, '/').replace(/\/+$/, '');
  const idx = clean.lastIndexOf('/');
  return idx >= 0 ? clean.slice(idx + 1) : clean;
}

export function fmtCompact(n: number): string {
  const v = Number(n || 0);
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2).replace(/\.?0+$/, '')}M`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(v >= 100_000 ? 0 : 1).replace(/\.0$/, '')}K`;
  return String(Math.round(v));
}

export function fmtExact(n: number): string {
  return Math.round(Number(n || 0)).toLocaleString('en-US');
}

export function fmtUsd(
  amount: number | null | undefined,
  source: 'reported' | 'estimated' | null = null
): string {
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) return '—';
  const est = source === 'estimated';
  if (amount > 0 && amount < 0.01) return est ? '<~$0.01' : '<$0.01';
  const decimals = amount >= 100 ? 0 : 2;
  return `${est ? '~$' : '$'}${amount.toFixed(decimals)}`;
}

export function fmtDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export function fmtSessionDuration(createdAt: number | null | undefined, now = Date.now()): string {
  if (!createdAt || !Number.isFinite(createdAt)) return '—';
  const totalSec = Math.max(0, Math.floor((now - createdAt) / 1000));
  const d = Math.floor(totalSec / 86400);
  const h = Math.floor((totalSec % 86400) / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${s}s`;
}

export function fmtCountdown(ts: number | null | undefined, now = Date.now()): string {
  if (!ts) return '—';
  const diff = ts - now;
  if (diff <= 0) return 'now';
  const totalSec = Math.floor(diff / 1000);
  const d = Math.floor(totalSec / 86400);
  const h = Math.floor((totalSec % 86400) / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export function fmtAgo(ts: number | null | undefined, now = Date.now()): string {
  if (!ts) return '—';
  const sec = Math.max(0, Math.floor((now - ts) / 1000));
  if (sec < 5) return 'just now';
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return `${Math.floor(hr / 24)}d ago`;
}

export function fmtTime(ts: number | null | undefined): string {
  if (!ts) return '—';
  try {
    return new Date(ts).toLocaleTimeString('en-US', {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '—';
  }
}

export function fmtShortDate(dateKey: string): string {
  const dt = new Date(`${dateKey}T00:00:00`);
  if (Number.isNaN(dt.getTime())) return dateKey;
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function todayLocalKey(now = Date.now()): string {
  const d = new Date(now);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export interface SessionStateMeta {
  cls: string;
  text: string;
  rank: number;
  tip: string;
}

export function getSessionState(s: DashboardSession): SessionStateMeta {
  if (s.lastError) return { cls: 'error', text: 'Error', rank: 0, tip: s.lastError };
  if (s.sending) return { cls: 'pinging', text: 'Pinging', rank: 1, tip: '' };
  if (s.globalPaused) return { cls: 'warn', text: 'Paused', rank: 4, tip: '' };
  if (s.capped) return { cls: 'capped', text: 'Capped', rank: 3, tip: '' };
  if (!s.keepaliveEnabled || s.paused) return { cls: '', text: 'Paused', rank: 5, tip: '' };
  if (s.hasActivity) return { cls: 'active', text: 'Active', rank: 2, tip: '' };
  if (s.isOpen) {
    return { cls: 'active', text: 'Active', rank: 2, tip: 'Open · keepalive starts after next prompt' };
  }
  return { cls: '', text: 'Idle', rank: 6, tip: '' };
}

export interface ReplyStateMeta {
  state: DashboardSession['replyState'];
  cls: string;
  text: string;
  detail: string;
}

export function getReplyStateMeta(s: DashboardSession): ReplyStateMeta {
  if (s.replyState === 'running_tool') {
    return { state: 'running_tool', cls: 'responding', text: 'Running tool', detail: s.activeTool ?? '' };
  }
  if (s.replyState === 'responding') {
    return { state: 'responding', cls: 'responding', text: 'Responding', detail: '' };
  }
  if (s.replyState === 'error') {
    return { state: 'error', cls: 'error', text: 'Error', detail: s.lastTurnError ?? '' };
  }
  return { state: 'idle', cls: '', text: 'Idle', detail: '' };
}

export function isNeedsAttention(s: DashboardSession | null | undefined): boolean {
  return Boolean(s && (s.needsAttention || Number(s.unreadCount || 0) > 0 || s.replyState === 'error'));
}

export function buildVscodeOpenUrl(s: { workspaceKey: string; agentId: string; sessionId: string }): string {
  const qs = new URLSearchParams({
    workspace: s.workspaceKey || '',
    agent: s.agentId || '',
    session: s.sessionId || '',
  });
  return `vscode://local.vscode-chat/open?${qs.toString()}`;
}

export function buildFocusFolderUrl(workspaceKey: string, fallbackHref: string): string {
  if (!workspaceKey) return fallbackHref;
  return `vscode://file${workspaceKey.startsWith('/') ? '' : '/'}${encodeURI(workspaceKey)}`;
}

export function focusSessionInVsCode(s: { workspaceKey: string; agentId: AgentId; sessionId: string }): void {
  const fallbackHref = buildVscodeOpenUrl(s);
  const focusFolderUrl = buildFocusFolderUrl(s.workspaceKey, fallbackHref);
  void api.api.dashboard.focus
    .$post({
      json: {
        workspaceKey: s.workspaceKey,
        agentId: s.agentId,
        sessionId: s.sessionId,
      },
    })
    .then((res) => (res.ok ? res.json() : { delivered: 0 }))
    .then((data) => {
      if (data && (data.delivered ?? 0) > 0) {
        window.location.href = focusFolderUrl;
      } else {
        window.location.href = fallbackHref;
      }
    })
    .catch(() => {
      window.location.href = fallbackHref;
    });
}

export function archivedTotal(item: ArchivedSession): number {
  const u = getItemUsage(item);
  return u.inputTokens + u.outputTokens + u.cacheReadTokens;
}
