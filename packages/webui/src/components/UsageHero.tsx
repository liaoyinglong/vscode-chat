import * as stylex from '@stylexjs/stylex';
import { For, Show, createMemo, createSignal } from 'solid-js';
import type { DashboardPayload, UsageRange } from '../types';
import { RANGE_META, fmtCompact, fmtExact, fmtShortDate, fmtUsd, todayLocalKey } from '../utils';

interface UsageHeroProps {
  data: DashboardPayload | null;
  range: UsageRange;
  onRangeChange: (range: UsageRange) => void;
}

const styles = stylex.create({
  col: {
    display: 'flex',
    flexDirection: 'column',
    minWidth: 0,
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 12,
  },
  label: {
    fontSize: 12,
    lineHeight: '16px',
    fontWeight: 500,
    color: 'var(--muted)',
  },
  tabs: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 2,
    padding: 2,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    borderRadius: 6,
  },
  tab: {
    borderWidth: 0,
    backgroundColor: 'transparent',
    color: 'var(--muted)',
    fontSize: 12,
    lineHeight: '16px',
    fontWeight: 500,
    paddingBlock: 2,
    paddingInline: 8,
    borderRadius: 4,
    cursor: 'pointer',
    ':hover': {
      backgroundColor: 'var(--hover)',
      color: 'var(--text)',
    },
  },
  tabActive: {
    backgroundColor: 'var(--active)',
    color: 'var(--text)',
  },
  heroNum: {
    fontSize: 48,
    lineHeight: '52px',
    fontWeight: 600,
    letterSpacing: '-0.03em',
    color: 'var(--text)',
    fontVariantNumeric: 'tabular-nums',
  },
  heroUnit: {
    fontSize: 13,
    color: 'var(--muted)',
    marginTop: 2,
  },
  subline: {
    fontSize: 13,
    color: 'var(--muted)',
    fontVariantNumeric: 'tabular-nums',
    marginTop: 10,
  },
  sparkRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 12,
    marginTop: 16,
  },
  sparkline: {
    position: 'relative',
    display: 'inline-flex',
    alignItems: 'flex-end',
    gap: 2,
    minWidth: 84,
    height: 24,
  },
  sparkBar: {
    width: 6,
    minHeight: 2,
    borderRadius: 1.5,
    backgroundColor: 'var(--line-strong)',
    transitionProperty: 'opacity',
    transitionDuration: '120ms',
  },
  sparkBarMonth: {
    width: 4,
  },
  sparkBarToday: {
    backgroundColor: 'var(--accent)',
  },
  sparkBarFuture: {
    opacity: 0.35,
  },
  sparkTip: {
    position: 'absolute',
    bottom: 'calc(100% + 6px)',
    transform: 'translateX(-50%)',
    paddingBlock: 3,
    paddingInline: 7,
    borderRadius: 5,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    backgroundColor: 'var(--surface)',
    color: 'var(--text)',
    fontSize: 11,
    fontVariantNumeric: 'tabular-nums',
    whiteSpace: 'nowrap',
    pointerEvents: 'none',
    boxShadow: '0 2px 8px rgba(0, 0, 0, 0.1)',
  },
  delta: {
    fontSize: 12,
    color: 'var(--muted)',
    fontVariantNumeric: 'tabular-nums',
    whiteSpace: 'nowrap',
  },
});

