import * as stylex from '@stylexjs/stylex';
import { useNavigate } from '@solidjs/router';
import { For, Show, createEffect, createMemo, createSignal, onCleanup } from 'solid-js';
import type { ArchivedSession, DashboardSession, UsageRange } from '../types';
import {
  RANGE_META,
  archivedTotal,
  basename,
  buildVscodeOpenUrl,
  fmtCompact,
  fmtCountdown,
  fmtExact,
  fmtSessionDuration,
  fmtTime,
  fmtUsd,
  focusSessionInVsCode,
  getItemUsage,
  getReplyStateMeta,
  getSessionState,
  isNeedsAttention,
  sessionCompositeKey,
} from '../utils';

interface SessionsSectionProps {
  sessions: DashboardSession[];
  archivedSessions: ArchivedSession[];
  range: UsageRange;
  now: number;
  selectedKey: string | null;
  onSelectSession: (key: string) => void;
  onToggleKeepalive: (s: DashboardSession, nextEnabled: boolean) => Promise<void>;
  onBulkToggle: (enabled: boolean) => Promise<void>;
}

const pulseKeyframes = stylex.keyframes({
  '0%, 100%': { opacity: 1 },
  '50%': { opacity: 0.35 },
});

const styles = stylex.create({
  section: {
    display: 'flex',
    flexDirection: 'column',
  },
  head: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: 12,
  },
  headLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
  },
  title: {
    fontSize: 12,
    lineHeight: '16px',
    fontWeight: 500,
    color: 'var(--muted)',
  },
  count: {
    fontSize: 12,
    color: 'var(--faint)',
    fontVariantNumeric: 'tabular-nums',
  },
  headRight: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
  },
  searchInput: {
    width: 180,
    height: 28,
    paddingInline: 10,
    borderRadius: 6,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    backgroundColor: 'transparent',
    color: 'var(--text)',
    fontSize: 12,
    outline: 'none',
    ':focus': {
      borderColor: 'var(--accent)',
    },
  },
  menuAnchor: {
    position: 'relative',
  },
  iconBtn: {
    width: 28,
    height: 28,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 6,
    borderWidth: 0,
    backgroundColor: 'transparent',
    color: 'var(--muted)',
    cursor: 'pointer',
    ':hover': {
      backgroundColor: 'var(--hover)',
      color: 'var(--text)',
    },
  },
  menuPopover: {
    position: 'absolute',
    top: 'calc(100% + 6px)',
    right: 0,
    minWidth: 148,
    padding: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    backgroundColor: 'var(--surface)',
    boxShadow: '0 8px 24px rgba(0, 0, 0, 0.14)',
    zIndex: 30,
    display: 'flex',
    flexDirection: 'column',
  },
  menuItem: {
    textAlign: 'left',
    paddingBlock: 6,
    paddingInline: 10,
    borderRadius: 5,
    borderWidth: 0,
    backgroundColor: 'transparent',
    color: 'var(--text)',
    fontSize: 12,
    cursor: 'pointer',
    ':hover': {
      backgroundColor: 'var(--hover)',
    },
  },
  menuItemDanger: {
    color: 'var(--danger)',
  },
  list: {
    display: 'flex',
    flexDirection: 'column',
  },
  emptyLine: {
    paddingBlock: 20,
    fontSize: 13,
    color: 'var(--faint)',
    borderTopWidth: 1,
    borderTopStyle: 'solid',
    borderTopColor: 'var(--line)',
  },
  attentionGroup: {
    marginBottom: 12,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--accent) 30%, var(--line))',
    borderRadius: 8,
    overflow: 'hidden',
  },
  attentionHeader: {
    paddingBlock: 6,
    paddingInline: 12,
    fontSize: 11,
    lineHeight: '16px',
    fontWeight: 600,
    color: 'var(--text)',
    backgroundColor: 'color-mix(in srgb, var(--accent) 8%, transparent)',
    borderBottomWidth: 1,
    borderBottomStyle: 'solid',
    borderBottomColor: 'color-mix(in srgb, var(--accent) 20%, var(--line))',
  },
  row: {
    display: 'grid',
    gridTemplateColumns: {
      default: '14px minmax(0, 1fr) auto 64px 36px',
      '@media (max-width: 720px)': '14px minmax(0, 1fr) auto',
    },
    alignItems: 'center',
    columnGap: {
      default: 12,
      '@media (max-width: 720px)': 10,
    },
    rowGap: {
      default: 2,
      '@media (max-width: 720px)': 6,
    },
    paddingBlock: 10,
    paddingInline: 10,
    borderBottomWidth: 1,
    borderBottomStyle: 'solid',
    borderBottomColor: 'var(--line)',
    cursor: 'pointer',
    ':hover': {
      backgroundColor: 'var(--hover)',
    },
  },
  rowFirst: {
    borderTopWidth: 1,
    borderTopStyle: 'solid',
    borderTopColor: 'var(--line)',
  },
  rowInGroupFirst: {
    borderTopWidth: 0,
  },
  rowSelected: {
    backgroundColor: 'var(--active)',
  },
  rowAttention: {
    boxShadow: 'inset 2px 0 0 var(--accent)',
    backgroundColor: 'color-mix(in srgb, var(--accent) 5%, transparent)',
  },
  glyphWrap: {
    width: 12,
    height: 20,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  glyphDot: {
    width: 8,
    height: 8,
    borderRadius: 999,
    backgroundColor: 'var(--accent)',
  },
  glyphRing: {
    width: 8,
    height: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--faint)',
    backgroundColor: 'transparent',
  },
  glyphHalf: {
    width: 8,
    height: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--warn)',
    backgroundImage: 'linear-gradient(90deg, var(--warn) 50%, transparent 50%)',
  },
  glyphErr: {
    fontSize: 12,
    fontWeight: 600,
    lineHeight: 1,
    color: 'var(--danger)',
  },
  rowTitle: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    minWidth: 0,
    overflow: 'hidden',
    '@media (max-width: 720px)': {
      gridColumn: 2,
      gridRow: 1,
    },
  },
  rowTitleText: {
    fontSize: 13,
    lineHeight: '20px',
    fontWeight: 500,
    color: 'var(--text)',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    minWidth: 0,
  },
  badge: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 5,
    flexShrink: 0,
    paddingBlock: 1,
    paddingInline: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    fontSize: 11,
    lineHeight: '16px',
    fontWeight: 500,
    color: 'var(--muted)',
  },
  badgeResponding: {
    color: 'var(--text)',
  },
  badgeUnread: {
    color: 'var(--text)',
    borderColor: 'color-mix(in srgb, var(--accent) 45%, transparent)',
    backgroundColor: 'color-mix(in srgb, var(--accent) 12%, transparent)',
  },
  badgeError: {
    color: 'var(--danger)',
    borderColor: 'color-mix(in srgb, var(--danger) 35%, transparent)',
  },
  badgeDot: {
    width: 6,
    height: 6,
    borderRadius: '50%',
    backgroundColor: 'var(--faint)',
    flexShrink: 0,
  },
  badgeDotPulse: {
    backgroundColor: 'var(--accent)',
    animationName: pulseKeyframes,
    animationDuration: '1.4s',
    animationTimingFunction: 'ease-in-out',
    animationIterationCount: 'infinite',
  },
  badgeDotAccent: {
    backgroundColor: 'var(--accent)',
  },
  badgeDotDanger: {
    backgroundColor: 'var(--danger)',
  },
  rowMeta: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 8,
    fontSize: 12,
    lineHeight: '16px',
    color: 'var(--muted)',
    whiteSpace: 'nowrap',
    minWidth: 0,
    '@media (max-width: 720px)': {
      gridColumn: 2,
      gridRow: 2,
      flexWrap: 'wrap',
      rowGap: 4,
      whiteSpace: 'normal',
    },
  },
  openLink: {
    color: 'var(--muted)',
    textDecoration: 'none',
    fontSize: 12,
    lineHeight: '16px',
    paddingBlock: 1,
    paddingInline: 6,
    borderRadius: 4,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    ':hover': {
      color: 'var(--text)',
      backgroundColor: 'var(--hover)',
      borderColor: 'var(--line-strong)',
    },
  },
  rowTok: {
    fontSize: 13,
    lineHeight: '20px',
    color: 'var(--text)',
    textAlign: 'right',
    fontVariantNumeric: 'tabular-nums',
    whiteSpace: 'nowrap',
    '@media (max-width: 720px)': {
      gridColumn: 3,
      gridRow: 2,
      justifySelf: 'end',
      fontSize: 12,
      color: 'var(--muted)',
    },
  },
  rowTokEmpty: {
    color: 'var(--faint)',
  },
  switchBtn: {
    position: 'relative',
    width: 32,
    height: 18,
    padding: 0,
    borderRadius: 999,
    borderWidth: 0,
    backgroundColor: 'var(--line-strong)',
    cursor: 'pointer',
    flexShrink: 0,
    transitionProperty: 'background-color',
    transitionDuration: '140ms',
    '@media (max-width: 720px)': {
      gridColumn: 3,
      gridRow: 1,
      justifySelf: 'end',
    },
  },
  switchOn: {
    backgroundColor: 'var(--accent)',
  },
  switchKnob: {
    position: 'absolute',
    top: 2,
    left: 2,
    width: 14,
    height: 14,
    borderRadius: '50%',
    backgroundColor: '#FFFFFF',
    transitionProperty: 'transform',
    transitionDuration: '140ms',
  },
  switchKnobOn: {
    transform: 'translateX(14px)',
  },
  rowMetrics: {
    gridColumn: '2 / -1',
    fontSize: 12,
    lineHeight: '16px',
    color: 'var(--muted)',
    fontVariantNumeric: 'tabular-nums',
  },
  archiveWrap: {
    marginTop: 12,
  },
  archiveFold: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    paddingBlock: 4,
    paddingInline: 2,
    borderWidth: 0,
    backgroundColor: 'transparent',
    color: 'var(--muted)',
    fontSize: 12,
    cursor: 'pointer',
    fontVariantNumeric: 'tabular-nums',
    ':hover': {
      color: 'var(--text)',
    },
  },
  archiveBody: {
    marginTop: 6,
    borderTopWidth: 1,
    borderTopStyle: 'solid',
    borderTopColor: 'var(--line)',
  },
  archiveItem: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr) auto 64px',
    alignItems: 'center',
    columnGap: 12,
    rowGap: 2,
    paddingBlock: 8,
    paddingInline: 10,
    borderBottomWidth: 1,
    borderBottomStyle: 'solid',
    borderBottomColor: 'var(--line)',
  },
  archiveTitle: {
    fontSize: 12,
    color: 'var(--muted)',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  archiveMeta: {
    fontSize: 12,
    color: 'var(--faint)',
    whiteSpace: 'nowrap',
  },
  archiveTok: {
    fontSize: 12,
    color: 'var(--muted)',
    textAlign: 'right',
    fontVariantNumeric: 'tabular-nums',
  },
  archiveMetrics: {
    gridColumn: '1 / -1',
    fontSize: 11,
    color: 'var(--faint)',
    fontVariantNumeric: 'tabular-nums',
  },
});

