import { createSignal, For, Show } from 'solid-js';
import * as stylex from '@stylexjs/stylex';
import type {
  BotCommand,
  BotCommandResult,
  BotHistoryMessage,
  BotSchedule,
  PersonalAgentStatePayload,
} from '@vscode-chat/shared/daemonProtocol';
import { rpcCall } from '../api';
const styles = stylex.create({
  root: { display: 'flex', flexDirection: 'column', gap: 12, padding: 12, color: 'var(--text)' },
  row: { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' },
  card: {
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
    padding: 10,
    border: '1px solid var(--line)',
    borderRadius: 8,
  },
  input: {
    width: '100%',
    padding: 8,
    border: '1px solid var(--line)',
    borderRadius: 6,
    backgroundColor: 'var(--bg)',
    color: 'var(--text)',
    boxSizing: 'border-box',
  },
  button: {
    padding: '6px 10px',
    border: '1px solid var(--line)',
    borderRadius: 6,
    backgroundColor: 'var(--bg)',
    color: 'var(--text)',
    cursor: 'pointer',
  },
  muted: { fontSize: 12, opacity: 0.72 },
  text: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 13 },
  title: { fontWeight: 600, fontSize: 14 },
});
interface Props {
  state: () => PersonalAgentStatePayload | null;
  update: (r: BotCommandResult) => void;
  onQuote: (text: string) => void;
}
export function PersonalBotHome(props: Props) {
  const [tab, setTab] = createSignal('runs'),
    [title, setTitle] = createSignal(''),
    [prompt, setPrompt] = createSignal(''),
    [kind, setKind] = createSignal('daily'),
    [at, setAt] = createSignal('18:00'),
    [zone, setZone] = createSignal('Asia/Shanghai'),
    [minutes, setMinutes] = createSignal('60');
  const [query, setQuery] = createSignal(''),
    [hits, setHits] = createSignal<BotHistoryMessage[]>([]),
    [selected, setSelected] = createSignal(''),
    [followup, setFollowup] = createSignal('');
  const policy = props.state()?.bot?.contextPolicy;
  const [budget, setBudget] = createSignal(String(policy?.maxTokens ?? 64000)),
    [idle, setIdle] = createSignal(String(policy?.agyIdleMinutes ?? 5)),
    [min, setMin] = createSignal(String(policy?.idleMinTokens ?? 16000));
  const [busy, setBusy] = createSignal(false),
    [error, setError] = createSignal('');
  async function act(command: BotCommand) {
    if (busy()) return;
    setBusy(true);
    setError('');
    try {
      const r = await rpcCall('personalAgent/bot', command);
      props.update(r);
      if (r.messages) setHits(r.messages);
      if (command.action === 'importHistory')
        setError(`Imported ${r.imported ?? 0} sessions. ${r.importErrors?.join('; ') ?? ''}`);
      if (command.action === 'dispatch' || command.action === 'routineCreate') {
        setTitle('');
        setPrompt('');
      }
      if (command.action === 'runControl') setFollowup('');
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  const button = (text: string, fn: () => void, disabled = false) => (
    <button
      type="button"
      {...stylex.attrs(styles.button)}
      disabled={disabled || busy()}
      onClick={fn}
    >
      {text}
    </button>
  );
  const field = (label: string, value: () => string, change: (v: string) => void) => (
    <input
      {...stylex.attrs(styles.input)}
      aria-label={label}
      placeholder={label}
      value={value()}
      onInput={(e) => change(e.currentTarget.value)}
    />
  );
  function createRoutine() {
    let schedule: BotSchedule;
    if (kind() === 'interval') schedule = { kind: 'interval', everyMinutes: Number(minutes()) };
    else if (kind() === 'once') schedule = { kind: 'once', at: Date.parse(at()) };
    else {
      const [hour, minute] = at().split(':').map(Number);
      schedule = { kind: 'daily', hour, minute, timeZone: zone() };
    }
    void act({ action: 'routineCreate', title: title(), prompt: prompt(), schedule });
  }
  return (
    <div {...stylex.attrs(styles.root)}>
      <div {...stylex.attrs(styles.row)}>
        <For each={['runs', 'routines', 'history', 'context']}>
          {(t) => button(t, () => setTab(t), tab() === t)}
        </For>
      </div>
      <Show when={error()}>
        <div role="alert">{error()}</div>
      </Show>
      <Show when={tab() === 'runs' || tab() === 'routines'}>
        <div {...stylex.attrs(styles.title)}>
          {tab() === 'runs' ? 'New background job' : 'New routine'}
        </div>
        {field('Title', title, setTitle)}
        <textarea
          {...stylex.attrs(styles.input)}
          aria-label="Task prompt"
          rows={4}
          value={prompt()}
          onInput={(e) => setPrompt(e.currentTarget.value)}
        />
        <Show when={tab() === 'runs'}>
          {button(
            'Dispatch',
            () => void act({ action: 'dispatch', title: title(), prompt: prompt() }),
            !title().trim() || !prompt().trim()
          )}
        </Show>
        <Show when={tab() === 'routines'}>
          <select
            {...stylex.attrs(styles.input)}
            aria-label="Schedule type"
            value={kind()}
            onChange={(e) => setKind(e.currentTarget.value)}
          >
            <option value="daily">Daily</option>
            <option value="interval">Interval</option>
            <option value="once">One-time</option>
          </select>
          <Show
            when={kind() === 'interval'}
            fallback={field(kind() === 'once' ? 'ISO date with timezone' : 'HH:mm', at, setAt)}
          >
            {field('Every N minutes', minutes, setMinutes)}
          </Show>
          <Show when={kind() === 'daily'}>{field('Timezone', zone, setZone)}</Show>
          {button('Create routine', createRoutine, !title().trim() || !prompt().trim())}
        </Show>
      </Show>
      <Show when={tab() === 'runs'}>
        <For each={props.state()?.bot?.runs ?? []}>
          {(run) => (
            <div {...stylex.attrs(styles.card)}>
              <div {...stylex.attrs(styles.title)}>{run.title}</div>
              <div {...stylex.attrs(styles.muted)}>
                {run.status} · {run.agentId.toUpperCase()} ·{' '}
                {new Date(run.createdAt).toLocaleString()}
              </div>
              {button(selected() === run.id ? 'Hide' : 'Details', () => {
                setSelected(selected() === run.id ? '' : run.id);
                setFollowup('');
              })}
              <Show when={selected() === run.id}>
                <div {...stylex.attrs(styles.text)}>{run.prompt}</div>
                <div {...stylex.attrs(styles.text)}>{run.result ?? run.error ?? ''}</div>
                <Show
                  when={['running', 'queued', 'waiting_approval', 'interrupted'].includes(
                    run.status
                  )}
                >
                  {button(
                    'Stop',
                    () => void act({ action: 'runControl', id: run.id, operation: 'stop' })
                  )}
                </Show>
                <Show when={!['running', 'queued', 'waiting_approval'].includes(run.status)}>
                  {field('Follow-up / recover', followup, setFollowup)}
                  {button(
                    'Continue',
                    () =>
                      void act({
                        action: 'runControl',
                        id: run.id,
                        operation: 'resume',
                        prompt: followup(),
                      }),
                    !followup().trim()
                  )}
                </Show>
              </Show>
            </div>
          )}
        </For>
      </Show>
      <Show when={tab() === 'routines'}>
        <For each={props.state()?.bot?.routines ?? []}>
          {(r) => (
            <div {...stylex.attrs(styles.card)}>
              <div {...stylex.attrs(styles.title)}>{r.title}</div>
              <span {...stylex.attrs(styles.muted)}>
                {r.enabled ? 'Enabled' : 'Paused'} ·{' '}
                {r.nextRunAt ? new Date(r.nextRunAt).toLocaleString() : 'No next run'}
              </span>
              <div {...stylex.attrs(styles.text)}>{r.prompt}</div>
              <div {...stylex.attrs(styles.row)}>
                {button(
                  r.enabled ? 'Pause' : 'Resume',
                  () =>
                    void act({
                      action: 'routineControl',
                      id: r.id,
                      operation: r.enabled ? 'pause' : 'resume',
                    })
                )}
                {button(
                  'Run now',
                  () => void act({ action: 'routineControl', id: r.id, operation: 'runNow' })
                )}
                {button(
                  'Delete',
                  () => void act({ action: 'routineControl', id: r.id, operation: 'delete' })
                )}
              </div>
            </div>
          )}
        </For>
      </Show>
      <Show when={tab() === 'history'}>
        {field('Search all conversations', query, setQuery)}
        {button('Search', () => void act({ action: 'search', query: query() }), !query().trim())}
        <For each={hits()}>
          {(m) => (
            <div {...stylex.attrs(styles.card)}>
              <span {...stylex.attrs(styles.muted)}>
                {m.role} · {m.agentId} · {new Date(m.createdAt).toLocaleString()}
              </span>
              <div {...stylex.attrs(styles.text)}>{m.text}</div>
              <div {...stylex.attrs(styles.row)}>
                {button(
                  'Read around',
                  () => void act({ action: 'history', messageId: m.id, radius: 4 })
                )}
                {button('Quote', () => props.onQuote(m.text))}
              </div>
            </div>
          )}
        </For>
      </Show>
      <Show when={tab() === 'context'}>
        <div {...stylex.attrs(styles.muted)}>
          Soft budget for the main Bot session; worker contexts remain native.
        </div>
        <label>Max tokens{field('Max tokens', budget, setBudget)}</label>
        <label>AGY idle minutes (0 = off){field('AGY idle minutes', idle, setIdle)}</label>
        <label>Minimum idle tokens{field('Minimum idle tokens', min, setMin)}</label>
        {button(
          'Save',
          () =>
            void act({
              action: 'contextPolicy',
              maxTokens: Number(budget()),
              agyIdleMinutes: Number(idle()),
              idleMinTokens: Number(min()),
            })
        )}
        {button(
          'Import existing archived history',
          () => void act({ action: 'importHistory' }),
          Boolean(props.state()?.isStreaming)
        )}
        <div {...stylex.attrs(styles.text)}>{props.state()?.profile.workspaceCwd}</div>
      </Show>
    </div>
  );
}
