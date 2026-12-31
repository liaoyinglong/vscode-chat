import { Scroll, signal, Text, View } from 'nsh';
import { Button, Progress, TitleBar } from 'nsh/base';
import { BotIcon } from './BotIcon';
import {
  formatCompactTokens,
  formatUptime,
  formatUsd,
  summarizeDashboard,
  totalTokens,
  type DaemonHealth,
  type DailyUsagePoint,
  type DashboardPayload,
  type DashboardSession,
  type QuotaWindow,
  type UsageRange,
} from '@vscode-chat/client-core';
import type { AgentId } from '@vscode-chat/shared/protocol';

export interface DashboardNativeViewProps {
  health: () => DaemonHealth | null;
  dashboard: () => DashboardPayload | null;
  usageRange: () => UsageRange;
  onUsageRangeChange: (range: UsageRange) => void;
  busy: () => boolean;
  onRefreshQuotas: () => Promise<void>;
  onToggleKeepalivePause?: (paused: boolean) => Promise<void>;
  onOpenSession?: (session: DashboardSession) => Promise<void> | void;
  onFocusSession: (workspaceKey: string, agentId: AgentId, sessionId: string) => Promise<void>;
  sidebarCollapsed?: () => boolean;
  onExpandSidebar?: () => void;
}

type SessionFilter = 'all' | 'active' | 'attention' | 'keepalive';

const AGENT_GLYPHS: Record<AgentId, string> = {
  agy: 'A',
  pi: 'π',
  omp: 'Ω',
};

const RANGE_TITLES: Record<UsageRange, string> = {
  day: 'TODAY USAGE',
  week: 'WEEK USAGE',
  month: 'MONTH USAGE',
};

function basenameOfPath(pathValue: string): string {
  const parts = pathValue.split(/[/\\]/).filter(Boolean);
  return parts[parts.length - 1] ?? pathValue;
}

function formatResetCountdown(win: QuotaWindow): string | null {
  const raw = win.resetsAt ?? win.resetAt ?? win.resetTime;
  if (raw == null || raw === '') return null;
  const ts = typeof raw === 'number' ? raw : Date.parse(String(raw));
  if (!Number.isFinite(ts)) return typeof raw === 'string' ? raw : null;
  const diffMs = ts - Date.now();
  if (diffMs <= 0) return 'ready';
  const totalMins = Math.round(diffMs / 60_000);
  if (totalMins < 60) return `resets in ${totalMins}m`;
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hours < 24) return mins > 0 ? `resets in ${hours}h ${mins}m` : `resets in ${hours}h`;
  const days = Math.floor(hours / 24);
  return `resets in ${days}d`;
}

function shortDayLabel(dateStr: string, isLast: boolean): string {
  if (isLast) return 'Today';
  const parsed = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return dateStr.slice(-5);
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][parsed.getDay()] ?? dateStr.slice(-2);
}

function isSessionRunning(s: DashboardSession): boolean {
  return s.replyState === 'responding' || s.replyState === 'running_tool' || s.sending;
}