function SessionGlyph(props: { cls: string }) {
  return (
    <span {...stylex.props(styles.glyphWrap)}>
      <Show
        when={props.cls === 'error'}
        fallback={
          <Show
            when={props.cls === 'capped' || props.cls === 'warn'}
            fallback={
              <Show
                when={props.cls === 'active' || props.cls === 'pinging'}
                fallback={<span {...stylex.props(styles.glyphRing)} />}
              >
                <span {...stylex.props(styles.glyphDot)} />
              </Show>
            }
          >
            <span {...stylex.props(styles.glyphHalf)} />
          </Show>
        }
      >
        <span {...stylex.props(styles.glyphErr)}>!</span>
      </Show>
    </span>
  );
}

export function SessionsSection(props: SessionsSectionProps) {
  const navigate = useNavigate();
  const [search, setSearch] = createSignal('');
  const [menuOpen, setMenuOpen] = createSignal(false);
  const [archiveOpen, setArchiveOpen] = createSignal(false);
  const [pendingToggleKey, setPendingToggleKey] = createSignal<string | null>(null);
  const [isDesktop, setIsDesktop] = createSignal(
    typeof window !== 'undefined' &&
      Boolean(window.matchMedia?.('(hover: hover) and (pointer: fine) and (min-width: 721px)').matches)
  );
  createEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(hover: hover) and (pointer: fine) and (min-width: 721px)');
    const onChange = (ev: MediaQueryListEvent) => setIsDesktop(ev.matches);
    setIsDesktop(mq.matches);
    mq.addEventListener('change', onChange);
    onCleanup(() => mq.removeEventListener('change', onChange));
  });

  let menuRef: HTMLDivElement | undefined;
  let menuBtnRef: HTMLButtonElement | undefined;

  createEffect(() => {
    if (!menuOpen()) return;
    const onDocClick = (ev: MouseEvent) => {
      const target = ev.target as Node | null;
      if (target && !menuRef?.contains(target) && !menuBtnRef?.contains(target)) {
        setMenuOpen(false);
      }
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setMenuOpen(false);
        menuBtnRef?.focus();
      }
    };
    document.addEventListener('click', onDocClick);
    document.addEventListener('keydown', onKey);
    onCleanup(() => {
      document.removeEventListener('click', onDocClick);
      document.removeEventListener('keydown', onKey);
    });
  });

  const sorted = createMemo(() => {
    const q = props.sessions.length > 6 ? search().trim().toLowerCase() : '';
    const filtered = q
      ? props.sessions.filter((s) =>
          [s.title, s.workspaceKey, s.agentId, s.sessionId, s.modelName, s.modelId]
            .join(' ')
            .toLowerCase()
            .includes(q)
        )
      : props.sessions;

    return filtered.slice().sort((a, b) => {
      const pa = getItemUsage(a);
      const pb = getItemUsage(b);
      const ua = pa.inputTokens + pa.outputTokens + pa.cacheReadTokens;
      const ub = pb.inputTokens + pb.outputTokens + pb.cacheReadTokens;
      if (ub !== ua) return ub - ua;
      return getSessionState(a).rank - getSessionState(b).rank;
    });
  });

  const waiting = createMemo(() => sorted().filter(isNeedsAttention));
  const rest = createMemo(() => sorted().filter((s) => !isNeedsAttention(s)));

  const sortedArchived = createMemo(() =>
    props.archivedSessions.slice().sort((a, b) => archivedTotal(b) - archivedTotal(a))
  );

  const archiveTotalTokens = createMemo(() =>
    sortedArchived().reduce((sum, item) => sum + archivedTotal(item), 0)
  );

  const renderRow = (s: DashboardSession, isFirst: boolean, inGroup = false) => {
    const key = sessionCompositeKey(s);
    const st = getSessionState(s);
    const reply = getReplyStateMeta(s);
    const su = getItemUsage(s);
    const cacheTok = Number(su.cacheReadTokens || 0);
    const inTok = Number(su.inputTokens || 0);
    const outTok = Number(su.outputTokens || 0);
    const totalTok = cacheTok + inTok + outTok;
    const promptTok = cacheTok + inTok;
    const hitPct = promptTok > 0 ? Math.round((cacheTok / promptTok) * 100) : null;
    const unreadCount = Number(s.unreadCount || 0);
    const attention = isNeedsAttention(s);

    const tipParts = [st.text];
    if (reply.state !== 'idle') {
      tipParts.push(reply.detail ? `${reply.text}: ${reply.detail}` : reply.text);
    }
    if (st.tip) tipParts.push(st.tip);
    if (s.nextPingAt) tipParts.push(`next ping in ${fmtCountdown(s.nextPingAt, props.now)}`);

    const metrics: string[] = [];
    const modelLabel = s.modelName || s.modelId;
    if (modelLabel) {
      metrics.push(modelLabel);
    }
    if (s.costUsd != null) {
      metrics.push(fmtUsd(s.costUsd, s.costSource));
    } else if (totalTok > 0) {
      metrics.push('—');
    }
    if (s.estimatedCacheSavedUsd != null && s.estimatedCacheSavedUsd >= 0.01) {
      metrics.push(`saved ${fmtUsd(s.estimatedCacheSavedUsd, 'estimated')}`);
    }
    if (totalTok > 0) {
      if (hitPct !== null) metrics.push(`${hitPct}% cached`);
      metrics.push(`${fmtCompact(cacheTok)} cache`);
      metrics.push(`${fmtCompact(inTok)} in`);
      metrics.push(`${fmtCompact(outTok)} out`);
    }
    if (s.contextUsage && s.contextUsage.contextWindow > 0) {
      metrics.push(`ctx ${Math.round(Number(s.contextUsage.usedPercent || 0))}%`);
    }
    if (s.contextUsage && s.contextUsage.tokensPerSecond != null) {
      metrics.push(`${s.contextUsage.tokensPerSecond.toFixed(1)} tok/s`);
    }
    if (s.createdAt) {
      metrics.push(fmtSessionDuration(s.createdAt, props.now));
    }

    return (
      <div
        {...stylex.props(
          styles.row,
          isFirst && !inGroup && styles.rowFirst,
          isFirst && inGroup && styles.rowInGroupFirst,
          props.selectedKey === key && styles.rowSelected,
          attention && styles.rowAttention
        )}
        title={tipParts.join(' · ')}
        onClick={() => props.onSelectSession(key)}
      >
        <SessionGlyph cls={st.cls} />
        <span {...stylex.props(styles.rowTitle)}>
          <span {...stylex.props(styles.rowTitleText)}>{s.title || 'Untitled session'}</span>
          <Show
            when={reply.state !== 'idle'}
            fallback={
              <Show when={unreadCount > 0}>
                <span
                  {...stylex.props(styles.badge, styles.badgeUnread)}
                  title="Reply finished while panel was hidden"
                >
                  <span {...stylex.props(styles.badgeDot, styles.badgeDotAccent)} />
                  {unreadCount > 1 ? `Unread ${unreadCount}` : 'Unread'}
                </span>
              </Show>
            }
          >
            <span
              {...stylex.props(
                styles.badge,
                reply.cls === 'responding' && styles.badgeResponding,
                reply.cls === 'error' && styles.badgeError
              )}
              title={reply.detail || reply.text}
            >
              <span
                {...stylex.props(
                  styles.badgeDot,
                  reply.cls === 'responding' && styles.badgeDotPulse,
                  reply.cls === 'error' && styles.badgeDotDanger
                )}
              />
              {reply.text}
            </span>
          </Show>
        </span>
        <span {...stylex.props(styles.rowMeta)}>
          <span>
            {basename(s.workspaceKey)} · {s.agentId}
          </span>
          <a
            {...stylex.props(styles.openLink)}
            href={
              isDesktop()
                ? buildVscodeOpenUrl(s)
                : `/dashboard/chats?workspace=${encodeURIComponent(s.workspaceKey)}&agentId=${encodeURIComponent(s.agentId)}&sessionId=${encodeURIComponent(s.sessionId)}`
            }
            aria-label={isDesktop() ? 'Open in VS Code' : 'Open chat'}
            title={isDesktop() ? 'Open in VS Code' : 'Open chat'}
            onClick={(ev) => {
              ev.preventDefault();
              ev.stopPropagation();
              if (isDesktop()) {
                focusSessionInVsCode(s);
              } else {
                navigate(
                  `/chats?workspace=${encodeURIComponent(s.workspaceKey)}&agentId=${encodeURIComponent(s.agentId)}&sessionId=${encodeURIComponent(s.sessionId)}`
                );
              }
            }}
          >
            Open
          </a>
        </span>
        <span {...stylex.props(styles.rowTok, totalTok === 0 && styles.rowTokEmpty)}>
          {totalTok > 0 ? fmtCompact(totalTok) : '—'}
        </span>
        <button
          type="button"
          role="switch"
          {...stylex.props(styles.switchBtn, s.keepaliveEnabled && styles.switchOn)}
          aria-checked={s.keepaliveEnabled}
          aria-label="Toggle keepalive"
          disabled={pendingToggleKey() === key}
          onClick={(ev) => {
            ev.stopPropagation();
            const next = !s.keepaliveEnabled;
            setPendingToggleKey(key);
            void props.onToggleKeepalive(s, next).finally(() => setPendingToggleKey(null));
          }}
        >
          <span {...stylex.props(styles.switchKnob, s.keepaliveEnabled && styles.switchKnobOn)} />
        </button>
        <Show when={metrics.length > 0}>
          <div {...stylex.props(styles.rowMetrics)}>{metrics.join(' · ')}</div>
        </Show>
      </div>
    );
  };

  return (
    <section {...stylex.props(styles.section)} aria-label="Sessions">
      <div {...stylex.props(styles.head)}>
        <div {...stylex.props(styles.headLeft)}>
          <h2 {...stylex.props(styles.title)}>Sessions</h2>
          <span {...stylex.props(styles.count)}>{props.sessions.length}</span>
        </div>
        <div {...stylex.props(styles.headRight)}>
          <Show when={props.sessions.length > 6}>
            <input
              {...stylex.props(styles.searchInput)}
              type="search"
              placeholder="Search…"
              aria-label="Search sessions"
              value={search()}
              onInput={(e) => setSearch(e.currentTarget.value)}
            />
          </Show>
          <div {...stylex.props(styles.menuAnchor)}>
            <button
              ref={menuBtnRef}
              {...stylex.props(styles.iconBtn)}
              type="button"
              aria-label="Session actions"
              aria-haspopup="menu"
              aria-expanded={menuOpen()}
              onClick={(ev) => {
                ev.stopPropagation();
                setMenuOpen(!menuOpen());
              }}
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                <circle cx="3.5" cy="8" r="1.2" />
                <circle cx="8" cy="8" r="1.2" />
                <circle cx="12.5" cy="8" r="1.2" />
              </svg>
            </button>
            <Show when={menuOpen()}>
              <div ref={menuRef} {...stylex.props(styles.menuPopover)} role="menu">
                <button
                  {...stylex.props(styles.menuItem)}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    void props.onBulkToggle(true);
                  }}
                >
                  Turn all on
                </button>
                <button
                  {...stylex.props(styles.menuItem, styles.menuItemDanger)}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    void props.onBulkToggle(false);
                  }}
                >
                  Turn all off
                </button>
              </div>
            </Show>
          </div>
        </div>
      </div>

      <div {...stylex.props(styles.list)}>
        <Show
          when={props.sessions.length > 0}
          fallback={<div {...stylex.props(styles.emptyLine)}>No active sessions. Start a chat in VS Code.</div>}
        >
          <Show
            when={sorted().length > 0}
            fallback={<div {...stylex.props(styles.emptyLine)}>No matching sessions.</div>}
          >
            <Show when={waiting().length > 0}>
              <div {...stylex.props(styles.attentionGroup)}>
                <div {...stylex.props(styles.attentionHeader)}>
                  Waiting for you · {waiting().length}
                </div>
                <For each={waiting()}>{(s, idx) => renderRow(s, idx() === 0, true)}</For>
              </div>
            </Show>
            <For each={rest()}>{(s, idx) => renderRow(s, idx() === 0, false)}</For>
          </Show>
        </Show>
      </div>

      <Show when={sortedArchived().length > 0}>
        <div {...stylex.props(styles.archiveWrap)}>
          <button
            {...stylex.props(styles.archiveFold)}
            type="button"
            aria-expanded={archiveOpen()}
            onClick={() => setArchiveOpen(!archiveOpen())}
          >
            <span>{archiveOpen() ? '▾' : '▸'}</span>
            <span>
              {sortedArchived().length} {RANGE_META[props.range].closedSuffix} ·{' '}
              {fmtCompact(archiveTotalTokens())} tokens
            </span>
          </button>
          <Show when={archiveOpen()}>
            <div {...stylex.props(styles.archiveBody)}>
              <For each={sortedArchived()}>
                {(item) => {
                  const u = getItemUsage(item);
                  const total = archivedTotal(item);
                  const prompt = u.inputTokens + u.cacheReadTokens;
                  const hitPct = prompt > 0 ? Math.round((u.cacheReadTokens / prompt) * 100) : null;
                  const duration =
                    item.createdAt && item.updatedAt && item.updatedAt > item.createdAt
                      ? fmtSessionDuration(item.createdAt, item.updatedAt)
                      : null;
                  const metrics = [
                    ...(hitPct !== null ? [`${hitPct}% cached`] : []),
                    `${fmtCompact(u.cacheReadTokens)} cache`,
                    `${fmtCompact(u.inputTokens)} in`,
                    `${fmtCompact(u.outputTokens)} out`,
                    ...(duration ? [duration] : []),
                    ...(item.updatedAt ? [fmtTime(item.updatedAt)] : []),
                  ];
                  return (
                    <div {...stylex.props(styles.archiveItem)}>
                      <span {...stylex.props(styles.archiveTitle)}>{item.title || 'Untitled session'}</span>
                      <span {...stylex.props(styles.archiveMeta)}>
                        {basename(item.workspaceKey)} · {item.agentId}
                      </span>
                      <span {...stylex.props(styles.archiveTok)} title={`${fmtExact(total)} tokens`}>
                        {fmtCompact(total)}
                      </span>
                      <div {...stylex.props(styles.archiveMetrics)}>{metrics.join(' · ')}</div>
                    </div>
                  );
                }}
              </For>
            </div>
          </Show>
        </div>
      </Show>
    </section>
  );
}
