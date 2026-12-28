import { Scroll, Text, View } from 'nsh';
import { Button, Input, Progress, TitleBar } from 'nsh/base';
import {
  formatCompactTokens,
  formatUptime,
  formatUsd,
  summarizeDashboard,
  totalTokens,
  type DaemonHealth,
  type DashboardPayload,
  type UsageRange,
} from '@vscode-chat/client-core';
import type { AgentId } from '@vscode-chat/shared/protocol';

export interface DashboardNativeViewProps {
  daemonUrl: () => string;
  onDaemonUrlChange: (value: string) => void;
  bearerToken: () => string;
  onBearerTokenChange: (value: string) => void;
  health: () => DaemonHealth | null;
  dashboard: () => DashboardPayload | null;
  usageRange: () => UsageRange;
  onUsageRangeChange: (range: UsageRange) => void;
  busy: () => boolean;
  onReconnect: () => Promise<void>;
  onRefreshQuotas: () => Promise<void>;
  onFocusSession: (workspaceKey: string, agentId: AgentId, sessionId: string) => Promise<void>;
}

function basenameOfPath(pathValue: string): string {
  const parts = pathValue.split('/').filter(Boolean);
  return parts[parts.length - 1] ?? pathValue;
}

export function DashboardNativeView(props: DashboardNativeViewProps) {
  const summary = () => summarizeDashboard(props.dashboard());

  return (
    <View class="flex-1 bg-muted/20">
      <TitleBar class="h-[44px] flex-row items-center justify-between border-b border-border bg-background px-5">
        <Text class="text-sm font-semibold text-foreground">Usage Overview</Text>
        <View class="flex-row items-center gap-2">
          <View class="flex-row rounded-lg bg-muted p-0.5 gap-0.5">
            {(['day', 'week', 'month'] as const).map((r) => (
              <Button
                class={`rounded-md px-2.5 py-1 text-[11px] font-medium ${
                  props.usageRange() === r
                    ? 'bg-card text-foreground'
                    : 'bg-transparent text-muted-foreground'
                }`}
                onPress={() => props.onUsageRangeChange(r)}
              >
                {r.toUpperCase()}
              </Button>
            ))}
          </View>
          <Button
            class="rounded-lg border border-border bg-card px-2.5 py-1 text-xs font-medium text-foreground active:bg-accent"
            disabled={props.busy()}
            onPress={() => void props.onRefreshQuotas()}
          >
            Refresh Quotas
          </Button>
        </View>
      </TitleBar>

      <Scroll class="flex-1">
        <View class="p-5 gap-4 pb-8">
          {/* KPI Grid */}
          <View class="flex-row gap-3">
            <View class="flex-1 rounded-xl border border-border bg-card p-3.5 gap-1">
              <Text class="text-xs text-muted-foreground">Today Tokens</Text>
              <Text class="text-2xl font-bold text-foreground">
                {formatCompactTokens(summary().todayTotalTokens)}
              </Text>
              <Text class="text-[11px] text-muted-foreground">
                {`Cost ${formatUsd(props.dashboard()?.todayUsage.costUsd)}`}
              </Text>
            </View>
            <View class="flex-1 rounded-xl border border-border bg-card p-3.5 gap-1">
              <Text class="text-xs text-muted-foreground">
                {`Period (${props.usageRange()})`}
              </Text>
              <Text class="text-2xl font-bold text-foreground">
                {formatCompactTokens(summary().periodTotalTokens)}
              </Text>
              <Text class="text-[11px] text-muted-foreground">
                {`Cost ${formatUsd(props.dashboard()?.periodUsage.costUsd)}`}
              </Text>
            </View>
            <View class="flex-1 rounded-xl border border-border bg-card p-3.5 gap-1">
              <Text class="text-xs text-muted-foreground">Project Sessions</Text>
              <Text class="text-2xl font-bold text-foreground">
                {`${summary().sortedSessions.length}`}
              </Text>
              <Text class="text-[11px] text-muted-foreground">
                {`${summary().activeSessionCount} active · ${summary().attentionSessionCount} attention`}
              </Text>
            </View>
            <View class="flex-1 rounded-xl border border-border bg-card p-3.5 gap-1">
              <Text class="text-xs text-muted-foreground">Daemon</Text>
              <Text class="text-2xl font-bold text-foreground">
                {props.health() ? formatUptime(props.health()!.uptimeMs) : '—'}
              </Text>
              <Text class="text-[11px] text-muted-foreground">
                {props.health()
                  ? `${props.health()!.activeClients} clients · ${props.health()!.workspaces.length} repos`
                  : 'Not synced'}
              </Text>
            </View>
          </View>

          {/* Two-column body: Sessions (left) + Quotas & Connection (right) */}
          <View class="flex-row items-start gap-4">
            {/* Project Sessions */}
            <View class="flex-1 rounded-xl border border-border bg-card p-4 gap-3">
              <Text class="text-sm font-semibold text-foreground">
                {`Project Sessions (${summary().sortedSessions.length})`}
              </Text>
              {summary().sortedSessions.length ? (
                <View class="gap-2">
                  {summary().sortedSessions.map((session) => (
                    <View class="flex-row items-center justify-between gap-3 rounded-lg border border-border bg-background p-3">
                      <View class="flex-1 gap-1">
                        <View class="flex-row items-center gap-2">
                          <View
                            class={`h-2 w-2 rounded-full ${
                              session.needsAttention
                                ? 'bg-amber-500'
                                : session.replyState !== 'idle'
                                  ? 'bg-green-500'
                                  : 'bg-muted-foreground/40'
                            }`}
                          />
                          <Text class="text-xs font-semibold text-foreground">
                            {session.title || session.sessionId}
                          </Text>
                        </View>
                        <Text class="text-[11px] text-muted-foreground">
                          {`${basenameOfPath(session.workspaceKey)} · ${session.agentId} · ${session.replyState} · ${formatCompactTokens(totalTokens(session.todayUsage))} today`}
                        </Text>
                      </View>
                      <Button
                        class="rounded-lg border border-border bg-card px-2.5 py-1 text-xs font-medium text-foreground active:bg-accent"
                        onPress={() =>
                          void props.onFocusSession(
                            session.workspaceKey,
                            session.agentId,
                            session.sessionId
                          )
                        }
                      >
                        Focus in VS Code
                      </Button>
                    </View>
                  ))}
                </View>
              ) : (
                <Text class="text-xs text-muted-foreground">
                  No active project sessions reported by daemon.
                </Text>
              )}
            </View>

            {/* Right Column: Quotas + Connection */}
            <View class="w-[320px] gap-4">
              {/* Quotas */}
              <View class="rounded-xl border border-border bg-card p-4 gap-3">
                <Text class="text-sm font-semibold text-foreground">Quotas</Text>
                {props.dashboard()?.quotas && Object.keys(props.dashboard()!.quotas).length > 0 ? (
                  <View class="gap-3">
                    {Object.entries(props.dashboard()!.quotas).map(([provider, state]) => (
                      <View class="rounded-lg bg-muted/40 p-3 gap-2">
                        <Text class="text-xs font-semibold text-foreground">
                          {state?.groupName ?? provider}
                        </Text>
                        {state?.error ? (
                          <Text class="text-xs text-destructive">{state.error}</Text>
                        ) : null}
                        {state?.windows?.map((win) => (
                          <View class="gap-1">
                            <View class="flex-row items-center justify-between">
                              <Text class="text-[11px] text-muted-foreground">
                                {win.label ?? win.id ?? 'Window'}
                              </Text>
                              <Text class="text-[11px] font-semibold text-foreground">
                                {`${Math.round(win.usedPercent)}%`}
                              </Text>
                            </View>
                            <Progress value={Math.min(100, Math.max(0, win.usedPercent))} />
                          </View>
                        ))}
                      </View>
                    ))}
                  </View>
                ) : (
                  <Text class="text-xs text-muted-foreground">No quota data available yet.</Text>
                )}
              </View>

              {/* Daemon Connection */}
              <View class="rounded-xl border border-border bg-card p-4 gap-2.5">
                <Text class="text-sm font-semibold text-foreground">Daemon Connection</Text>
                <Input
                  class="rounded-md border border-border bg-background px-2.5 py-1.5 text-xs text-foreground"
                  value={props.daemonUrl()}
                  onChange={(e) => props.onDaemonUrlChange(e.value)}
                  placeholder="http://127.0.0.1:53827"
                />
                <Input
                  class="rounded-md border border-border bg-background px-2.5 py-1.5 text-xs text-foreground"
                  value={props.bearerToken()}
                  onChange={(e) => props.onBearerTokenChange(e.value)}
                  placeholder="Optional Bearer token (LAN / remote)"
                />
                <Button
                  class="w-full items-center justify-center rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground active:bg-primary/90"
                  disabled={props.busy()}
                  onPress={() => void props.onReconnect()}
                >
                  {props.busy() ? 'Syncing...' : 'Reconnect'}
                </Button>
              </View>
            </View>
          </View>
        </View>
      </Scroll>
    </View>
  );
}
