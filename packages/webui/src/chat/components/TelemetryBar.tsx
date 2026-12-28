import * as stylex from '@stylexjs/stylex';
import { createEffect, createSignal, For, onSettled, Show } from 'solid-js';
import type {
  CacheDropInfo,
  ContextUsageState,
  KeepaliveSessionStatus,
  UsageQuotaState,
} from '@vscode-chat/shared/protocol';

const CACHE_DROP_RETENTION_MS = 60_000;

const RING_SIZE = 12;
const RING_STROKE = 2;
const RING_RADIUS = (RING_SIZE - RING_STROKE) / 2;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

const styles = stylex.create({
  root: {
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
    padding: '6px 4px 0 4px',
    fontSize: '11px',
    lineHeight: 1.35,
    color: 'var(--vscode-descriptionForeground, #71717a)',
    fontVariantNumeric: 'tabular-nums',
    userSelect: 'none',
  },
  row: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '6px 10px',
    minWidth: 0,
  },
  rowPrimary: {
    justifyContent: 'flex-start',
    flexWrap: 'wrap',
    gap: '4px 14px',
  },
  rowSecondary: {
    flexWrap: 'nowrap',
  },
  metricsGroup: {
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
    gap: '4px',
    whiteSpace: 'nowrap',
  },
  tokenPair: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    whiteSpace: 'nowrap',
  },
  tokenStat: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '2px',
  },
  label: {
    color: 'var(--vscode-descriptionForeground, #71717a)',
    opacity: 0.85,
  },
  value: {
    color: 'var(--vscode-foreground, #e4e4e7)',
    fontWeight: 500,
    opacity: 0.88,
  },
  valueStrong: {
    color: 'var(--vscode-foreground, #e4e4e7)',
    fontWeight: 600,
  },
  valueWarn: {
    color: 'var(--vscode-editorWarning-foreground, #f59e0b)',
    fontWeight: 600,
  },
  valueDanger: {
    color: 'var(--vscode-errorForeground, #ef4444)',
    fontWeight: 600,
  },
  meta: {
    color: 'var(--vscode-descriptionForeground, #71717a)',
    fontSize: '10.5px',
    opacity: 0.72,
  },
  ringSvg: {
    display: 'block',
    flexShrink: 0,
    transform: 'rotate(-90deg)',
  },
  ringTrack: {
    stroke: 'color-mix(in srgb, var(--vscode-foreground, #888) 16%, transparent)',
  },
  ringFillNormal: {
    stroke: 'var(--vscode-textLink-foreground, #3b82f6)',
  },
  ringFillWarn: {
    stroke: 'var(--vscode-editorWarning-foreground, #f59e0b)',
  },
  ringFillDanger: {
    stroke: 'var(--vscode-errorForeground, #ef4444)',
  },
  keepalivePill: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '5px',
    flexShrink: 0,
    height: '18px',
    padding: '0 7px',
    borderRadius: '999px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: {
      default: 'color-mix(in srgb, var(--vscode-foreground, #888) 14%, transparent)',
      ':hover': 'color-mix(in srgb, var(--vscode-foreground, #888) 28%, transparent)',
    },
    backgroundColor: {
      default: 'color-mix(in srgb, var(--vscode-foreground, #888) 5%, transparent)',
      ':hover': 'color-mix(in srgb, var(--vscode-foreground, #888) 10%, transparent)',
    },
    color: {
      default: 'var(--vscode-foreground, #e4e4e7)',
      ':hover': 'var(--vscode-foreground, #e4e4e7)',
    },
    fontSize: '10.5px',
    fontWeight: 500,
    lineHeight: 1,
    whiteSpace: 'nowrap',
    cursor: 'pointer',
    transition: 'background-color 120ms ease, border-color 120ms ease',
  },
  keepalivePaused: {
    opacity: 0.65,
  },
  keepaliveCapped: {
    color: 'var(--vscode-editorWarning-foreground, #f59e0b)',
    borderColor: 'color-mix(in srgb, var(--vscode-editorWarning-foreground, #f59e0b) 40%, transparent)',
    backgroundColor: 'color-mix(in srgb, var(--vscode-editorWarning-foreground, #f59e0b) 10%, transparent)',
  },
  statusDot: {
    width: '6px',
    height: '6px',
    borderRadius: '999px',
    flexShrink: 0,
  },
  dotActive: {
    backgroundColor: 'var(--vscode-testing-iconPassed, #10b981)',
  },
  dotPaused: {
    backgroundColor: 'var(--vscode-descriptionForeground, #71717a)',
    opacity: 0.6,
  },
  dotWarn: {
    backgroundColor: 'var(--vscode-editorWarning-foreground, #f59e0b)',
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

function ringFillStyle(pct: number) {
  if (pct >= 90) return styles.ringFillDanger;
  if (pct >= 70) return styles.ringFillWarn;
  return styles.ringFillNormal;
}

function valueStyleForPercent(pct: number) {
  if (pct >= 90) return styles.valueDanger;
  if (pct >= 70) return styles.valueWarn;
  return styles.valueStrong;
}

function RingGauge(props: { percent: number }) {
  const clamped = () => Math.max(0, Math.min(100, props.percent));
  const dashOffset = () => RING_CIRCUMFERENCE * (1 - clamped() / 100);

  return (
    <svg
      width={RING_SIZE}
      height={RING_SIZE}
      viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}
      aria-hidden="true"
      {...stylex.attrs(styles.ringSvg)}
    >
      <circle
        cx={RING_SIZE / 2}
        cy={RING_SIZE / 2}
        r={RING_RADIUS}
        fill="none"
        stroke-width={RING_STROKE}
        {...stylex.attrs(styles.ringTrack)}
      />
      <Show when={clamped() > 0}>
        <circle
          cx={RING_SIZE / 2}
          cy={RING_SIZE / 2}
          r={RING_RADIUS}
          fill="none"
          stroke-width={RING_STROKE}
          stroke-linecap="round"
          stroke-dasharray={`${RING_CIRCUMFERENCE}`}
          stroke-dashoffset={`${dashOffset()}`}
          {...stylex.attrs(ringFillStyle(clamped()))}
        />
      </Show>
    </svg>
  );
}