export function UsageHero(props: UsageHeroProps) {
  const [hoverTip, setHoverTip] = createSignal<{ text: string; leftPx: number } | null>(null);

  const meta = createMemo(() => RANGE_META[props.range]);

  const usage = createMemo(() => {
    const d = props.data;
    if (!d) return { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: null, costSource: null };
    return d.periodUsage ?? d.todayUsage;
  });

  const total = createMemo(() => {
    const u = usage();
    return Number(u.inputTokens || 0) + Number(u.outputTokens || 0) + Number(u.cacheReadTokens || 0);
  });

  const subline = createMemo(() => {
    const u = usage();
    const prompt = Number(u.inputTokens || 0) + Number(u.cacheReadTokens || 0);
    const hitPct = prompt > 0 ? Math.round((Number(u.cacheReadTokens || 0) / prompt) * 100) : null;
    const parts: string[] = [];
    if (hitPct !== null) parts.push(`${hitPct}% cached`);
    parts.push(`${fmtCompact(u.inputTokens)} in`);
    parts.push(`${fmtCompact(u.outputTokens)} out`);
    if (typeof u.costUsd === 'number' && Number.isFinite(u.costUsd) && u.costUsd > 0) {
      parts.push(fmtUsd(u.costUsd, u.costSource ?? null));
    }
    return parts.join(' · ');
  });

  const series = createMemo(() => {
    const d = props.data;
    if (!d) return [];
    return Array.isArray(d.periodSeries) && d.periodSeries.length > 0
      ? d.periodSeries
      : d.usageHistory ?? [];
  });

  const maxBarTotal = createMemo(() => {
    let max = 0;
    for (const p of series()) {
      const t = Number(p.inputTokens || 0) + Number(p.outputTokens || 0) + Number(p.cacheReadTokens || 0);
      if (t > max) max = t;
    }
    return max;
  });

  const deltaText = createMemo(() => {
    const d = props.data;
    if (!d) return '';
    const prev = Number(d.previousPeriodTotal || 0);
    const label = d.previousPeriodLabel || 'vs 7-day avg';
    if (prev <= 0) return total() > 0 ? label : '';
    const pct = Math.round(((total() - prev) / prev) * 100);
    const sign = pct > 0 ? '+' : '';
    return `${sign}${pct}% ${label}`;
  });

  const todayKey = createMemo(() => todayLocalKey());

  return (
    <div {...stylex.attrs(styles.col)}>
      <div {...stylex.attrs(styles.header)}>
        <span {...stylex.attrs(styles.label)}>{meta().label}</span>
        <div {...stylex.attrs(styles.tabs)} role="tablist" aria-label="Usage period">
          <For each={['day', 'week', 'month'] as UsageRange[]}>
            {(r) => (
              <button
                {...stylex.attrs(styles.tab, props.range === r && styles.tabActive)}
                type="button"
                role="tab"
                aria-selected={props.range === r ? 'true' : 'false'}
                onClick={() => props.onRangeChange(r)}
              >
                {r === 'day' ? 'Today' : r === 'week' ? 'Week' : 'Month'}
              </button>
            )}
          </For>
        </div>
      </div>

      <div {...stylex.attrs(styles.heroNum)} title={`${fmtExact(total())} tokens`}>
        {props.data ? fmtCompact(total()) : '—'}
      </div>
      <div {...stylex.attrs(styles.heroUnit)}>tokens</div>
      <div {...stylex.attrs(styles.subline)}>{props.data ? subline() : '—'}</div>

      <div {...stylex.attrs(styles.sparkRow)}>
        <div
          {...stylex.attrs(styles.sparkline)}
          aria-label="Token usage sparkline"
          onMouseLeave={() => setHoverTip(null)}
        >
          <Show when={hoverTip()}>
            {(tip) => (
              <div
                {...stylex.attrs(styles.sparkTip)}
                role="tooltip"
                style={{ left: `${tip().leftPx}px` }}
              >
                {tip().text}
              </div>
            )}
          </Show>
          <For each={series()}>
            {(point, idx) => {
              const ptTotal = () =>
                Number(point.inputTokens || 0) +
                Number(point.outputTokens || 0) +
                Number(point.cacheReadTokens || 0);
              const pct = () => {
                const max = maxBarTotal();
                if (max <= 0 || ptTotal() <= 0) return 8;
                return Math.max(8, Math.round((ptTotal() / max) * 100));
              };
              const isToday = () => point.date === todayKey();
              const isFuture = () => point.date > todayKey();
              return (
                <div
                  {...stylex.attrs(
                    styles.sparkBar,
                    props.range === 'month' && styles.sparkBarMonth,
                    isToday() && styles.sparkBarToday,
                    isFuture() && styles.sparkBarFuture
                  )}
                  style={{ height: `${pct()}%` }}
                  aria-label={`${fmtShortDate(point.date)} · ${fmtCompact(ptTotal())}${
                    typeof point.costUsd === 'number' && point.costUsd > 0
                      ? ` · ${fmtUsd(point.costUsd, point.costSource ?? null)}`
                      : ''
                  }`}
                  onMouseEnter={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const parentRect = e.currentTarget.parentElement?.getBoundingClientRect();
                    const leftPx = parentRect
                      ? rect.left - parentRect.left + rect.width / 2
                      : idx() * 6;
                    const costSuffix =
                      typeof point.costUsd === 'number' && point.costUsd > 0
                        ? ` · ${fmtUsd(point.costUsd, point.costSource ?? null)}`
                        : '';
                    setHoverTip({
                      text: `${fmtShortDate(point.date)} · ${fmtCompact(ptTotal())}${costSuffix}`,
                      leftPx,
                    });
                  }}
                />
              );
            }}
          </For>
        </div>
        <span {...stylex.attrs(styles.delta)}>{deltaText()}</span>
      </div>
    </div>
  );
}
