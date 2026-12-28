import { Scroll, Text, View, signal } from 'nsh';
import { Button, Input, TextView } from 'nsh/base';
import type {
  BotCommand,
  BotCommandResult,
  BotHistoryMessage,
  BotSchedule,
  PersonalAgentStatePayload,
  DaemonRpcMethod,
  DaemonRpcRequestMap,
} from '@vscode-chat/shared/daemonProtocol';

interface Props {
  state: () => PersonalAgentStatePayload | null;
  command: (command: BotCommand) => Promise<BotCommandResult>;
  decide: (id: string, decision: 'approve' | 'reject') => Promise<void>;
  onQuote: (text: string) => void;
  manage?: (method: DaemonRpcMethod, params: DaemonRpcRequestMap[DaemonRpcMethod]) => Promise<void>;
  renew?: () => Promise<void>;
}
const button = 'rounded-md border border-border px-3 py-1.5 text-xs text-foreground';
const input = 'rounded-md border border-border bg-card px-3 py-2 text-sm text-foreground';
const heading = 'text-sm font-semibold text-foreground';
const muted = 'text-xs text-muted-foreground';
export function NativeBotHome(props: Props) {
  const tab = signal<'runs' | 'routines' | 'history' | 'items' | 'memory' | 'settings'>('runs');
  const title = signal(''),
    prompt = signal(''),
    schedule = signal<BotSchedule['kind']>('daily'),
    at = signal('18:00'),
    zone = signal('Asia/Shanghai'),
    minutes = signal('60');
  const query = signal(''),
    hits = signal<BotHistoryMessage[]>([]),
    selected = signal<string | null>(null),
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
  return (
    <View class="flex-1 min-h-0 bg-background">
      <View class="flex-row items-center gap-2 px-5 py-2 border-b border-border">
        {(['runs', 'routines', 'history', 'items', 'memory', 'settings'] as const).map((id) => (
          <Button
            testID={`bot-tab-${id}`}
            class={`rounded-md px-3 py-1.5 text-xs ${tab() === id ? 'bg-accent text-foreground' : 'text-muted-foreground'}`}
            onPress={() => tab.set(id)}
          >
            {id === 'runs'
              ? 'Work'
              : id === 'routines'
                ? 'Routines'
                : id === 'history'
                  ? 'Search'
                  : id === 'items'
                    ? 'Items'
                    : id === 'memory'
                      ? 'Memory'
                      : 'Context'}
          </Button>
        ))}
      </View>
      <Scroll class="flex-1">
        <View class="mx-auto w-full max-w-[780px] gap-4 px-5 py-4">
          {error() ? <Text class="text-sm text-destructive">{error()}</Text> : null}
          {tab() === 'runs' ? (
            <>
              {(props.state()?.approvals ?? []).filter((a) => a.status === 'pending').length ? (
                <View class="gap-2">
                  <Text class={heading}>Needs you</Text>
                  {(props.state()?.approvals ?? [])
                    .filter((a) => a.status === 'pending')
                    .map((a) => (
                      <View class="gap-2 rounded-lg border border-border p-3">
                        <Text class={heading}>{a.title}</Text>
                        <Text class={muted}>{a.summary}</Text>
                        {typeof a.payload.draftText === 'string' ? (
                          <TextView markdown={a.payload.draftText} selectable />
                        ) : null}
                        <View class="flex-row gap-2">
                          <Button
                            class={button}
                            disabled={busy()}
                            onPress={() => void decide(a.id, 'approve')}
                          >
                            Approve
                          </Button>
                          <Button
                            class={button}
                            disabled={busy()}
                            onPress={() => void decide(a.id, 'reject')}
                          >
                            Reject
                          </Button>
                        </View>
                      </View>
                    ))}
                </View>
              ) : null}
              <View class="gap-2">
                <Text class={heading}>New background job</Text>
                <Input
                  testID="bot-title"
                  class={input}
                  placeholder="Title"
                  value={title()}
                  onChange={(e) => title.set(e.value)}
                />
                <Input
                  testID="bot-prompt"
                  class={input + ' h-24'}
                  multiline
                  placeholder="What should the Bot do?"
                  value={prompt()}
                  onChange={(e) => prompt.set(e.value)}
                />
                <View class="flex-row justify-end">
                  <Button
                    testID="bot-dispatch"
                    class={button}
                    disabled={busy() || !title().trim() || !prompt().trim()}
                    onPress={() =>
                      void action({ action: 'dispatch', title: title(), prompt: prompt() })
                    }
                  >
                    Dispatch
                  </Button>
                </View>
              </View>
              <Text class={heading}>Background runs</Text>
              {(props.state()?.bot?.runs ?? []).map((run) => (
                <View class="gap-2 rounded-lg border border-border p-3">
                  <View class="flex-row items-center gap-2">
                    <Text class="flex-1 text-sm font-semibold text-foreground">{run.title}</Text>
                    <Text class={muted}>
                      {run.status} · {run.agentId.toUpperCase()}
                    </Text>
                  </View>
                  <Text class={muted}>{new Date(run.createdAt).toLocaleString()}</Text>
                  <Button
                    class={button}
                    onPress={() => {
                      selected.set(selected() === run.id ? null : run.id);
                      followup.set('');
                    }}
                  >
                    {selected() === run.id ? 'Hide details' : 'View details'}
                  </Button>
                  {selected() === run.id ? (
                    <View class="gap-2">
                      <Text class={muted}>{run.prompt}</Text>
                      {run.result ? <TextView markdown={run.result} selectable /> : null}
                      {run.error ? <Text class="text-sm text-destructive">{run.error}</Text> : null}
                      {['queued', 'running', 'waiting_approval', 'interrupted'].includes(
                        run.status
                      ) ? (
                        <Button
                          class={button}
                          disabled={busy()}
                          onPress={() =>
                            void action({ action: 'runControl', id: run.id, operation: 'stop' })
                          }
                        >
                          Stop
                        </Button>
                      ) : null}
                      {!['queued', 'running', 'waiting_approval'].includes(run.status) ? (
                        <>
                          <Input
                            class={input}
                            value={followup()}
                            placeholder="Follow-up / recovery instruction"
                            onChange={(e) => followup.set(e.value)}
                          />
                          <Button
                            class={button}
                            disabled={busy() || !followup().trim()}
                            onPress={() =>
                              void action({
                                action: 'runControl',
                                id: run.id,
                                operation: 'resume',
                                prompt: followup(),
                              })
                            }
                          >
                            Continue
                          </Button>
                        </>
                      ) : null}
                    </View>
                  ) : null}
                </View>
              ))}
              {!props.state()?.bot?.runs.length ? (
                <Text class={muted}>No background runs yet.</Text>
              ) : null}
            </>
          ) : tab() === 'routines' ? (
            <>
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
                class={button}
                disabled={busy() || !title().trim() || !prompt().trim()}
                onPress={createRoutine}
              >
                Create routine
              </Button>
              {(props.state()?.bot?.routines ?? []).map((r) => (
                <View class="rounded-lg border border-border p-3 gap-2">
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
              <Text class={heading}>Search all conversations</Text>
              <View class="flex-row gap-2">
                <Input
                  testID="bot-search-input"
                  class={input + ' flex-1'}
                  value={query()}
                  onChange={(e) => query.set(e.value)}
                  onSubmit={() => void action({ action: 'search', query: query() })}
                  placeholder="Search exact words"
                />
                <Button
                  testID="bot-search"
                  class={button}
                  disabled={busy() || !query().trim()}
                  onPress={() => void action({ action: 'search', query: query() })}
                >
                  Search
                </Button>
              </View>
              {hits().map((m) => (
                <View class="rounded-lg border border-border p-3 gap-2">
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
                <View class="gap-2 border border-border rounded-lg p-3">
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
                <View class="gap-2 border border-border rounded-lg p-3">
                  <Text class={muted}>{m.category}</Text>
                  <Text class="text-sm text-foreground">{m.content}</Text>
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
