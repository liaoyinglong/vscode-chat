import * as stylex from '@stylexjs/stylex';
import { For, Show, createEffect, createMemo, createSignal } from 'solid-js';
import type { AgentId, KeepaliveConfigPayload } from '../types';

interface SettingsPopoverProps {
  open: boolean;
  config: KeepaliveConfigPayload | null;
  anchorEl: HTMLElement | undefined;
  onClose: () => void;
  onSave: (patch: {
    keepaliveAgents: AgentId[];
    keepaliveIntervalSeconds: number;
    keepaliveMaxDurationMinutes: number;
  }) => Promise<boolean>;
}

const INTERVAL_PRESETS = [60, 180, 240, 300];
const DURATION_PRESETS = [30, 60, 120, 180];

const styles = stylex.create({
  popover: {
    position: 'absolute',
    top: 'calc(100% + 8px)',
    right: 0,
    width: 300,
    padding: 16,
    borderRadius: 8,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    backgroundColor: 'var(--surface)',
    boxShadow: '0 10px 30px rgba(0, 0, 0, 0.14)',
    zIndex: 30,
    display: 'flex',
    flexDirection: 'column',
    gap: 14,
  },
  title: {
    fontSize: 13,
    fontWeight: 600,
    color: 'var(--text)',
  },
  field: {
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
  },
  label: {
    fontSize: 12,
    color: 'var(--muted)',
  },
  agentRow: {
    display: 'flex',
    gap: 6,
  },
  agentToggle: {
    paddingBlock: 4,
    paddingInline: 12,
    borderRadius: 6,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    backgroundColor: 'transparent',
    color: 'var(--muted)',
    fontSize: 12,
    fontWeight: 500,
    cursor: 'pointer',
    ':hover': {
      backgroundColor: 'var(--hover)',
    },
  },
  agentToggleActive: {
    borderColor: 'var(--accent)',
    backgroundColor: 'color-mix(in srgb, var(--accent) 12%, transparent)',
    color: 'var(--text)',
  },
  input: {
    height: 30,
    paddingInline: 10,
    borderRadius: 6,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    backgroundColor: 'transparent',
    color: 'var(--text)',
    fontSize: 12,
    fontVariantNumeric: 'tabular-nums',
    outline: 'none',
    ':focus': {
      borderColor: 'var(--accent)',
    },
  },
  presetRow: {
    display: 'flex',
    gap: 6,
  },
  presetChip: {
    paddingBlock: 2,
    paddingInline: 8,
    borderRadius: 5,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    backgroundColor: 'transparent',
    color: 'var(--muted)',
    fontSize: 11,
    fontVariantNumeric: 'tabular-nums',
    cursor: 'pointer',
    ':hover': {
      backgroundColor: 'var(--hover)',
      color: 'var(--text)',
    },
  },
  presetChipActive: {
    backgroundColor: 'var(--active)',
    color: 'var(--text)',
  },
  foot: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopStyle: 'solid',
    borderTopColor: 'var(--line)',
  },
  preview: {
    fontSize: 11,
    color: 'var(--faint)',
    fontVariantNumeric: 'tabular-nums',
  },
  saveBtn: {
    height: 28,
    paddingInline: 12,
    borderRadius: 6,
    borderWidth: 0,
    backgroundColor: 'var(--accent)',
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: 500,
    cursor: 'pointer',
    ':hover': {
      opacity: 0.92,
    },
  },
});

