import * as stylex from '@stylexjs/stylex';
import { For, Show, createMemo } from 'solid-js';
import type { DashboardPayload, QuotaWindow } from '../types';
import { fmtAgo, fmtCountdown } from '../utils';

interface QuotaHeroProps {
  data: DashboardPayload | null;
  now: number;
  refreshing: boolean;
  onRefresh: () => void;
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
  stale: {
    fontSize: 12,
    color: 'var(--faint)',
    fontVariantNumeric: 'tabular-nums',
  },
  refreshBtn: {
    borderWidth: 0,
    backgroundColor: 'transparent',
    color: 'var(--accent)',
    padding: 0,
    fontSize: 12,
    cursor: 'pointer',
    ':hover': {
      textDecoration: 'underline',
    },
  },
  groups: {
    display: 'flex',
    flexDirection: 'column',
    gap: 16,
  },
  groupBlock: {
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
  },
  groupName: {
    fontSize: 12,
    fontWeight: 500,
    color: 'var(--text)',
    textTransform: 'capitalize',
  },
  winRow: {
    display: 'grid',
    gridTemplateColumns: '76px 1fr auto',
    alignItems: 'center',
    gap: 12,
  },
  remVal: {
    fontSize: 20,
    lineHeight: '24px',
    fontWeight: 600,
    color: 'var(--text)',
    fontVariantNumeric: 'tabular-nums',
    display: 'inline-flex',
    alignItems: 'baseline',
    gap: 2,
  },
  remWarn: {
    color: 'var(--warn)',
  },
  remDanger: {
    color: 'var(--danger)',
  },
  pctSym: {
    fontSize: 12,
    fontWeight: 500,
    color: 'var(--muted)',
  },
  leftWord: {
    fontSize: 11,
    fontWeight: 400,
    color: 'var(--faint)',
    marginLeft: 2,
  },
  track: {
    height: 4,
    borderRadius: 999,
    backgroundColor: 'var(--line)',
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
    borderRadius: 999,
    backgroundColor: 'var(--text)',
  },
  fillWarn: {
    backgroundColor: 'var(--warn)',
  },
  fillDanger: {
    backgroundColor: 'var(--danger)',
  },
  winLbl: {
    fontSize: 12,
    color: 'var(--muted)',
    whiteSpace: 'nowrap',
    minWidth: 40,
    textAlign: 'right',
  },
  warnGlyph: {
    color: 'var(--danger)',
    marginLeft: 4,
  },
  resetLine: {
    fontSize: 12,
    color: 'var(--faint)',
    fontVariantNumeric: 'tabular-nums',
    marginTop: -2,
  },
  empty: {
    fontSize: 12,
    color: 'var(--faint)',
  },
});

function parseTs(value: number | string | null | undefined): number {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value;
  }
  if (typeof value === 'string' && value) {
    const ms = Date.parse(value);
    if (Number.isFinite(ms)) return ms;
  }
  return 0;
}

function parseResetTs(w: QuotaWindow): number {
  return parseTs(w.resetsAt) || parseTs(w.resetAt) || parseTs(w.resetTime);
}

export function QuotaHero(props: QuotaHeroProps) {
  const quotaState = createMemo(() => {
    const quotas = props.data?.quotas ?? {};
    const groups = Object.entries(quotas)
      .filter(([, q]) => Boolean(q))
      .filter(([, q]) => (Array.isArray(q!.windows) && q!.windows!.length > 0) || Boolean(q!.error))
      .map(([key, q]) => {
        const provider = q!;
        const windows = Array.isArray(provider.windows) ? provider.windows : [];
        let tightestIdx = -1;
        let tightestLeft = 101;
        windows.forEach((w, idx) => {
          const left = Math.max(0, Math.min(100, Math.round(100 - Number(w.usedPercent || 0))));
          if (left < tightestLeft) {
            tightestLeft = left;
            tightestIdx = idx;
          }
        });
        return {
          key,
          title: provider.groupName || key,
          error: provider.error ?? null,
          checkedAt: parseTs(provider.checkedAt),
          tightestIdx,
          windows: windows.map((w) => {
            const used = Math.max(0, Math.min(100, Number(w.usedPercent || 0)));
            const left = Math.max(0, Math.min(100, Math.round(100 - used)));
            return {
              label: w.label ?? w.id ?? '',
              left,
              isDanger: left < 5,
              isWarn: left >= 5 && left < 20,
              resetTs: parseResetTs(w),
            };
          }),
        };
      });

    const latestCheckedAt = groups.reduce((acc, g) => (g.checkedAt > acc ? g.checkedAt : acc), 0);
    const isStale = latestCheckedAt > 0 && props.now - latestCheckedAt > 10 * 60_000;
    return { groups, latestCheckedAt, isStale };
  });

  return (
    <div {...stylex.props(styles.col)}>
      <div {...stylex.props(styles.header)}>
        <span {...stylex.props(styles.label)}>Quota</span>
        <Show when={quotaState().isStale}>
          <span {...stylex.props(styles.stale)}>
            Checked {fmtAgo(quotaState().latestCheckedAt, props.now)} ·{' '}
            <button
              {...stylex.props(styles.refreshBtn)}
              type="button"
              disabled={props.refreshing}
              onClick={() => props.onRefresh()}
            >
              {props.refreshing ? 'Refreshing…' : 'Refresh'}
            </button>
          </span>
        </Show>
      </div>

      <div {...stylex.props(styles.groups)}>
        <Show
          when={quotaState().groups.length > 0}
          fallback={<div {...stylex.props(styles.empty)}>No quota data yet.</div>}
        >
          <For each={quotaState().groups}>
            {(group) => (
              <div {...stylex.props(styles.groupBlock)}>
                <div {...stylex.props(styles.groupName)}>{group.title}</div>
                <Show
                  when={group.windows.length > 0}
                  fallback={
                    <div {...stylex.props(styles.empty)}>Quota unavailable — {group.error}</div>
                  }
                >
                  <For each={group.windows}>
                    {(win, idx) => (
                      <>
                        <div {...stylex.props(styles.winRow)}>
                          <div
                            {...stylex.props(
                              styles.remVal,
                              win.isWarn && styles.remWarn,
                              win.isDanger && styles.remDanger
                            )}
                          >
                            {win.left}
                            <span {...stylex.props(styles.pctSym)}>%</span>
                            <span {...stylex.props(styles.leftWord)}>left</span>
                          </div>
                          <div {...stylex.props(styles.track)}>
                            <div
                              {...stylex.props(
                                styles.fill,
                                win.isWarn && styles.fillWarn,
                                win.isDanger && styles.fillDanger
                              )}
                              style={{ width: `${win.left}%` }}
                            />
                          </div>
                          <div {...stylex.props(styles.winLbl)}>
                            {win.label}
                            <Show when={win.isDanger}>
                              <span {...stylex.props(styles.warnGlyph)} aria-label="Low quota">
                                ⚠
                              </span>
                            </Show>
                          </div>
                        </div>
                        <Show when={idx() === group.tightestIdx && win.resetTs > 0}>
                          <div {...stylex.props(styles.resetLine)}>
                            resets in {fmtCountdown(win.resetTs, props.now)}
                          </div>
                        </Show>
                      </>
                    )}
                  </For>
                </Show>
              </div>
            )}
          </For>
        </Show>
      </div>
    </div>
  );
}
