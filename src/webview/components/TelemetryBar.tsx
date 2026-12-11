import * as stylex from '@stylexjs/stylex';
import { createSignal, For, onCleanup, onMount, Show } from 'solid-js';
import type {
  ContextUsageState,
  KeepaliveSessionStatus,
  UsageQuotaState,
} from '../../shared/protocol';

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
  keepaliveBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    padding: '0 4px',
    margin: '0 -4px',
    borderRadius: '4px',
    whiteSpace: 'nowrap',
    cursor: 'pointer',
    color: {
      default: 'var(--vscode-descriptionForeground, #71717a)',
      ':hover': 'var(--vscode-foreground, #e4e4e7)',
    },
    backgroundColor: {
      default: 'transparent',
      ':hover': 'color-mix(in srgb, var(--vscode-foreground, #888) 8%, transparent)',
    },
  },
  keepalivePaused: {
    opacity: 0.65,
  },
  keepaliveCapped: {
    color: 'var(--vscode-editorWarning-foreground, #f59e0b)',
    fontWeight: 500,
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

function formatSecondsCountdown(targetMs: number | null, nowMs: number): string {
  if (targetMs === null) {
    return '';
  }
  const diffSec = Math.max(0, Math.ceil((targetMs - nowMs) / 1000));
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  if (mins > 0) {
    return `${mins}m${String(secs).padStart(2, '0')}s`;
  }
  return `${secs}s`;
}

function fillStyleForPercent(pct: number) {
  if (pct >= 90) return styles.fillDanger;
  if (pct >= 70) return styles.fillWarn;
  return styles.fillNormal;
}

export function TelemetryBar(props: {
  contextUsage: ContextUsageState | null;
  quota: UsageQuotaState | null;
  keepaliveStatus?: KeepaliveSessionStatus | null;
  onToggleKeepalivePause?: () => void;
}) {
  const [nowMs, setNowMs] = createSignal(Date.now());

  onMount(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 5_000);
    onCleanup(() => clearInterval(timer));
  });

  const keepaliveLabel = () => {
    const ka = props.keepaliveStatus;
    if (!ka) return '';
    const ratio = `${ka.count}/${ka.maxCount}`;
    if (ka.capped) return `! Keepalive ${ratio}`;
    if (ka.paused) return `Keepalive paused (${ratio})`;
    if (ka.sending) return `Keepalive ${ratio} · pinging…`;
    const cd = formatSecondsCountdown(ka.nextPingAt, nowMs());
    return cd ? `Keepalive ${ratio} · ${cd}` : `Keepalive ${ratio}`;
  };

  const keepaliveTitle = () => {
    const ka = props.keepaliveStatus;
    if (!ka) return '';
    const base = ka.capped
      ? `Keep-alive reached limit (${ka.count}/${ka.maxCount}, max ${ka.maxDurationMinutes}m)`
      : ka.paused
        ? `Keep-alive paused (${ka.count}/${ka.maxCount}, max ${ka.maxDurationMinutes}m). Click to resume.`
        : `Cache keep-alive active (${ka.count}/${ka.maxCount}, max ${ka.maxDurationMinutes}m). Click to pause.`;
    return ka.lastError ? `${base} · Last error: ${ka.lastError}` : base;
  };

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
  const lastCacheTokens = () =>
    props.contextUsage?.lastCacheReadTokens ?? props.contextUsage?.cacheReadTokens ?? null;
  const lastCachePct = () => props.contextUsage?.lastCacheHitPercent ?? null;
  const avgCachePct = () => props.contextUsage?.avgCacheHitPercent ?? null;
  const tokensPerSec = () => props.contextUsage?.tokensPerSecond ?? null;

  const cacheText = () => {
    const tokens = lastCacheTokens();
    const lastPct = lastCachePct();
    const avgPct = avgCachePct();
    if (tokens === null && lastPct === null) {
      return 'Cache —';
    }
    const parts: string[] = [];
    if (lastPct !== null && tokens !== null) {
      parts.push(`Cache ${lastPct}% (${formatCompactTokens(tokens)})`);
    } else if (tokens !== null) {
      parts.push(`Cache ${formatCompactTokens(tokens)}`);
    } else if (lastPct !== null) {
      parts.push(`Cache ${lastPct}%`);
    }
    if (avgPct !== null) {
      parts.push(`avg ${avgPct}%`);
    }
    return parts.join(' · ');
  };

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

        <Show when={tokensPerSec() !== null && tokensPerSec()! > 0}>
          <span {...stylex.props(styles.metric)} title="Latest turn output speed">
            ≈{tokensPerSec()} tok/s
          </span>
        </Show>

        <span {...stylex.props(styles.metric)} title="Session input, output & cache tokens">
          <span>
            In {formatCompactTokens(inTokens())} · Out {formatCompactTokens(outTokens())}
          </span>
          <span {...stylex.props(styles.divider)}>·</span>
          <span
            title={
              cacheTokens() !== null
                ? `Total cache read: ${formatCompactTokens(cacheTokens()!)}`
                : 'Cache hit rate'
            }
          >
            {cacheText()}
          </span>
        </span>

        <Show when={props.keepaliveStatus}>
          {(ka) => (
            <button
              type="button"
              title={keepaliveTitle()}
              {...stylex.props(
                styles.keepaliveBtn,
                ka().paused && styles.keepalivePaused,
                ka().capped && styles.keepaliveCapped
              )}
              onClick={() => props.onToggleKeepalivePause?.()}
            >
              {keepaliveLabel()}
            </button>
          )}
        </Show>
      </div>
    </div>
  );
}
