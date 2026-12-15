import * as stylex from '@stylexjs/stylex';
import { Show, createEffect, createMemo, onCleanup } from 'solid-js';
import type { DashboardSession, UsageRange } from '../types';
import {
  RANGE_META,
  buildVscodeOpenUrl,
  fmtAgo,
  fmtCountdown,
  fmtExact,
  fmtSessionDuration,
  fmtTime,
  focusSessionInVsCode,
  getItemUsage,
  getReplyStateMeta,
  getSessionState,
} from '../utils';

interface SessionDrawerProps {
  session: DashboardSession | null;
  range: UsageRange;
  now: number;
  onClose: () => void;
  onCopy: (text: string) => void;
}

const styles = stylex.create({
  backdrop: {
    position: 'fixed',
    inset: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.25)',
    zIndex: 40,
  },
  drawer: {
    position: 'fixed',
    top: 0,
    right: 0,
    bottom: 0,
    width: 'min(420px, 100vw)',
    backgroundColor: 'var(--surface)',
    borderLeftWidth: 1,
    borderLeftStyle: 'solid',
    borderLeftColor: 'var(--line)',
    zIndex: 50,
    display: 'flex',
    flexDirection: 'column',
    boxShadow: '-8px 0 32px rgba(0, 0, 0, 0.12)',
  },
  head: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingBlock: 14,
    paddingInline: 18,
    borderBottomWidth: 1,
    borderBottomStyle: 'solid',
    borderBottomColor: 'var(--line)',
  },
  title: {
    fontSize: 14,
    fontWeight: 600,
    color: 'var(--text)',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  closeBtn: {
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
  body: {
    flex: 1,
    overflowY: 'auto',
    padding: 18,
    display: 'flex',
    flexDirection: 'column',
    gap: 18,
  },
  openLink: {
    alignSelf: 'flex-start',
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    paddingBlock: 6,
    paddingInline: 10,
    borderRadius: 6,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    color: 'var(--text)',
    textDecoration: 'none',
    fontSize: 12,
    fontWeight: 500,
    ':hover': {
      backgroundColor: 'var(--hover)',
    },
  },
  section: {
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
  },
  sectionTitle: {
    fontSize: 11,
    fontWeight: 600,
    color: 'var(--muted)',
    textTransform: 'uppercase',
    letterSpacing: '0.04em',
  },
  errBox: {
    padding: 10,
    borderRadius: 6,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--danger) 35%, var(--line))',
    backgroundColor: 'color-mix(in srgb, var(--danger) 6%, transparent)',
    color: 'var(--danger)',
    fontFamily: 'var(--font-mono)',
    fontSize: 12,
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
  },
  kvList: {
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
  },
  kvRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    fontSize: 12,
  },
  kvK: {
    color: 'var(--muted)',
    flexShrink: 0,
  },
  kvV: {
    color: 'var(--text)',
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    minWidth: 0,
    fontVariantNumeric: 'tabular-nums',
  },
  mono: {
    fontFamily: 'var(--font-mono)',
    fontSize: 11,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    maxWidth: 210,
  },
  copyBtn: {
    paddingBlock: 1,
    paddingInline: 6,
    borderRadius: 4,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    backgroundColor: 'transparent',
    color: 'var(--muted)',
    fontSize: 11,
    cursor: 'pointer',
    ':hover': {
      backgroundColor: 'var(--hover)',
      color: 'var(--text)',
    },
  },
  pill: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 5,
    paddingBlock: 1,
    paddingInline: 7,
    borderRadius: 999,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    fontSize: 11,
    color: 'var(--text)',
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: '50%',
    backgroundColor: 'var(--faint)',
  },
  dotAccent: {
    backgroundColor: 'var(--accent)',
  },
  dotWarn: {
    backgroundColor: 'var(--warn)',
  },
  dotDanger: {
    backgroundColor: 'var(--danger)',
  },
});