export function SettingsPopover(props: SettingsPopoverProps) {
  const [agyOn, setAgyOn] = createSignal(true);
  const [piOn, setPiOn] = createSignal(false);
  const [intervalSec, setIntervalSec] = createSignal(240);
  const [maxMinutes, setMaxMinutes] = createSignal(120);
  const [saving, setSaving] = createSignal(false);

  let popoverRef: HTMLDivElement | undefined;

  createEffect(
    () => ({ open: props.open, config: props.config }),
    ({ open, config }) => {
      if (open && config) {
        setAgyOn(config.enabledAgents.includes('agy'));
        setPiOn(config.enabledAgents.includes('pi'));
        setIntervalSec(config.intervalSeconds);
        setMaxMinutes(config.maxDurationMinutes);
      }
    }
  );

  createEffect(
    () => props.open,
    (open) => {
      if (!open) return;
      const onDocClick = (ev: MouseEvent) => {
        const target = ev.target as Node | null;
        if (target && !popoverRef?.contains(target) && !props.anchorEl?.contains(target)) {
          props.onClose();
        }
      };
      const onKey = (ev: KeyboardEvent) => {
        if (ev.key === 'Escape') props.onClose();
      };
      document.addEventListener('click', onDocClick);
      document.addEventListener('keydown', onKey);
      return () => {
        document.removeEventListener('click', onDocClick);
        document.removeEventListener('keydown', onKey);
      };
    }
  );

  const estPings = createMemo(() => {
    const iv = Math.max(15, Number(intervalSec() || 240));
    const dur = Math.max(1, Number(maxMinutes() || 120));
    return Math.max(1, Math.floor((dur * 60) / iv));
  });

  const handleSave = async () => {
    const enabledAgents: AgentId[] = [];
    if (agyOn()) enabledAgents.push('agy');
    if (piOn()) enabledAgents.push('pi');
    setSaving(true);
    try {
      const ok = await props.onSave({
        keepaliveAgents: enabledAgents,
        keepaliveIntervalSeconds: Math.max(15, Math.round(Number(intervalSec() || 240))),
        keepaliveMaxDurationMinutes: Math.max(1, Math.round(Number(maxMinutes() || 120))),
      });
      if (ok) props.onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Show when={props.open}>
      <div ref={popoverRef} {...stylex.attrs(styles.popover)} role="dialog" aria-label="Settings">
        <div {...stylex.attrs(styles.title)}>Settings</div>
        <div {...stylex.attrs(styles.field)}>
          <span {...stylex.attrs(styles.label)}>Keepalive agents</span>
          <div {...stylex.attrs(styles.agentRow)}>
            <button
              {...stylex.attrs(styles.agentToggle, agyOn() && styles.agentToggleActive)}
              type="button"
              aria-pressed={agyOn() ? 'true' : 'false'}
              onClick={() => setAgyOn(!agyOn())}
            >
              agy
            </button>
            <button
              {...stylex.attrs(styles.agentToggle, piOn() && styles.agentToggleActive)}
              type="button"
              aria-pressed={piOn() ? 'true' : 'false'}
              onClick={() => setPiOn(!piOn())}
            >
              pi
            </button>
          </div>
        </div>

        <div {...stylex.attrs(styles.field)}>
          <label {...stylex.attrs(styles.label)} for="cfg-interval">
            Ping interval (s)
          </label>
          <input
            id="cfg-interval"
            {...stylex.attrs(styles.input)}
            type="number"
            min="30"
            max="1800"
            step="10"
            value={intervalSec()}
            onInput={(e) => setIntervalSec(Number(e.currentTarget.value))}
          />
          <div {...stylex.attrs(styles.presetRow)}>
            <For each={INTERVAL_PRESETS}>
              {(val) => (
                <button
                  {...stylex.attrs(styles.presetChip, intervalSec() === val && styles.presetChipActive)}
                  type="button"
                  onClick={() => setIntervalSec(val)}
                >
                  {val}s
                </button>
              )}
            </For>
          </div>
        </div>

        <div {...stylex.attrs(styles.field)}>
          <label {...stylex.attrs(styles.label)} for="cfg-duration">
            Max idle keepalive (m)
          </label>
          <input
            id="cfg-duration"
            {...stylex.attrs(styles.input)}
            type="number"
            min="5"
            max="720"
            step="5"
            value={maxMinutes()}
            onInput={(e) => setMaxMinutes(Number(e.currentTarget.value))}
          />
          <div {...stylex.attrs(styles.presetRow)}>
            <For each={DURATION_PRESETS}>
              {(val) => (
                <button
                  {...stylex.attrs(styles.presetChip, maxMinutes() === val && styles.presetChipActive)}
                  type="button"
                  onClick={() => setMaxMinutes(val)}
                >
                  {val}m
                </button>
              )}
            </For>
          </div>
        </div>

        <div {...stylex.attrs(styles.foot)}>
          <span {...stylex.attrs(styles.preview)}>≈ {estPings()} pings per session</span>
          <button
            {...stylex.attrs(styles.saveBtn)}
            type="button"
            disabled={saving()}
            onClick={() => void handleSave()}
          >
            {saving() ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </Show>
  );
}
