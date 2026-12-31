import { Scroll, Text, View, signal } from 'nsh';
import { Button, Input, TextView } from 'nsh/base';
import { BotIcon, type BotIconName } from './BotIcon';
import type {
  BotCommand,
  BotCommandResult,
  BotHistoryMessage,
  PersonalApprovalItem,
  BotRun,
  BotSchedule,
  PersonalAgentStatePayload,
  DaemonRpcMethod,
  DaemonRpcRequestMap,
} from '@vscode-chat/shared/daemonProtocol';

import type { DaemonHealth } from '@vscode-chat/client-core';
import {
  activityGroups,
  activityRows,
  rowFocus,
  sameFocus,
  type BotFocus,
  type BotPage,
  type ProjectRepoGroup,
  type ProjectSessionItem,
} from './botNavigation';

interface Props {
  page: () => BotPage;
  focus: () => BotFocus | null;
  onNavigate: (page: BotPage, focus?: BotFocus | null) => void;
  state: () => PersonalAgentStatePayload | null;
  command: (command: BotCommand) => Promise<BotCommandResult>;
  decide: (id: string, decision: 'approve' | 'reject') => Promise<void>;
  onQuote: (text: string) => void;
  manage?: (method: DaemonRpcMethod, params: DaemonRpcRequestMap[DaemonRpcMethod]) => Promise<void>;
  renew?: () => Promise<void>;
  projectSessions?: () => ProjectSessionItem[];
  onSelectProjectSession?: (session: ProjectSessionItem) => void;
  archivedRepos?: () => ProjectRepoGroup[];
  onRestoreRepo?: (repoKey: string) => void;
  daemonUrl?: () => string;
  onDaemonUrlChange?: (value: string) => void;
  bearerToken?: () => string;
  onBearerTokenChange?: (value: string) => void;
  health?: () => DaemonHealth | null;
  syncing?: () => boolean;
  onReconnect?: () => Promise<void>;
}
const button = 'rounded-lg bg-muted px-3 py-2 text-xs font-medium text-foreground hover:bg-accent';
const primary = 'rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-40';
const input = 'rounded-md border border-border bg-card px-3 py-2 text-sm text-foreground';
const heading = 'text-sm font-semibold text-foreground';
const muted = 'text-xs text-muted-foreground';
export function NativeBotHome(props: Props) {
  const tab = props.page;
  const form = signal<'run' | 'routine' | null>(null);
  const groups = () => activityRows(props.state());
  const showForm = (kind: 'run' | 'routine') => {
    if (form() === kind) form.set(null);
    else { title.set(''); prompt.set(''); form.set(kind); }
  };
  const title = signal(''),
    prompt = signal(''),
    schedule = signal<BotSchedule['kind']>('daily'),
    at = signal('18:00'),
    zone = signal('Asia/Shanghai'),
    minutes = signal('60');
  const query = signal(''),
    hits = signal<BotHistoryMessage[]>([]),
    followup = signal('');
  const policy = props.state()?.bot?.contextPolicy;
  const budget = signal(String(policy?.maxTokens ?? 64000)),
    idle = signal(String(policy?.agyIdleMinutes ?? 5)),
    minimum = signal(String(policy?.idleMinTokens ?? 16000));
  const info = signal('');
  const busy = signal(false),
    error = signal('');
  const itemTitle = signal(''),
    memoryText = signal(''),
    name = signal(props.state()?.profile.name ?? 'Personal Agent'),
    persona = signal(props.state()?.profile.persona ?? '');
  async function manage(method: DaemonRpcMethod, params: DaemonRpcRequestMap[DaemonRpcMethod]) {
    if (!props.manage || busy()) return;
    busy.set(true);
    error.set('');
    try {
      await props.manage(method, params);
      if (method === 'personalAgent/tasks/create') itemTitle.set('');
      if (method === 'personalAgent/memories/create') memoryText.set('');
    } catch (e) {
      error.set(String(e));
    } finally {
      busy.set(false);
    }
  }
  async function action(command: BotCommand) {
    if (busy()) return;
    busy.set(true);
    error.set('');
    try {
      const result = await props.command(command);
      if (result.messages) hits.set(result.messages);
      if (command.action === 'importHistory')
        info.set(
          `Imported ${result.imported ?? 0} old sessions. ${result.importErrors?.join('; ') ?? ''}`
        );
      if (command.action === 'dispatch' || command.action === 'routineCreate') {
        title.set('');
        prompt.set('');
        form.set(null);
      }
      if (command.action === 'runControl') followup.set('');
    } catch (err) {
      error.set(String(err));
    } finally {
      busy.set(false);
    }
  }
  function createRoutine() {
    let spec: BotSchedule;
    if (schedule() === 'interval') spec = { kind: 'interval', everyMinutes: Number(minutes()) };
    else if (schedule() === 'once') spec = { kind: 'once', at: Date.parse(at()) };
    else {
      const [hour, minute] = at().split(':').map(Number);
      spec = { kind: 'daily', hour, minute, timeZone: zone() };
    }
    void action({ action: 'routineCreate', title: title(), prompt: prompt(), schedule: spec });
  }
  async function decide(id: string, decision: 'approve' | 'reject') {
    if (busy()) return;
    busy.set(true);
    error.set('');
    try {
      await props.decide(id, decision);
    } catch (e) {
      error.set(String(e));
    } finally {
      busy.set(false);
    }
  }
  function approvalCard(a: PersonalApprovalItem) {
    return (
      <View class="gap-2 rounded-xl bg-card p-3" testID={`approval-${a.id}`}>
        <View class="flex-row items-center gap-2">
          <View class="h-2 w-2 rounded-full bg-amber-500" />
          <Text class="flex-1 text-sm font-semibold text-foreground">{a.title}</Text>
          <Text class="text-[11px] text-amber-500">Needs decision</Text>
        </View>
        <Text class="text-sm text-muted-foreground">{a.summary}</Text>
        {typeof a.payload.draftText === 'string' ? <TextView markdown={a.payload.draftText} selectable /> : null}
        <View class="flex-row gap-2">
          <Button testID={`approve-${a.id}`} class={primary} disabled={busy()} onPress={() => void decide(a.id, 'approve')}>Approve</Button>
          <Button class={button} disabled={busy()} onPress={() => void decide(a.id, 'reject')}>Reject</Button>
        </View>
      </View>
    );
  }

  function runRow(run: BotRun, approvals: PersonalApprovalItem[]) {
    const expanded = () => sameFocus(props.focus(), { kind: 'run', id: run.id });
    return (
      <View class="rounded-xl bg-card px-4 py-3 gap-2" testID={`run-${run.id}`}>
        <Button
          class="flex-row items-center gap-3 rounded-lg py-1"
          onPress={() => {
            followup.set('');
            props.onNavigate('runs', expanded() ? null : { kind: 'run', id: run.id });
          }}
        >
          <View class="h-8 w-8 rounded-lg bg-muted items-center justify-center">
            <Text class="text-base text-muted-foreground">{run.status === 'done' ? '✓' : run.status === 'running' ? '◷' : run.status === 'queued' ? '⋯' : run.status === 'waiting_approval' ? '!' : '↗'}</Text>
          </View>
          <View class="flex-1 gap-0.5">
            <Text class="text-sm font-semibold text-foreground">{run.title}</Text>
            <Text class={muted} style={{ numberOfLines: 2 }}>{run.result || run.error || run.prompt}</Text>
          </View>
          <View class="items-end gap-1">
            <Text class={muted}>{run.agentId.toUpperCase()}</Text>
            <Text class="text-[11px] text-muted-foreground">{new Date(run.finishedAt ?? run.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}  ›</Text>
          </View>
        </Button>
        {approvals.map(approvalCard)}
        {expanded() ? (
          <View class="border-t border-border pt-3 gap-3">
            <Text class="text-[11px] font-semibold text-muted-foreground">REQUEST</Text>
            <Text class="text-sm text-foreground">{run.prompt}</Text>
            {run.result ? <TextView markdown={run.result} selectable /> : null}
            {run.error ? <Text class="text-sm text-destructive">{run.error}</Text> : null}
            <Text class={muted}>{run.status.replaceAll('_', ' ')} · {new Date(run.createdAt).toLocaleString()}</Text>
            {['queued', 'running', 'waiting_approval', 'interrupted'].includes(run.status) ? (
              <Button class={button} disabled={busy()} onPress={() => void action({ action: 'runControl', id: run.id, operation: 'stop' })}>Stop</Button>
            ) : null}
            {!['queued', 'running', 'waiting_approval'].includes(run.status) ? (
              <View class="gap-2">
                <Input class={input} value={followup()} placeholder="Follow-up / recovery instruction" onChange={(e) => followup.set(e.value)} />
                <Button class={primary} disabled={busy() || !followup().trim()} onPress={() => void action({ action: 'runControl', id: run.id, operation: 'resume', prompt: followup() })}>Continue</Button>
              </View>
            ) : null}
          </View>
        ) : null}
      </View>
    );
  }
  const isSettingsGroup = () => ['settings', 'memory', 'routines', 'items', 'connection'].includes(tab());
  const settingsNavItems: Array<{ page: BotPage; icon: BotIconName; label: string; testID: string }> = [
    { page: 'settings', icon: 'settings', label: 'Identity & Context', testID: 'settings-settings' },
    { page: 'memory', icon: 'memory', label: 'Memory', testID: 'settings-memory' },
    { page: 'routines', icon: 'routine', label: 'Routines', testID: 'settings-routines' },
    { page: 'items', icon: 'items', label: 'Items', testID: 'settings-items' },
    { page: 'connection', icon: 'dashboard', label: 'Connection', testID: 'settings-connection' },
  ];
  const matchingProjectSessions = () => {
    const q = query().trim().toLowerCase();
    const all = props.projectSessions?.() ?? [];
    if (!q) return all.slice(0, 6);
    return all
      .filter(
        (s) =>
          s.title.toLowerCase().includes(q) ||
          s.repoName.toLowerCase().includes(q) ||
          (s.branch ?? '').toLowerCase().includes(q)
      )
      .slice(0, 12);
  };

  return (
    <View class={`flex-1 min-h-0 bg-background ${isSettingsGroup() ? 'flex-row' : ''}`}>
      {isSettingsGroup() ? (
        <View class="w-[196px] shrink-0 border-r border-border bg-card/50 p-3 gap-0.5">
          <Text class="px-2.5 pb-1.5 text-[11px] font-semibold text-muted-foreground">SETTINGS</Text>
          {settingsNavItems.map((item) => {
            const active = () => tab() === item.page;
            return (
              <Button
                testID={item.testID}
                class={`flex-row items-center gap-2 rounded-lg px-2.5 py-2 ${active() ? 'bg-sidebar-accent' : 'hover:bg-accent'}`}
                onPress={() => props.onNavigate(item.page)}
              >
                <BotIcon name={item.icon} size={14} tone={active() ? 'foreground' : 'muted-foreground'} />
                <Text class={`text-xs ${active() ? 'font-semibold text-foreground' : 'text-muted-foreground'}`}>
                  {item.label}
                </Text>
              </Button>
            );
          })}
        </View>
      ) : null}
      <Scroll class="flex-1 min-w-0">
        <View class="mx-auto w-full max-w-[1040px] gap-5 px-6 py-5">
          {error() ? <Text class="text-sm text-destructive">{error()}</Text> : null}
          {tab() === 'runs' ? (
            <>
              <View class="flex-row items-center justify-between gap-3">
                <View class="flex-1 gap-1">
                  <Text class="text-2xl font-semibold text-foreground">{props.focus() ? 'Task details' : 'Activity'}</Text>
                  <Text class={muted}>{groups().needs.length} waiting on you · {groups().running.length} in progress · {groups().queued.length} queued</Text>
                </View>
                {props.focus() ? <Button class={button} onPress={() => props.onNavigate('runs')}>‹ Today</Button> : (
                  <Button testID="bot-new-job" class={primary} onPress={() => showForm('run')}>{form() === 'run' ? 'Cancel' : '+ New task'}</Button>
                )}
              </View>
              {form() === 'run' && !props.focus() ? (
                <View class="gap-3 rounded-xl bg-card p-4">
                  <Text class={heading}>New background job</Text>
                  <Input testID="bot-title" class={input} placeholder="Title" value={title()} onChange={(e) => title.set(e.value)} />
                  <Input testID="bot-prompt" class={input + ' h-24'} multiline placeholder="What should the Bot do?" value={prompt()} onChange={(e) => prompt.set(e.value)} />
                  <View class="flex-row justify-end">
                    <Button testID="bot-dispatch" class={primary} disabled={busy() || !title().trim() || !prompt().trim()} onPress={() => void action({ action: 'dispatch', title: title(), prompt: prompt() })}>Dispatch</Button>
                  </View>
                </View>
              ) : null}
              {activityGroups.map((group) => {
                const rows = groups()[group.id].filter((row) => !props.focus() || sameFocus(props.focus(), rowFocus(row)));
                return rows.length ? (
                  <View class="gap-2">
                    <View class="flex-row items-center gap-2">
                      <Text class="text-sm font-semibold text-foreground">{group.title}</Text>
                      <Text class={muted}>{rows.length}</Text>
                    </View>
                    {rows.map((row) => row.kind === 'approval' ? approvalCard(row.approval) : runRow(row.run, row.approvals))}
                  </View>
                ) : null;
              })}
              {!props.focus() && !activityGroups.some((group) => groups()[group.id].length) ? <Text class={muted}>No activity yet. Ask your Bot to get something done.</Text> : null}
              {props.focus() && !activityGroups.some((group) => groups()[group.id].some((row) => sameFocus(props.focus(), rowFocus(row)))) ? <Text class={muted}>This item is no longer pending. Return to Today.</Text> : null}
            </>
          ) : tab() === 'routines' ? (
            <>
              <View class="flex-row items-center justify-between gap-3">
                <View class="gap-1 flex-1">
                  <Text class="text-2xl font-semibold text-foreground">Routines</Text>
                  <Text class={muted}>Things your Bot does on a schedule.</Text>
                </View>
                <Button testID="bot-new-routine" class={primary} onPress={() => showForm('routine')}>{form() === 'routine' ? 'Cancel' : '+ New routine'}</Button>
              </View>
              {form() === 'routine' ? (
                <View class="rounded-xl bg-card p-4 gap-3">
              <Text class={heading}>New routine</Text>
              <Input
                class={input}
                placeholder="Title"
                value={title()}
                onChange={(e) => title.set(e.value)}
              />
              <Input
                class={input + ' h-24'}
                multiline
                placeholder="Job prompt"
                value={prompt()}
                onChange={(e) => prompt.set(e.value)}
              />
              <View class="flex-row flex-wrap gap-2">
                {(['daily', 'interval', 'once'] as const).map((kind) => (
                  <Button
                    testID={`bot-schedule-${kind}`}
                    class={`${button} ${schedule() === kind ? 'bg-accent' : ''}`}
                    onPress={() => {
                      if (schedule() === kind) return;
                      schedule.set(kind);
                      at.set(kind === 'daily' ? '18:00' : '');
                    }}
                  >
                    {kind === 'daily' ? 'Daily' : kind === 'interval' ? 'Interval' : 'One-time'}
                  </Button>
                ))}
              </View>
              {schedule() === 'interval' ? (
                <Input
                  class={input}
                  value={minutes()}
                  onChange={(e) => minutes.set(e.value)}
                  testID="bot-routine-minutes"
                  placeholder="Every N minutes"
                />
              ) : (
                <Input
                  class={input}
                  testID="bot-routine-at"
                  placeholder={schedule() === 'once' ? 'ISO date, with timezone' : 'HH:mm'}
                  value={at()}
                  onChange={(e) => at.set(e.value)}
                />
              )}
              {schedule() === 'daily' ? (
                <Input
                  class={input}
                  placeholder="IANA timezone"
                  value={zone()}
                  onChange={(e) => zone.set(e.value)}
                />
              ) : null}
              <Button
                class={primary}
                disabled={busy() || !title().trim() || !prompt().trim()}
                onPress={createRoutine}
              >
                Create routine
              </Button>
                </View>
              ) : null}
              {(props.state()?.bot?.routines ?? []).map((r) => (
                <View class="rounded-xl bg-card p-4 gap-2">
                  <Text class={heading}>{r.title}</Text>
                  <Text class={muted}>
                    {r.enabled ? 'Enabled' : 'Paused'} ·{' '}
                    {r.nextRunAt ? new Date(r.nextRunAt).toLocaleString() : 'No next run'}
                  </Text>
                  <Text class={muted}>{r.prompt}</Text>
                  <View class="flex-row flex-wrap gap-2">
                    <Button
                      class={button}
                      disabled={busy()}
                      onPress={() =>
                        void action({
                          action: 'routineControl',
                          id: r.id,
                          operation: r.enabled ? 'pause' : 'resume',
                        })
                      }
                    >
                      {r.enabled ? 'Pause' : 'Resume'}
                    </Button>
                    <Button
                      class={button}
                      disabled={busy()}
                      onPress={() =>
                        void action({ action: 'routineControl', id: r.id, operation: 'runNow' })
                      }
                    >
                      Run now
                    </Button>
                    <Button
                      class={button}
                      disabled={busy()}
                      onPress={() =>
                        void action({ action: 'routineControl', id: r.id, operation: 'delete' })
                      }
                    >
                      Delete
                    </Button>
                  </View>
                </View>
              ))}
            </>
          ) : tab() === 'history' ? (
            <>
              <Text class="text-2xl font-semibold text-foreground">Search</Text>
              <Text class={muted}>Jump to project sessions or search messages from your long-running conversation.</Text>
              <View class="flex-row gap-2">
                <Input
                  testID="bot-search-input"
                  class={input + ' flex-1'}
                  value={query()}
                  onChange={(e) => query.set(e.value)}
                  onSubmit={() => void action({ action: 'search', query: query() })}
                  placeholder="Search projects, branches, or history…"
                />
                <Button
                  testID="bot-search"
                  class={button}
                  disabled={busy() || !query().trim()}
                  onPress={() => void action({ action: 'search', query: query() })}
                >
                  Search history
                </Button>
              </View>
              {matchingProjectSessions().length > 0 ? (
                <View class="gap-1.5">
                  <Text class="text-[11px] font-semibold text-muted-foreground">PROJECT SESSIONS</Text>
                  {matchingProjectSessions().map((s) => (
                    <Button
                      class="flex-row items-center justify-between gap-2 rounded-xl bg-card px-3.5 py-2.5 hover:bg-accent"
                      onPress={() => props.onSelectProjectSession?.(s)}
                    >
                      <View class="flex-1 min-w-0 gap-0.5">
                        <Text class="text-sm font-medium text-foreground" style={{ numberOfLines: 1 }}>{s.title}</Text>
                        <Text class="font-mono text-xs text-muted-foreground" style={{ numberOfLines: 1 }}>
                          {s.repoName}{s.branch ? ` / ${s.branch}` : ''}
                        </Text>
                      </View>
                      {s.isStreaming ? <Text class="text-xs text-link">Active</Text> : null}
                    </Button>
                  ))}
                </View>
              ) : null}
              {hits().map((m) => (
                <View class="rounded-xl bg-card p-4 gap-2">
                  <Text class={muted}>
                    {m.role} · {m.agentId} · {new Date(m.createdAt).toLocaleString()}
                  </Text>
                  <TextView markdown={m.text} selectable />
                  <View class="flex-row gap-2">
                    <Button
                      class={button}
                      onPress={() => void action({ action: 'history', messageId: m.id, radius: 4 })}
                    >
                      Read surrounding messages
                    </Button>
                    <Button class={button} onPress={() => props.onQuote(m.text)}>
                      Quote
                    </Button>
                  </View>
                </View>
              ))}
            </>
          ) : tab() === 'items' ? (
            <>
              <Text class={heading}>Items</Text>
              <Input
                class={input}
                value={itemTitle()}
                onChange={(e) => itemTitle.set(e.value)}
                placeholder="New item"
              />
              <Button
                class={button}
                disabled={busy() || !itemTitle().trim()}
                onPress={() => void manage('personalAgent/tasks/create', { title: itemTitle() })}
              >
                Add item
              </Button>
              {(props.state()?.tasks ?? []).map((t) => (
                <View class="gap-2 bg-card rounded-xl p-4">
                  <Text class={heading}>{t.title}</Text>
                  <Text class={muted}>
                    {t.status} · {t.handoffState}
                  </Text>
                  <Text class={muted}>{t.description}</Text>
                  {t.lastReceiptText ? <TextView markdown={t.lastReceiptText} selectable /> : null}
                  <View class="flex-row flex-wrap gap-2">
                    <Button
                      class={button}
                      disabled={busy()}
                      onPress={() =>
                        void manage('personalAgent/tasks/update', {
                          id: t.id,
                          status: t.status === 'done' ? 'todo' : 'done',
                        })
                      }
                    >
                      {t.status === 'done' ? 'Reopen' : 'Done'}
                    </Button>
                    {t.sessionId ? (
                      <>
                        <Button
                          class={button}
                          disabled={busy()}
                          onPress={() =>
                            void manage('personalAgent/tasks/control', {
                              id: t.id,
                              action: t.handoffState === 'agent' ? 'pause' : 'resume',
                            })
                          }
                        >
                          {t.handoffState === 'agent' ? 'Pause' : 'Resume'}
                        </Button>
                        <Button
                          class={button}
                          disabled={busy()}
                          onPress={() =>
                            void manage('personalAgent/tasks/control', { id: t.id, action: 'stop' })
                          }
                        >
                          Stop
                        </Button>
                      </>
                    ) : null}
                  </View>
                </View>
              ))}
            </>
          ) : tab() === 'memory' ? (
            <>
              <Text class={heading}>Long-term memory</Text>
              <Input
                class={input + ' h-24'}
                multiline
                value={memoryText()}
                onChange={(e) => memoryText.set(e.value)}
                placeholder="Remember a fact or preference"
              />
              <Button
                class={button}
                disabled={busy() || !memoryText().trim()}
                onPress={() =>
                  void manage('personalAgent/memories/create', {
                    content: memoryText(),
                    category: 'fact',
                    pinned: true,
                  })
                }
              >
                Save memory
              </Button>
              {(props.state()?.memories ?? []).map((m) => (
                <View class="gap-2 bg-card rounded-xl p-4">
                  <Text class={muted}>{m.category}</Text>
                  <Text class="text-[15px] text-foreground">{m.content}</Text>
                  <Button
                    class={button}
                    disabled={busy()}
                    onPress={() => void manage('personalAgent/memories/delete', { id: m.id })}
                  >
                    Delete
                  </Button>
                </View>
              ))}
            </>
          ) : tab() === 'connection' ? (
            <>
              <Text class="text-2xl font-semibold text-foreground">Daemon Connection</Text>
              <Text class={muted}>
                {props.health?.()
                  ? `Connected · 127.0.0.1:${props.health()!.port} · PID ${props.health()!.pid}`
                  : 'Configure the local or remote daemon endpoint.'}
              </Text>
              <View class="rounded-xl bg-card p-4 gap-3">
                <Text class={heading}>Daemon URL</Text>
                <Input
                  testID="settings-daemon-url"
                  class={input}
                  value={props.daemonUrl?.() ?? 'http://127.0.0.1:53827'}
                  onChange={(e) => props.onDaemonUrlChange?.(e.value)}
                  placeholder="http://127.0.0.1:53827"
                />
                <Text class={heading}>Bearer Token</Text>
                <Input
                  testID="settings-bearer-token"
                  class={input}
                  value={props.bearerToken?.() ?? ''}
                  onChange={(e) => props.onBearerTokenChange?.(e.value)}
                  placeholder="Optional Bearer token (LAN / remote)"
                />
                {props.onReconnect ? (
                  <Button
                    testID="settings-reconnect"
                    class={primary}
                    disabled={Boolean(props.syncing?.())}
                    onPress={() => void props.onReconnect!()}
                  >
                    {props.syncing?.() ? 'Syncing…' : 'Reconnect'}
                  </Button>
                ) : null}
              </View>
            </>
          ) : (
            <>
              <Text class={heading}>Bot identity</Text>
              <Input
                class={input}
                value={name()}
                onChange={(e) => name.set(e.value)}
                placeholder="Name"
              />
              <Input
                class={input + ' h-32'}
                multiline
                value={persona()}
                onChange={(e) => persona.set(e.value)}
                placeholder="SOUL"
              />
              <Button
                class={button}
                disabled={busy() || !name().trim()}
                onPress={() =>
                  void manage('personalAgent/updateProfile', { name: name(), persona: persona() })
                }
              >
                Save identity
              </Button>
              <Text class={heading}>Context management</Text>
              <Text class={muted}>
                A soft budget for the main conversation only. Current turns can finish normally; the
                executor session is renewed before a later prompt when necessary.
              </Text>
              <Text class={muted}>Main context budget (tokens)</Text>
              <Input class={input} value={budget()} onChange={(e) => budget.set(e.value)} />
              <Text class={muted}>AGY cache idle minutes (0 disables)</Text>
              <Input class={input} value={idle()} onChange={(e) => idle.set(e.value)} />
              <Text class={muted}>Minimum tokens before idle renewal</Text>
              <Input class={input} value={minimum()} onChange={(e) => minimum.set(e.value)} />
              <Button
                class={button}
                disabled={busy()}
                onPress={() =>
                  void action({
                    action: 'contextPolicy',
                    maxTokens: Number(budget()),
                    agyIdleMinutes: Number(idle()),
                    idleMinTokens: Number(minimum()),
                  })
                }
              >
                Save
              </Button>
              {props.renew ? (
                <Button
                  class={button}
                  disabled={busy() || Boolean(props.state()?.isStreaming)}
                  onPress={() => {
                    busy.set(true);
                    void props.renew!()
                      .catch((e) => error.set(String(e)))
                      .finally(() => busy.set(false));
                  }}
                >
                  Renew executor context (keep history)
                </Button>
              ) : null}
              <Button
                class={button}
                disabled={busy() || Boolean(props.state()?.isStreaming)}
                onPress={() => void action({ action: 'importHistory' })}
              >
                Import existing archived history
              </Button>
              {info() ? <Text class={muted}>{info()}</Text> : null}
              <Text class={heading}>Archived projects</Text>
              {(props.archivedRepos?.() ?? []).length === 0 ? (
                <Text class={muted}>No archived projects. Right-click a project in the sidebar to hide it.</Text>
              ) : (
                <View class="gap-1.5">
                  {props.archivedRepos!().map((repo) => (
                    <View class="flex-row items-center justify-between gap-2 rounded-xl bg-card px-3.5 py-2.5">
                      <Text class="text-xs font-medium text-foreground">{repo.repoName}</Text>
                      <Button
                        testID={`restore-repo-${repo.repoName}`}
                        class={button}
                        onPress={() => props.onRestoreRepo?.(repo.repoKey)}
                      >
                        Restore
                      </Button>
                    </View>
                  ))}
                </View>
              )}
              <Text class={heading}>Bot home</Text>
              <View selectable>
                <Text class={muted}>{props.state()?.profile.workspaceCwd ?? ''}</Text>
              </View>
              <Text class={muted}>SOUL.md · USER.md · MEMORY.md · memory/ · skills/ · runs/</Text>
              {(props.state()?.memories ?? []).map((m) => (
                <Text class="text-sm text-foreground">
                  {m.category}: {m.content}
                </Text>
              ))}
            </>
          )}
        </View>
      </Scroll>
    </View>
  );
}