export function SessionDrawer(props: SessionDrawerProps) {
  createEffect(() => {
    if (!props.session) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') props.onClose();
    };
    document.addEventListener('keydown', onKey);
    onCleanup(() => document.removeEventListener('keydown', onKey));
  });

  const info = createMemo(() => {
    const s = props.session;
    if (!s) return null;
    const st = getSessionState(s);
    const reply = getReplyStateMeta(s);
    const su = getItemUsage(s);
    const tot = su.inputTokens + su.outputTokens + su.cacheReadTokens;
    const promptTot = su.inputTokens + su.cacheReadTokens;
    const hitRate = promptTot > 0 ? `${((su.cacheReadTokens / promptTot) * 100).toFixed(1)}%` : '—';
    const replyLabel = reply.detail ? `${reply.text} · ${reply.detail}` : reply.text;
    const isReplyResponding = reply.cls === 'responding';
    const isReplyError = reply.cls === 'error';
    const isStActive = st.cls === 'active' || st.cls === 'pinging';
    const isStWarn = st.cls === 'capped' || st.cls === 'warn';
    const isStError = st.cls === 'error';
    return {
      s,
      st,
      reply,
      su,
      tot,
      hitRate,
      replyLabel,
      isReplyResponding,
      isReplyError,
      isStActive,
      isStWarn,
      isStError,
    };
  });

  return (
    <Show when={props.session}>
      <div {...stylex.props(styles.backdrop)} onClick={() => props.onClose()} />
      <aside {...stylex.props(styles.drawer)} aria-label="Session details">
        <div {...stylex.props(styles.head)}>
          <h3 {...stylex.props(styles.title)}>{props.session?.title || 'Session details'}</h3>
          <button
            {...stylex.props(styles.closeBtn)}
            type="button"
            aria-label="Close drawer"
            onClick={() => props.onClose()}
          >
            ✕
          </button>
        </div>
        <div {...stylex.props(styles.body)}>
          <Show when={info()}>
            {(ctxInfo) => {
              const s = () => ctxInfo().s;
              const st = () => ctxInfo().st;
              const reply = () => ctxInfo().reply;
              const su = () => ctxInfo().su;
              const ctx = () => s().contextUsage;
              return (
                <>
                  <a
                    {...stylex.props(styles.openLink)}
                    href={buildVscodeOpenUrl(s())}
                    onClick={(ev) => {
                      ev.preventDefault();
                      focusSessionInVsCode(s());
                    }}
                  >
                    Open in VS Code ↗
                  </a>

                  <Show when={s().lastTurnError && s().lastTurnError !== s().lastError}>
                    <div {...stylex.props(styles.section)}>
                      <div {...stylex.props(styles.sectionTitle)}>Last turn error</div>
                      <div {...stylex.props(styles.errBox)}>{s().lastTurnError}</div>
                    </div>
                  </Show>

                  <Show when={s().lastError}>
                    <div {...stylex.props(styles.section)}>
                      <div {...stylex.props(styles.sectionTitle)}>Last error</div>
                      <div {...stylex.props(styles.errBox)}>{s().lastError}</div>
                    </div>
                  </Show>

                  <div {...stylex.props(styles.section)}>
                    <div {...stylex.props(styles.sectionTitle)}>Session info</div>
                    <div {...stylex.props(styles.kvList)}>
                      <div {...stylex.props(styles.kvRow)}>
                        <span {...stylex.props(styles.kvK)}>Reply</span>
                        <span {...stylex.props(styles.kvV)}>
                          <span {...stylex.props(styles.pill)}>
                            <span
                              {...stylex.props(
                                styles.dot,
                                ctxInfo().isReplyResponding && styles.dotAccent,
                                ctxInfo().isReplyError && styles.dotDanger
                              )}
                            />
                            {ctxInfo().replyLabel}
                          </span>
                        </span>
                      </div>
                      <div {...stylex.props(styles.kvRow)}>
                        <span {...stylex.props(styles.kvK)}>Status</span>
                        <span {...stylex.props(styles.kvV)}>
                          <span {...stylex.props(styles.pill)}>
                            <span
                              {...stylex.props(
                                styles.dot,
                                ctxInfo().isStActive && styles.dotAccent,
                                ctxInfo().isStWarn && styles.dotWarn,
                                ctxInfo().isStError && styles.dotDanger
                              )}
                            />
                            {st().text}
                          </span>
                        </span>
                      </div>
                      <div {...stylex.props(styles.kvRow)}>
                        <span {...stylex.props(styles.kvK)}>Agent</span>
                        <span {...stylex.props(styles.kvV)}>{s().agentId}</span>
                      </div>
                      <div {...stylex.props(styles.kvRow)}>
                        <span {...stylex.props(styles.kvK)}>Model</span>
                        <span {...stylex.props(styles.kvV)}>{s().modelName || s().modelId || '—'}</span>
                      </div>
                      <div {...stylex.props(styles.kvRow)}>
                        <span {...stylex.props(styles.kvK)}>Effort</span>
                        <span {...stylex.props(styles.kvV)}>{s().effortLabel || s().effortId || '—'}</span>
                      </div>
                      <div {...stylex.props(styles.kvRow)}>
                        <span {...stylex.props(styles.kvK)}>Session ID</span>
                        <span {...stylex.props(styles.kvV)}>
                          <span {...stylex.props(styles.mono)} title={s().sessionId}>{s().sessionId}</span>
                          <button
                            {...stylex.props(styles.copyBtn)}
                            type="button"
                            onClick={() => props.onCopy(s().sessionId)}
                          >
                            Copy
                          </button>
                        </span>
                      </div>
                      <div {...stylex.props(styles.kvRow)}>
                        <span {...stylex.props(styles.kvK)}>Workspace</span>
                        <span {...stylex.props(styles.kvV)}>
                          <span {...stylex.props(styles.mono)} title={s().workspaceKey}>{s().workspaceKey}</span>
                          <button
                            {...stylex.props(styles.copyBtn)}
                            type="button"
                            onClick={() => props.onCopy(s().workspaceKey)}
                          >
                            Copy
                          </button>
                        </span>
                      </div>
                      <div {...stylex.props(styles.kvRow)}>
                        <span {...stylex.props(styles.kvK)}>Duration</span>
                        <span {...stylex.props(styles.kvV)}>
                          {s().createdAt ? fmtSessionDuration(s().createdAt, props.now) : '—'}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div {...stylex.props(styles.section)}>
                    <div {...stylex.props(styles.sectionTitle)}>Keepalive</div>
                    <div {...stylex.props(styles.kvList)}>
                      <div {...stylex.props(styles.kvRow)}>
                        <span {...stylex.props(styles.kvK)}>Enabled</span>
                        <span {...stylex.props(styles.kvV)}>{s().keepaliveEnabled ? 'On' : 'Off'}</span>
                      </div>
                      <div {...stylex.props(styles.kvRow)}>
                        <span {...stylex.props(styles.kvK)}>Pings</span>
                        <span {...stylex.props(styles.kvV)}>
                          {s().count} / {s().maxCount}
                        </span>
                      </div>
                      <div {...stylex.props(styles.kvRow)}>
                        <span {...stylex.props(styles.kvK)}>Idle since</span>
                        <span {...stylex.props(styles.kvV)}>
                          {s().idleSince
                            ? `${fmtTime(s().idleSince)} (${fmtAgo(s().idleSince, props.now)})`
                            : '—'}
                        </span>
                      </div>
                      <div {...stylex.props(styles.kvRow)}>
                        <span {...stylex.props(styles.kvK)}>Last ping</span>
                        <span {...stylex.props(styles.kvV)}>{s().lastPingAt ? fmtTime(s().lastPingAt) : '—'}</span>
                      </div>
                      <div {...stylex.props(styles.kvRow)}>
                        <span {...stylex.props(styles.kvK)}>Next ping</span>
                        <span {...stylex.props(styles.kvV)}>
                          {s().nextPingAt
                            ? `${fmtCountdown(s().nextPingAt, props.now)} (${fmtTime(s().nextPingAt)})`
                            : '—'}
                        </span>
                      </div>
                    </div>
                  </div>

                  <Show when={ctx()}>
                    {(c) => (
                      <div {...stylex.props(styles.section)}>
                        <div {...stylex.props(styles.sectionTitle)}>Context window</div>
                        <div {...stylex.props(styles.kvList)}>
                          <div {...stylex.props(styles.kvRow)}>
                            <span {...stylex.props(styles.kvK)}>Used / limit</span>
                            <span {...stylex.props(styles.kvV)}>
                              {fmtExact(c().usedTokens)} / {fmtExact(c().contextWindow)} ({c().usedPercent}%)
                            </span>
                          </div>
                          <div {...stylex.props(styles.kvRow)}>
                            <span {...stylex.props(styles.kvK)}>Avg cached</span>
                            <span {...stylex.props(styles.kvV)}>
                              {c().avgCacheHitPercent != null ? `${c().avgCacheHitPercent}%` : '—'}
                            </span>
                          </div>
                          <div {...stylex.props(styles.kvRow)}>
                            <span {...stylex.props(styles.kvK)}>Last cached</span>
                            <span {...stylex.props(styles.kvV)}>
                              {c().lastCacheHitPercent != null ? `${c().lastCacheHitPercent}%` : '—'}
                            </span>
                          </div>
                          <div {...stylex.props(styles.kvRow)}>
                            <span {...stylex.props(styles.kvK)}>Speed</span>
                            <span {...stylex.props(styles.kvV)}>
                              {c().tokensPerSecond != null ? `${c().tokensPerSecond!.toFixed(1)} tok/s` : '—'}
                            </span>
                          </div>
                        </div>
                      </div>
                    )}
                  </Show>

                  <div {...stylex.props(styles.section)}>
                    <div {...stylex.props(styles.sectionTitle)}>{RANGE_META[props.range].drawerTitle}</div>
                    <div {...stylex.props(styles.kvList)}>
                      <div {...stylex.props(styles.kvRow)}>
                        <span {...stylex.props(styles.kvK)}>Total</span>
                        <span {...stylex.props(styles.kvV)}>{fmtExact(ctxInfo().tot)}</span>
                      </div>
                      <div {...stylex.props(styles.kvRow)}>
                        <span {...stylex.props(styles.kvK)}>Cache hit</span>
                        <span {...stylex.props(styles.kvV)}>{ctxInfo().hitRate}</span>
                      </div>
                      <div {...stylex.props(styles.kvRow)}>
                        <span {...stylex.props(styles.kvK)}>cached</span>
                        <span {...stylex.props(styles.kvV)}>{fmtExact(su().cacheReadTokens)}</span>
                      </div>
                      <div {...stylex.props(styles.kvRow)}>
                        <span {...stylex.props(styles.kvK)}>in</span>
                        <span {...stylex.props(styles.kvV)}>{fmtExact(su().inputTokens)}</span>
                      </div>
                      <div {...stylex.props(styles.kvRow)}>
                        <span {...stylex.props(styles.kvK)}>out</span>
                        <span {...stylex.props(styles.kvV)}>{fmtExact(su().outputTokens)}</span>
                      </div>
                    </div>
                  </div>
                </>
              );
            }}
          </Show>
        </div>
      </aside>
    </Show>
  );
}
