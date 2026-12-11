import * as stylex from '@stylexjs/stylex';
import { createSignal, For, onCleanup, onMount, Show } from 'solid-js';
import type { ContextUsageState, UsageQuotaState } from '../../shared/protocol';
import { RefreshIcon } from './Icons';

const styles = stylex.create({
  root: {
    display: 'flex',
    flexWrap: 'nowrap',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: '4px 8px',
    padding: '4px 4px 0 4px',
    fontSize: '11px',
    lineHeight: 1.4,
    color: 'var(--vscode-descriptionForeground, #71717a)',
    fontVariantNumeric: 'tabular-nums',
    userSelect: 'none',
  },
  group: {
    display: 'flex',
    flex: 1,
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '3px 10px',
    minWidth: 0,
  },
  metric: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '5px',
    whiteSpace: 'nowrap',
  },
  divider: {
    opacity: 0.45,
  },
  miniTrack: {
    width: '22px',
    height: '3px',
    borderRadius: '999px',
    backgroundColor: 'var(--vscode-panel-border, rgba(128, 128, 128, 0.24))',
    overflow: 'hidden',
    display: 'inline-block',
  },
  miniFill: {
    height: '100%',
    borderRadius: '999px',
    transition: 'width 200ms ease',
  },
  fillNormal: {
    backgroundColor: 'var(--vscode-textLink-foreground, #3b82f6)',
  },
  fillWarn: {
    backgroundColor: 'var(--vscode-editorWarning-foreground, #f59e0b)',
  },
  fillDanger: {
    backgroundColor: 'var(--vscode-errorForeground, #ef4444)',
  },
  quotaTime: {
    opacity: 0.78,
  },
  refreshBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    borderWidth: 0,
    borderStyle: 'none',
    backgroundColor: {
      default: 'transparent',
      ':hover': 'rgba(128, 128, 128, 0.12)',
    },
    color: {
      default: 'var(--vscode-descriptionForeground, #71717a)',
      ':hover': 'var(--vscode-foreground, #e4e4e7)',
    },
    cursor: 'pointer',
    padding: '3px',
    borderRadius: '6px',
    transition: 'background-color 120ms ease, color 120ms ease',
  },
});

function formatCompactTokens(value: number): string {
  if (!Number.isFinite(value) || value <= 0) {
    return '0';
  }
  if (value >= 1_000_000) {
    const m = value / 1_000_000;
    return Number.isInteger(m) ? `${m}M` : `${m.toFixed(1)}M`;
  }
  if (value >= 1_000) {
    const k = value / 1_000;
    return k >= 100 ? `${Math.round(k)}k` : `${k.toFixed(1)}k`;
  }
  return String(Math.round(value));
}

function formatResetCountdown(iso: string | undefined, nowMs: number): string {
  if (!iso) {
    return '';
  }
  const target = Date.parse(iso);
  if (!Number.isFinite(target)) {
    return '';
  }
  const diffMs = Math.max(0, target - nowMs);
  const totalMins = Math.floor(diffMs / 60_000);
  if (totalMins < 60) {
    return `${totalMins}m`;
  }
  const totalHours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (totalHours >= 24) {
    const days = Math.floor(totalHours / 24);
    const hours = totalHours % 24;
    return hours > 0 ? `${days}d${hours}h` : `${days}d`;
  }
  return mins > 0 ? `${totalHours}h${mins}m` : `${totalHours}h`;
}

function fillStyleForPercent(pct: number) {
  if (pct >= 90) return styles.fillDanger;
  if (pct >= 70) return styles.fillWarn;
  return styles.fillNormal;
}

export function TelemetryBar(props: {
  contextUsage: ContextUsageState | null;
  quota: UsageQuotaState | null;
  onRefresh: () => void;
}) {
  const [nowMs, setNowMs] = createSignal(Date.now());

  onMount(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 30_000);
    onCleanup(() => clearInterval(timer));
  });

  const ctxUsed = () => props.contextUsage?.usedTokens ?? 0;
  const ctxWindow = () => props.contextUsage?.contextWindow ?? 1_000_000;
  const ctxPercent = () => {
    const win = ctxWindow();
    if (win <= 0) return 0;
    return Math.min(100, Math.round((ctxUsed() / win) * 100));
  };

  const inTokens = () => props.contextUsage?.inputTokens ?? 0;
  const outTokens = () => props.contextUsage?.outputTokens ?? 0;
  const cacheTokens = () => props.contextUsage?.cacheReadTokens ?? null;

  const fallbackWindows = [
    { id: '5h', label: '5h', usedPercent: 0, resetsAt: undefined },
    { id: 'weekly', label: 'Wek', usedPercent: 0, resetsAt: undefined },
  ];

  const quotaWindows = () =>
    props.quota?.windows && props.quota.windows.length > 0
      ? props.quota.windows
      : fallbackWindows;

  return (
    <div {...stylex.props(styles.root)}>
      <div {...stylex.props(styles.group)}>
        <span {...stylex.props(styles.metric)} title="Context window usage">
          <span>
            Ctx {ctxPercent()}% {formatCompactTokens(ctxUsed())}/
            {formatCompactTokens(ctxWindow())}
          </span>
          <span {...stylex.props(styles.miniTrack)}>
            <span
              {...stylex.props(styles.miniFill, fillStyleForPercent(ctxPercent()))}
              style={{ width: `${ctxPercent()}%` }}
            />
          </span>
        </span>

        <For each={quotaWindows()}>
          {(win) => {
            const countdown = () => formatResetCountdown(win.resetsAt, nowMs());
            return (
              <span
                {...stylex.props(styles.metric)}
                title={
                  props.quota?.groupName
                    ? `${props.quota.groupName} · ${win.label}`
                    : win.label
                }
              >
                <span>
                  {win.label} {win.usedPercent}%
                </span>
                <Show when={countdown()}>
                  <span {...stylex.props(styles.quotaTime)}>({countdown()})</span>
                </Show>
                <span {...stylex.props(styles.miniTrack)}>
                  <span
                    {...stylex.props(styles.miniFill, fillStyleForPercent(win.usedPercent))}
                    style={{ width: `${win.usedPercent}%` }}
                  />
                </span>
              </span>
            );
          }}
        </For>

        <span {...stylex.props(styles.metric)} title="Session input, output & cache tokens">
          <span>
            In {formatCompactTokens(inTokens())} · Out {formatCompactTokens(outTokens())}
          </span>
          <span {...stylex.props(styles.divider)}>·</span>
          <span>Cache {cacheTokens() !== null ? formatCompactTokens(cacheTokens()!) : '—'}</span>
        </span>
      </div>

      <button
        type="button"
        title="Refresh quota"
        aria-label="Refresh quota"
        {...stylex.props(styles.refreshBtn)}
        onClick={() => props.onRefresh()}
      >
        <RefreshIcon size={12} />
      </button>
    </div>
  );
}