export function TelemetryBar(props: {
  contextUsage: ContextUsageState | null;
  quota: UsageQuotaState | null;
  keepaliveStatus?: KeepaliveSessionStatus | null;
  onToggleKeepalivePause?: () => void;
}) {
  const [nowMs, setNowMs] = createSignal(Date.now());
  const [retainedDrop, setRetainedDrop] = createSignal<CacheDropInfo | null>(null);
  let dropTimer: ReturnType<typeof setTimeout> | undefined;
  let prevInputTokens: number | null = null;

  const clearRetainedDrop = () => {
    if (dropTimer !== undefined) {
      clearTimeout(dropTimer);
      dropTimer = undefined;
    }
    setRetainedDrop(null);
  };

  createEffect(
    () => props.contextUsage,
    (usage) => {
      if (!usage) {
        prevInputTokens = null;
        clearRetainedDrop();
        return;
      }
      // Cumulative inputTokens decreases when switching to another session.
      if (prevInputTokens !== null && usage.inputTokens < prevInputTokens) {
        clearRetainedDrop();
      }
      prevInputTokens = usage.inputTokens;

      const incoming = usage.lastCacheDrop ?? null;
      if (incoming) {
        setRetainedDrop(incoming);
        if (dropTimer !== undefined) {
          clearTimeout(dropTimer);
        }
        dropTimer = setTimeout(() => {
          dropTimer = undefined;
          setRetainedDrop(null);
        }, CACHE_DROP_RETENTION_MS);
      }
    }
  );

  onSettled(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1_000);
    return () => {
      clearInterval(timer);
      clearRetainedDrop();
    };
  });

  const keepaliveLabel = () => {
    const ka = props.keepaliveStatus;
    if (!ka) return '';
    if (ka.capped) return `${ka.count}/${ka.maxCount}`;
    if (ka.paused) return 'paused';
    if (ka.sending) return 'pinging…';
    const cd = formatSecondsCountdown(ka.nextPingAt, nowMs());
    return cd || `${ka.count}/${ka.maxCount}`;
  };

  const keepaliveDotStyle = () => {
    const ka = props.keepaliveStatus;
    if (!ka) return styles.dotPaused;
    if (ka.capped || ka.sending) return styles.dotWarn;
    if (ka.paused) return styles.dotPaused;
    return styles.dotActive;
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
  const lastCacheDrop = () => props.contextUsage?.lastCacheDrop ?? retainedDrop();
  const tokensPerSec = () => props.contextUsage?.tokensPerSecond ?? null;

  const cacheDropStyle = () => {
    const drop = lastCacheDrop();
    if (!drop) return styles.value;
    return drop.severity === 'danger' ? styles.valueDanger : styles.valueWarn;
  };

  const cacheTitle = () => {
    const parts: string[] = [];
    const drop = lastCacheDrop();
    if (drop) {
      parts.push(
        `Cache drop: ${drop.prevHitPercent}% → ${drop.hitPercent}% (${formatCompactTokens(drop.missedTokens)} uncached / ${formatCompactTokens(drop.promptTokens)} prompt)`
      );
    }
    const lastPct = lastCachePct();
    const lastTok = lastCacheTokens();
    const totalTok = cacheTokens();
    const avgPct = avgCachePct();
    if (lastPct !== null) parts.push(`Latest hit: ${lastPct}%`);
    if (lastTok !== null) parts.push(`Latest read: ${formatCompactTokens(lastTok)}`);
    if (avgPct !== null) parts.push(`Session avg: ${avgPct}%`);
    if (totalTok !== null) parts.push(`Total read: ${formatCompactTokens(totalTok)}`);
    return parts.length > 0 ? parts.join(' · ') : 'Cache hit rate';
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
    <div {...stylex.attrs(styles.root)}>
      <div {...stylex.attrs(styles.row, styles.rowPrimary)}>
        <span
          {...stylex.attrs(styles.metric)}
          title={`Context window: ${formatCompactTokens(ctxUsed())} / ${formatCompactTokens(ctxWindow())} (${ctxPercent()}%)`}
        >
          <RingGauge percent={ctxPercent()} />
          <span {...stylex.attrs(styles.label)}>Ctx</span>
          <span {...stylex.attrs(valueStyleForPercent(ctxPercent()))}>{ctxPercent()}%</span>
          <span {...stylex.attrs(styles.meta)}>
            {formatCompactTokens(ctxUsed())}/{formatCompactTokens(ctxWindow())}
          </span>
        </span>

        <For each={quotaWindows()}>
          {(win) => {
            const countdown = () => formatResetCountdown(win.resetsAt, nowMs());
            return (
              <span
                {...stylex.attrs(styles.metric)}
                title={
                  props.quota?.groupName
                    ? `${props.quota.groupName} · ${win.label}`
                    : win.label
                }
              >
                <RingGauge percent={win.usedPercent} />
                <span {...stylex.attrs(styles.label)}>{win.label}</span>
                <span {...stylex.attrs(valueStyleForPercent(win.usedPercent))}>
                  {win.usedPercent}%
                </span>
                <Show when={countdown()}>
                  <span {...stylex.attrs(styles.meta)}>{countdown()}</span>
                </Show>
              </span>
            );
          }}
        </For>
      </div>

      <div {...stylex.attrs(styles.row, styles.rowSecondary)}>
        <div {...stylex.attrs(styles.metricsGroup)}>
          <span {...stylex.attrs(styles.tokenPair)} title="Session uncached input / output tokens">
            <span {...stylex.attrs(styles.tokenStat)}>
              <span {...stylex.attrs(styles.label)}>↑</span>
              <span {...stylex.attrs(styles.value)}>{formatCompactTokens(inTokens())}</span>
            </span>
            <span {...stylex.attrs(styles.tokenStat)}>
              <span {...stylex.attrs(styles.label)}>↓</span>
              <span {...stylex.attrs(styles.value)}>{formatCompactTokens(outTokens())}</span>
            </span>
          </span>

          <Show when={lastCachePct() !== null || lastCacheTokens() !== null}>
            <span
              {...stylex.attrs(styles.metric)}
              title={cacheTitle()}
              data-cache-drop={lastCacheDrop()?.severity ?? undefined}
            >
              <span {...stylex.attrs(lastCacheDrop() ? cacheDropStyle() : styles.label)}>
                {lastCacheDrop() ? '⚠ ⚡' : '⚡'}
              </span>
              <Show when={lastCachePct() !== null}>
                <span {...stylex.attrs(cacheDropStyle())}>{lastCachePct()}%</span>
              </Show>
              <Show when={lastCacheTokens() !== null}>
                <span {...stylex.attrs(styles.meta)}>
                  {formatCompactTokens(lastCacheTokens()!)}
                </span>
              </Show>
              <Show when={avgCachePct() !== null && avgCachePct() !== lastCachePct()}>
                <span {...stylex.attrs(styles.meta)}>avg {avgCachePct()}%</span>
              </Show>
            </span>
          </Show>

          <Show when={tokensPerSec() !== null && tokensPerSec()! > 0}>
            <span {...stylex.attrs(styles.metric)} title="Latest turn output speed">
              <span {...stylex.attrs(styles.value)}>{tokensPerSec()}</span>
              <span {...stylex.attrs(styles.meta)}>t/s</span>
            </span>
          </Show>
        </div>

        <Show when={props.keepaliveStatus}>
          {(ka) => (
            <button
              type="button"
              title={keepaliveTitle()}
              {...stylex.attrs(
                styles.keepalivePill,
                ka().paused && styles.keepalivePaused,
                ka().capped && styles.keepaliveCapped
              )}
              onClick={() => props.onToggleKeepalivePause?.()}
            >
              <span {...stylex.attrs(styles.statusDot, keepaliveDotStyle())} />
              <span>{keepaliveLabel()}</span>
            </button>
          )}
        </Show>
      </div>
    </div>
  );
}