export function DashboardNativeView(props: DashboardNativeViewProps) {
  const filter = signal<SessionFilter>('all');
  const summary = () => summarizeDashboard(props.dashboard());

  const activeUsage = () => {
    const d = props.dashboard();
    if (!d) return { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: null as number | null };
    return props.usageRange() === 'day' ? d.todayUsage : d.periodUsage;
  };

  const activeTotal = () => totalTokens(activeUsage());

  const breakdown = () => {
    const u = activeUsage();
    const total = Math.max(1, totalTokens(u));
    return {
      cachePct: Math.round((u.cacheReadTokens / total) * 100),
      inputPct: Math.round((u.inputTokens / total) * 100),
      outputPct: Math.round((u.outputTokens / total) * 100),
    };
  };

  const deltaLabel = () => {
    const d = props.dashboard();
    if (!d || !d.previousPeriodTotal || d.previousPeriodTotal <= 0) return null;
    const curr = activeTotal();
    const pct = Math.round(((curr - d.previousPeriodTotal) / d.previousPeriodTotal) * 100);
    const sign = pct > 0 ? '+' : '';
    const ref = d.previousPeriodLabel || 'prev';
    return `${sign}${pct}% vs ${ref}`;
  };

  const totalCacheSavedUsd = () => {
    const sessions = props.dashboard()?.sessions ?? [];
    let sum = 0;
    for (const s of sessions) {
      if (typeof s.estimatedCacheSavedUsd === 'number' && Number.isFinite(s.estimatedCacheSavedUsd)) {
        sum += s.estimatedCacheSavedUsd;
      }
    }
    return sum > 0.01 ? sum : null;
  };

  const trendSeries = (): DailyUsagePoint[] => {
    const d = props.dashboard();
    if (!d) return [];
    const src = d.periodSeries?.length ? d.periodSeries : d.usageHistory ?? [];
    return src.slice(-7);
  };

  const maxTrendTokens = () => {
    let max = 0;
    for (const p of trendSeries()) {
      const t = totalTokens(p);
      if (t > max) max = t;
    }
    return Math.max(1, max);
  };

  const filterCounts = () => {
    const list = summary().sortedSessions;
    return {
      all: list.length,
      active: list.filter(isSessionRunning).length,
      attention: list.filter((s) => s.needsAttention).length,
      keepalive: list.filter((s) => s.keepaliveEnabled).length,
    };
  };

  const visibleSessions = () => {
    const list = summary().sortedSessions;
    const mode = filter();
    if (mode === 'active') return list.filter(isSessionRunning);
    if (mode === 'attention') return list.filter((s) => s.needsAttention);
    if (mode === 'keepalive') return list.filter((s) => s.keepaliveEnabled);
    return list;
  };

  const globalPaused = () => Boolean(props.dashboard()?.daemon?.globalKeepalivePaused);

  return (
    <View testID="dashboard-view" class="flex-1 min-h-0 bg-background">
      {/* Topbar inside floating card */}
      <TitleBar
        class={`h-[48px] flex-row items-center justify-between border-b border-border pr-5 shrink-0 ${
          props.sidebarCollapsed?.() ? 'pl-[78px]' : 'pl-5'
        }`}
      >
        <View class="flex-row items-center gap-2.5">
          {props.sidebarCollapsed?.() && props.onExpandSidebar ? (
            <Button
              testID="sidebar-toggle"
              accessibilityLabel="Expand sidebar (Cmd/Ctrl+\\)"
              class="rounded-md p-1.5 text-muted-foreground hover:bg-muted shrink-0"
              onPress={props.onExpandSidebar}
            >
              <BotIcon name="sidebar" size={15} />
            </Button>
          ) : null}
          <Text class="text-sm font-semibold text-foreground">Dashboard</Text>
          <View class="flex-row items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-0.5">
            <View
              class={`h-1.5 w-1.5 rounded-full ${props.health()?.ok ? 'bg-link' : 'bg-muted-foreground/50'}`}
            />
            <Text class="text-[11px] text-muted-foreground">
              {props.health()
                ? `${formatUptime(props.health()!.uptimeMs)} up · ${props.health()!.activeClients} clients · ${props.health()!.workspaces.length} repos`
                : 'Not synced'}
            </Text>
          </View>
        </View>
        <View class="flex-row items-center gap-2">
          <View class="flex-row rounded-lg bg-muted p-0.5 gap-0.5">
            {(['day', 'week', 'month'] as const).map((r) => (
              <Button
                testID={`dashboard-range-${r}`}
                class={`rounded-md px-2.5 py-1 text-[11px] font-medium ${
                  props.usageRange() === r
                    ? 'bg-background text-foreground'
                    : 'bg-transparent text-muted-foreground'
                }`}
                onPress={() => props.onUsageRangeChange(r)}
              >
                {r === 'day' ? 'Day' : r === 'week' ? 'Week' : 'Month'}
              </Button>
            ))}
          </View>
          <Button
            testID="dashboard-refresh"
            class="rounded-lg border border-border bg-card px-2.5 py-1 text-xs font-medium text-foreground hover:bg-accent active:bg-accent"
            disabled={props.busy()}
            onPress={() => void props.onRefreshQuotas()}
          >
            {props.busy() ? 'Refreshing…' : 'Refresh'}
          </Button>
        </View>
      </TitleBar>

      <Scroll class="flex-1 min-h-0" contentClass="p-5 gap-4 pb-8">
        {/* Row 1: Usage Hero (left) + Model Quotas (right) */}
        <View class="flex-row items-stretch gap-3.5">
          {/* Usage Hero Card */}
          <View testID="dashboard-usage-hero" class="flex-[1.55] rounded-xl border border-border bg-card p-4 gap-3">
            <View class="flex-row items-center justify-between">
              <Text class="text-[11px] font-semibold text-muted-foreground">
                {RANGE_TITLES[props.usageRange()]}
              </Text>
              {deltaLabel() ? (
                <View class="rounded-full bg-accent px-2 py-0.5">
                  <Text class="text-[11px] font-medium text-link">{deltaLabel()}</Text>
                </View>
              ) : null}
            </View>

            <View class="flex-row items-baseline justify-between gap-2">
              <View class="flex-row items-baseline gap-2">
                <Text class="text-[28px] font-bold text-foreground">
                  {formatCompactTokens(activeTotal())}
                </Text>
                <Text class="text-xs text-muted-foreground">
                  {`tokens · ${formatUsd(activeUsage().costUsd)}`}
                </Text>
              </View>
              {totalCacheSavedUsd() !== null ? (
                <Text class="text-[11px] font-medium text-link">
                  {`Cache saved ~${formatUsd(totalCacheSavedUsd())}`}
                </Text>
              ) : null}
            </View>

            {/* Stacked breakdown bar */}
            <View class="h-2 flex-row rounded-full bg-muted overflow-hidden gap-0.5">
              {breakdown().cachePct > 0 ? (
                <View class="h-full bg-link" style={{ flexGrow: breakdown().cachePct }} />
              ) : null}
              {breakdown().inputPct > 0 ? (
                <View class="h-full bg-foreground/45" style={{ flexGrow: breakdown().inputPct }} />
              ) : null}
              {breakdown().outputPct > 0 ? (
                <View class="h-full bg-muted-foreground/35" style={{ flexGrow: breakdown().outputPct }} />
              ) : null}
            </View>

            <View class="flex-row flex-wrap items-center gap-3.5">
              <View class="flex-row items-center gap-1.5">
                <View class="h-2 w-2 rounded-sm bg-link" />
                <Text class="text-[11px] text-muted-foreground">
                  {`Cache ${formatCompactTokens(activeUsage().cacheReadTokens)} (${breakdown().cachePct}%)`}
                </Text>
              </View>
              <View class="flex-row items-center gap-1.5">
                <View class="h-2 w-2 rounded-sm bg-foreground/45" />
                <Text class="text-[11px] text-muted-foreground">
                  {`Input ${formatCompactTokens(activeUsage().inputTokens)} (${breakdown().inputPct}%)`}
                </Text>
              </View>
              <View class="flex-row items-center gap-1.5">
                <View class="h-2 w-2 rounded-sm bg-muted-foreground/35" />
                <Text class="text-[11px] text-muted-foreground">
                  {`Output ${formatCompactTokens(activeUsage().outputTokens)} (${breakdown().outputPct}%)`}
                </Text>
              </View>
            </View>

            {/* 7-day Mini Trend Bars */}
            {trendSeries().length > 0 ? (
              <View class="border-t border-border pt-3">
                <View class="h-[54px] flex-row items-end gap-2">
                  {trendSeries().map((pt, idx) => {
                    const isLast = idx === trendSeries().length - 1;
                    const ratio = totalTokens(pt) / maxTrendTokens();
                    const barHeight = Math.max(4, Math.round(ratio * 38));
                    return (
                      <View class="flex-1 items-center justify-end gap-1">
                        <View
                          class={`w-full rounded-t-sm ${isLast ? 'bg-link' : 'bg-accent'}`}
                          style={{ height: barHeight }}
                        />
                        <Text
                          class={`text-[10px] ${isLast ? 'font-semibold text-foreground' : 'text-muted-foreground'}`}
                        >
                          {shortDayLabel(pt.date, isLast)}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              </View>
            ) : null}
          </View>

          {/* Model Quotas Card */}
          <View testID="dashboard-quotas" class="flex-1 rounded-xl border border-border bg-card p-4 gap-3">
            <Text class="text-[11px] font-semibold text-muted-foreground">MODEL QUOTAS</Text>
            {props.dashboard()?.quotas && Object.keys(props.dashboard()!.quotas).length > 0 ? (
              <View class="gap-3">
                {Object.entries(props.dashboard()!.quotas).map(([provider, state], idx) => (
                  <View class={`gap-2 ${idx > 0 ? 'border-t border-border pt-2.5' : ''}`}>
                    <Text class="text-xs font-semibold text-foreground">
                      {state?.groupName ?? provider}
                    </Text>
                    {state?.error ? (
                      <Text class="text-xs text-destructive">{state.error}</Text>
                    ) : null}
                    {state?.windows?.map((win) => {
                      const pct = Math.round(Math.min(100, Math.max(0, win.usedPercent)));
                      const reset = formatResetCountdown(win);
                      const tone =
                        pct >= 90 ? 'text-destructive' : pct >= 70 ? 'text-amber-600' : 'text-foreground';
                      return (
                        <View class="gap-1">
                          <View class="flex-row items-center justify-between gap-2">
                            <View class="flex-row items-center gap-1.5">
                              <Text class="text-[11px] text-muted-foreground">
                                {win.label ?? win.id ?? 'Window'}
                              </Text>
                              {reset ? (
                                <Text class="text-[10px] text-muted-foreground/80">{reset}</Text>
                              ) : null}
                            </View>
                            <Text class={`font-mono text-[11px] font-semibold ${tone}`}>
                              {`${pct}%`}
                            </Text>
                          </View>
                          <Progress value={pct} />
                        </View>
                      );
                    })}
                  </View>
                ))}
              </View>
            ) : (
              <Text class="text-xs text-muted-foreground">No quota data available yet.</Text>
            )}
          </View>
        </View>

        {/* Row 2: Actionable Sessions Panel */}
        <View testID="dashboard-sessions" class="rounded-xl border border-border bg-card p-4 gap-3">
          <View class="flex-row items-center justify-between gap-2">
            <View class="flex-row items-center gap-1.5 flex-wrap">
              <Text class="text-[11px] font-semibold text-muted-foreground mr-1.5">SESSIONS</Text>
              {(
                [
                  { id: 'all', label: `All ${filterCounts().all}` },
                  { id: 'active', label: `Active ${filterCounts().active}` },
                  { id: 'attention', label: `Attention ${filterCounts().attention}` },
                  { id: 'keepalive', label: `Keepalive ${filterCounts().keepalive}` },
                ] as const
              ).map((tab) => (
                <Button
                  testID={`dashboard-filter-${tab.id}`}
                  class={`rounded-full border px-2.5 py-0.5 text-[11px] ${
                    filter() === tab.id
                      ? 'border-border bg-background font-semibold text-foreground'
                      : 'border-transparent bg-transparent text-muted-foreground hover:bg-accent'
                  }`}
                  onPress={() => filter.set(tab.id)}
                >
                  {tab.label}
                </Button>
              ))}
            </View>
            {props.onToggleKeepalivePause ? (
              <Button
                testID="dashboard-toggle-keepalive"
                class="rounded-lg border border-border bg-background px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-accent active:bg-accent"
                onPress={() => void props.onToggleKeepalivePause!(!globalPaused())}
              >
                {globalPaused() ? 'Resume keepalive' : 'Pause keepalive'}
              </Button>
            ) : null}
          </View>

          {visibleSessions().length ? (
            <View class="gap-2">
              {visibleSessions().map((session) => {
                const running = isSessionRunning(session);
                const ctxPct =
                  session.contextUsage && Number.isFinite(session.contextUsage.usedPercent)
                    ? Math.round(session.contextUsage.usedPercent)
                    : null;
                const cachePct =
                  session.contextUsage?.avgCacheHitPercent != null &&
                  Number.isFinite(session.contextUsage.avgCacheHitPercent)
                    ? Math.round(session.contextUsage.avgCacheHitPercent)
                    : null;
                const tok = totalTokens(session.todayUsage);
                return (
                  <View
                    class={`flex-row items-center justify-between gap-3 rounded-lg border bg-background p-3 ${
                      running ? 'border-link/40' : 'border-border'
                    }`}
                  >
                    <View
                      testID={`dashboard-session-${session.sessionId}`}
                      role="button"
                      class="flex-1 min-w-0 gap-1"
                      onPress={() => void props.onOpenSession?.(session)}
                    >
                      <View class="flex-row items-center gap-2">
                        <View
                          class={`h-2 w-2 rounded-full shrink-0 ${
                            session.needsAttention
                              ? 'bg-amber-500'
                              : running
                                ? 'bg-link'
                                : 'bg-muted-foreground/40'
                          }`}
                        />
                        <Text
                          class="text-xs font-semibold text-foreground shrink"
                          style={{ numberOfLines: 1 }}
                        >
                          {session.title || session.sessionId}
                        </Text>
                        <View class="rounded border border-border bg-card px-1.5 py-0.5 shrink-0">
                          <Text class="text-[10px] font-bold text-link">
                            {AGENT_GLYPHS[session.agentId] ?? session.agentId}
                          </Text>
                        </View>
                      </View>
                      <Text
                        class="font-mono text-[11px] text-muted-foreground"
                        style={{ numberOfLines: 1 }}
                      >
                        {[
                          basenameOfPath(session.workspaceKey),
                          session.modelName
                            ? `${session.modelName}${session.effortLabel ? ` · ${session.effortLabel.toLowerCase()}` : ''}`
                            : session.agentId,
                          session.needsAttention ? 'needs attention' : session.replyState,
                        ].join(' · ')}
                      </Text>
                    </View>

                    <View class="flex-row items-center gap-1.5 shrink-0">
                      {session.keepaliveEnabled ? (
                        <View class="rounded-md bg-accent px-2 py-1">
                          <Text class="font-mono text-[10px] font-semibold text-link">
                            {`KA ${session.count}/${session.maxCount}`}
                          </Text>
                        </View>
                      ) : null}
                      {ctxPct !== null ? (
                        <View class="rounded-md border border-border bg-card px-2 py-1">
                          <Text class="font-mono text-[10px] text-muted-foreground">
                            {`Ctx ${ctxPct}%`}
                          </Text>
                        </View>
                      ) : null}
                      {cachePct !== null ? (
                        <View class="rounded-md border border-border bg-card px-2 py-1">
                          <Text class="font-mono text-[10px] text-muted-foreground">
                            {`Cache ${cachePct}%`}
                          </Text>
                        </View>
                      ) : null}
                      <View class="rounded-md border border-border bg-card px-2 py-1">
                        <Text class="font-mono text-[10px] text-foreground">
                          {session.costUsd != null && session.costUsd > 0
                            ? `${formatCompactTokens(tok)} · ${formatUsd(session.costUsd)}`
                            : formatCompactTokens(tok)}
                        </Text>
                      </View>
                      <Button
                        testID={`dashboard-focus-${session.sessionId}`}
                        class="rounded-md border border-border bg-card px-2 py-1 text-[11px] font-medium text-muted-foreground hover:bg-accent hover:text-foreground active:bg-accent"
                        onPress={() =>
                          void props.onFocusSession(
                            session.workspaceKey,
                            session.agentId,
                            session.sessionId
                          )
                        }
                      >
                        VS Code ↗
                      </Button>
                    </View>
                  </View>
                );
              })}
            </View>
          ) : (
            <Text class="text-xs text-muted-foreground py-2">
              {filter() === 'all'
                ? 'No active project sessions reported by daemon.'
                : `No ${filter()} sessions right now.`}
            </Text>
          )}
        </View>
      </Scroll>
    </View>
  );
}
