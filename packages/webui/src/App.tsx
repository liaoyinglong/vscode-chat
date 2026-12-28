import * as stylex from '@stylexjs/stylex';
import { Show, createEffect, createMemo, createSignal, onSettled } from 'solid-js';
import { rpcCall } from './api';
import { wsClient } from './wsClient';
import { createRouter, useLocation, useNavigate, useSearchParams } from '@solidjs/router';
import type {
  AgentId,
  AuthState,
  DashboardPayload,
  DashboardSession,
  KnownWorkspaceItem,
  UsageRange,
} from './types';
import {
  fmtAgo,
  fmtCompact,
  fmtDuration,
  isNeedsAttention,
  loadSavedRange,
  saveRange,
  sessionCompositeKey,
} from './utils';
import { UsageHero } from './components/UsageHero';
import { QuotaHero } from './components/QuotaHero';
import { SessionsSection } from './components/SessionsSection';
import { SessionDrawer } from './components/SessionDrawer';
import { SettingsPopover } from './components/SettingsPopover';
import { AuthGate } from './components/AuthGate';
import { ChatsView } from './components/ChatsView';
import { PairingView } from './components/PairingView';
import { PersonalAgentView } from './components/PersonalAgentView';

const POLL_MS = 5000;

const styles = stylex.create({
  topbarWrap: {
    position: 'sticky',
    top: 0,
    zIndex: 20,
    paddingTop: 'env(safe-area-inset-top, 0px)',
    backgroundColor: 'var(--bg)',
    borderBottomWidth: 1,
    borderBottomStyle: 'solid',
    borderBottomColor: 'var(--line)',
  },
  topbar: {
    maxWidth: 960,
    marginInline: 'auto',
    height: 48,
    paddingInline: 24,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  topbarWide: {
    maxWidth: 'none',
    paddingInline: 20,
    '@media (max-width: 760px)': {
      paddingInline: 14,
    },
  },
  topbarHiddenOnMobile: {
    '@media (max-width: 760px)': {
      display: 'none',
    },
  },
  brand: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    minWidth: 0,
  },
  wordmark: {
    fontSize: 14,
    fontWeight: 600,
    letterSpacing: '-0.01em',
    color: 'var(--text)',
  },
  connStatus: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    fontSize: 12,
    color: 'var(--muted)',
  },
  connDot: {
    width: 7,
    height: 7,
    borderRadius: '50%',
    backgroundColor: 'var(--accent)',
    flexShrink: 0,
  },
  connDotStale: {
    backgroundColor: 'var(--warn)',
  },
  connDotOffline: {
    backgroundColor: 'var(--danger)',
  },
  sep: {
    color: 'var(--faint)',
    fontSize: 12,
  },
  updatedAgo: {
    fontSize: 12,
    color: 'var(--faint)',
    fontVariantNumeric: 'tabular-nums',
    whiteSpace: 'nowrap',
  },
  updatedAgoStale: {
    color: 'var(--warn)',
  },
  topbarActions: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  keepaliveBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 7,
    height: 28,
    paddingInline: 10,
    borderRadius: 6,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    backgroundColor: 'transparent',
    color: 'var(--text)',
    fontSize: 12,
    fontWeight: 500,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    ':hover': {
      backgroundColor: 'var(--hover)',
    },
  },
  keepaliveBtnPaused: {
    borderColor: 'color-mix(in srgb, var(--warn) 40%, var(--line))',
    color: 'var(--warn)',
  },
  kaDot: {
    width: 6,
    height: 6,
    borderRadius: '50%',
    backgroundColor: 'var(--accent)',
    flexShrink: 0,
  },
  kaDotPaused: {
    backgroundColor: 'var(--warn)',
  },
  settingsAnchor: {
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
    transition: 'transform 140ms var(--ease-out), background-color 140ms ease, color 140ms ease',
    ':hover': {
      backgroundColor: 'var(--hover)',
      color: 'var(--text)',
    },
    ':active': {
      transform: 'scale(0.94)',
    },
  },
  shell: {
    maxWidth: 960,
    marginInline: 'auto',
    paddingBlock: 24,
    paddingInline: 24,
    display: 'flex',
    flexDirection: 'column',
    gap: 32,
  },
  shellChats: {
    maxWidth: 'none',
    paddingBlock: 0,
    paddingInline: 0,
    gap: 0,
  },
  banner: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingBlock: 9,
    paddingInline: 12,
    borderRadius: 6,
    borderWidth: 1,
    borderStyle: 'solid',
    fontSize: 12,
  },
  bannerErr: {
    borderColor: 'color-mix(in srgb, var(--danger) 35%, var(--line))',
    backgroundColor: 'color-mix(in srgb, var(--danger) 7%, transparent)',
    color: 'var(--danger)',
  },
  bannerWarn: {
    borderColor: 'color-mix(in srgb, var(--warn) 35%, var(--line))',
    backgroundColor: 'color-mix(in srgb, var(--warn) 7%, transparent)',
    color: 'var(--warn)',
  },
  bannerLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
  },
  resumeBtn: {
    height: 24,
    paddingInline: 10,
    borderRadius: 5,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--warn) 45%, transparent)',
    backgroundColor: 'transparent',
    color: 'var(--warn)',
    fontSize: 12,
    fontWeight: 500,
    cursor: 'pointer',
    ':hover': {
      backgroundColor: 'color-mix(in srgb, var(--warn) 12%, transparent)',
    },
  },
  heroGrid: {
    display: 'grid',
    gridTemplateColumns: {
      default: '1fr 1fr',
      '@media (max-width: 720px)': '1fr',
    },
    gap: 32,
    paddingBottom: 28,
    borderBottomWidth: 1,
    borderBottomStyle: 'solid',
    borderBottomColor: 'var(--line)',
  },
  footer: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 12,
    paddingTop: 16,
    borderTopWidth: 1,
    borderTopStyle: 'solid',
    borderTopColor: 'var(--line)',
    fontSize: 12,
    color: 'var(--faint)',
    fontVariantNumeric: 'tabular-nums',
  },
  toastHost: {
    position: 'fixed',
    bottom: 20,
    left: '50%',
    transform: 'translateX(-50%)',
    zIndex: 60,
    pointerEvents: 'none',
  },
  toast: {
    paddingBlock: 7,
    paddingInline: 12,
    borderRadius: 6,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    backgroundColor: 'var(--surface)',
    color: 'var(--text)',
    fontSize: 12,
    fontWeight: 500,
    boxShadow: '0 4px 16px rgba(0, 0, 0, 0.12)',
  },
  toastErr: {
    borderColor: 'color-mix(in srgb, var(--danger) 40%, var(--line))',
    color: 'var(--danger)',
  },
  desktopNav: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 2,
    marginLeft: 8,
    '@media (max-width: 720px)': {
      display: 'none',
    },
  },
  navBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    height: 28,
    paddingInline: 10,
    borderRadius: 6,
    borderWidth: 0,
    backgroundColor: 'transparent',
    color: 'var(--muted)',
    fontSize: 12,
    fontWeight: 500,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    textDecoration: 'none',
    transition: 'transform 140ms var(--ease-out), background-color 140ms ease, color 140ms ease',
    ':hover': {
      backgroundColor: 'var(--hover)',
      color: 'var(--text)',
    },
    ':active': {
      transform: 'scale(0.97)',
    },
  },
  navBtnActive: {
    backgroundColor: 'var(--active)',
    color: 'var(--text)',
  },
  mobileNav: {
    display: 'none',
    '@media (max-width: 720px)': {
      display: 'grid',
      gridTemplateColumns: 'repeat(4, 1fr)',
      position: 'fixed',
      left: 0,
      right: 0,
      bottom: 0,
      zIndex: 30,
      backgroundColor: 'var(--surface)',
      borderTopWidth: 1,
      borderTopStyle: 'solid',
      borderTopColor: 'var(--line)',
      paddingTop: 6,
      paddingBottom: 'calc(6px + env(safe-area-inset-bottom, 0px))',
      paddingInline: 8,
    },
  },
  mobileNavBtn: {
    height: 40,
    borderRadius: 8,
    borderWidth: 0,
    backgroundColor: 'transparent',
    color: 'var(--muted)',
    fontSize: 12,
    fontWeight: 500,
    cursor: 'pointer',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    textDecoration: 'none',
    ':active': {
      backgroundColor: 'var(--active)',
    },
  },
  mobileNavBtnActive: {
    color: 'var(--accent)',
    fontWeight: 600,
  },
  shellMobilePad: {
    '@media (max-width: 720px)': {
      paddingBottom: 'calc(68px + env(safe-area-inset-bottom, 0px))',
    },
  },
  hideOnMobile: {
    '@media (max-width: 720px)': {
      display: 'none',
    },
  },
});

const AppRouter = createRouter({
  base: '/dashboard',
  routes: [{ path: '/*', component: AppShell }],
});

export function App() {
  return <AppRouter />;
}

function AppShell() {
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const currentPage = createMemo<'dashboard' | 'agent' | 'chats' | 'pairing'>(() => {
    const raw = location.pathname.replace(/\/+$/, '') || '/';
    const p = raw === '/dashboard' ? '/' : raw.startsWith('/dashboard/') ? raw.slice('/dashboard'.length) : raw;
    if (p === '/agent' || p.startsWith('/agent/')) return 'agent';
    if (p === '/chats' || p.startsWith('/chats/')) return 'chats';
    if (p === '/pairing') return 'pairing';
    return 'dashboard';
  });

  const [data, setData] = createSignal<DashboardPayload | null>(null);
  const [fetchedAt, setFetchedAt] = createSignal<number>(0);
  const [now, setNow] = createSignal<number>(Date.now());
  const [range, setRange] = createSignal<UsageRange>(loadSavedRange());
  const [errorMsg, setErrorMsg] = createSignal<string>('');
  const [selectedKey, setSelectedKey] = createSignal<string | null>(null);
  const [settingsOpen, setSettingsOpen] = createSignal(false);
  const [refreshingQuota, setRefreshingQuota] = createSignal(false);
  const [toastState, setToastState] = createSignal<{ text: string; isError: boolean } | null>(null);
  const [auth, setAuth] = createSignal<AuthState | null>(null);
  const [workspaces, setWorkspaces] = createSignal<KnownWorkspaceItem[]>([]);
  const [keyboardOpen, setKeyboardOpen] = createSignal(false);
  const [chatThreadOpen, setChatThreadOpen] = createSignal(false);
  const hideMobileNav = () => keyboardOpen() || (currentPage() === 'chats' && chatThreadOpen());
  const hideMobileTopbar = () => currentPage() === 'chats' && chatThreadOpen();

  createEffect(
    () => ({
      navHidden: hideMobileNav(),
      topbarHidden: hideMobileTopbar(),
    }),
    ({ navHidden, topbarHidden }) => {
      document.documentElement.style.setProperty(
        '--mobile-nav-offset',
        navHidden ? '0px' : 'calc(65px + env(safe-area-inset-bottom, 0px))'
      );
      document.documentElement.style.setProperty(
        '--mobile-topbar-offset',
        topbarHidden ? '0px' : '49px'
      );
    }
  );

  const loadAuth = async () => {
    try {
      const res = await fetch('/api/auth/me', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const state = (await res.json()) as AuthState;
      setAuth(state);
      return state;
    } catch {
      const fallback: AuthState = { authorized: false, isLoopback: false, lanEnabled: false };
      setAuth(fallback);
      return fallback;
    }
  };

  const loadWorkspaces = async () => {
    try {
      const body = await rpcCall('workspaces/list', {});
      setWorkspaces((body.workspaces ?? []) as KnownWorkspaceItem[]);
    } catch {
      // ignore transient errors
    }
  };

  let settingsBtnRef: HTMLButtonElement | undefined;
  let toastTimer: number | undefined;
  let inFlight = false;
  let pendingReload = false;

  const toast = (text: string, isError = false) => {
    setToastState({ text, isError });
    if (toastTimer !== undefined) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => setToastState(null), 2600);
  };

  const load = async (targetRange?: UsageRange) => {
    const requestedRange = targetRange ?? range();
    if (inFlight) {
      pendingReload = true;
      return;
    }
    inFlight = true;
    try {
      const payload = (await rpcCall(
        'dashboard/get',
        {
          range: requestedRange,
        },
        10_000
      )) as DashboardPayload;
      setData(payload);
      setFetchedAt(Date.now());
      setErrorMsg('');
    } catch {
      setErrorMsg("Can't reach daemon. Retrying…");
    } finally {
      inFlight = false;
      if (pendingReload) {
        pendingReload = false;
        void load();
      }
    }
  };

  const handleRangeChange = (next: UsageRange) => {
    if (next === range()) return;
    setRange(next);
    saveRange(next);
    void load(next);
  };

  const toggleGlobalPause = async (paused: boolean) => {
    try {
      await rpcCall('keepalive/togglePause', { paused });
      toast(paused ? 'Keepalive paused' : 'Keepalive resumed');
      await load();
    } catch (err) {
      toast(`Failed to update keepalive: ${err instanceof Error ? err.message : String(err)}`, true);
    }
  };

  const toggleSessionKeepalive = async (s: DashboardSession, nextEnabled: boolean) => {
    try {
      await rpcCall('keepalive/session', {
        workspaceKey: s.workspaceKey,
        agentId: s.agentId,
        sessionId: s.sessionId,
        enabled: nextEnabled,
      });
      toast(nextEnabled ? 'Keepalive enabled' : 'Keepalive paused');
      await load();
    } catch (err) {
      toast(`Failed to update keepalive: ${err instanceof Error ? err.message : String(err)}`, true);
    }
  };

  const bulkToggle = async (enabled: boolean) => {
    try {
      await rpcCall('keepalive/bulk', { enabled });
      toast(enabled ? 'Turned all on' : 'Turned all off');
      await load();
    } catch (err) {
      toast(`Bulk update failed: ${err instanceof Error ? err.message : String(err)}`, true);
    }
  };

  const refreshQuota = async () => {
    setRefreshingQuota(true);
    try {
      await rpcCall('quotas/refresh', {});
      await load();
      toast('Quota refreshed');
    } catch (err) {
      toast(`Quota refresh failed: ${err instanceof Error ? err.message : String(err)}`, true);
    } finally {
      setRefreshingQuota(false);
    }
  };

  const saveSettings = async (patch: {
    keepaliveAgents: AgentId[];
    keepaliveIntervalSeconds: number;
    keepaliveMaxDurationMinutes: number;
  }): Promise<boolean> => {
    try {
      await rpcCall('dashboard/updateConfig', patch);
      toast('Settings saved');
      await load();
      return true;
    } catch (err) {
      toast(`Save failed: ${err instanceof Error ? err.message : String(err)}`, true);
      return false;
    }
  };

  const copyText = (text: string) => {
    if (!navigator.clipboard) {
      toast('Clipboard unavailable', true);
      return;
    }
    void navigator.clipboard
      .writeText(text)
      .then(() => toast('Copied'))
      .catch(() => toast('Copy failed', true));
  };

  createEffect(
    () => data(),
    (d) => {
      if (!d) {
        document.title = 'Dune';
        return;
      }
      const u = d.todayUsage;
      const totalAll = Number(u.inputTokens || 0) + Number(u.outputTokens || 0) + Number(u.cacheReadTokens || 0);
      let tightestLeft: number | null = null;
      for (const q of Object.values(d.quotas ?? {})) {
        if (!q || !Array.isArray(q.windows)) continue;
        for (const w of q.windows) {
          const used = Math.max(0, Math.min(100, Number(w.usedPercent || 0)));
          const left = Math.round(100 - used);
          if (tightestLeft === null || left < tightestLeft) tightestLeft = left;
        }
      }
      const sessionCount = d.sessions.length;
      const sessionPart = sessionCount > 0 ? `${sessionCount} active · ` : '';
      const attentionCount = d.sessions.filter(isNeedsAttention).length;
      const hasResponding = d.sessions.some(
        (s) => s.replyState === 'responding' || s.replyState === 'running_tool'
      );
      const prefix = attentionCount > 0 ? `✦${attentionCount} ` : hasResponding ? '● ' : '';
      const tokPart = fmtCompact(totalAll);
      const metricsPart = tightestLeft !== null ? `${tokPart} · ${tightestLeft}% left` : tokPart;
      document.title = `${prefix}${sessionPart}${metricsPart} — Dune`;
    }
  );

  const selectedSession = createMemo(() => {
    const key = selectedKey();
    const d = data();
    if (!key || !d) return null;
    return d.sessions.find((s) => sessionCompositeKey(s) === key) ?? null;
  });

  const isStale = createMemo(() => fetchedAt() > 0 && now() - fetchedAt() > 15_000);
  const globalPaused = createMemo(() => Boolean(data()?.daemon.globalKeepalivePaused));
  const liveUptime = createMemo(() => {
    const d = data();
    if (!d) return '—';
    return fmtDuration(Number(d.daemon.uptimeMs || 0) + Math.max(0, now() - fetchedAt()));
  });

  onSettled(() => {
    void loadAuth().then((state) => {
      if (state.authorized) {
        void load();
        void loadWorkspaces();
      }
    });
    const pollTimer = window.setInterval(() => {
      if (auth()?.authorized) {
        void load();
      }
    }, POLL_MS);
    const tickTimer = window.setInterval(() => setNow(Date.now()), 1000);
    const onFocus = () => {
      if (auth()?.authorized) {
        wsClient.ensureConnected();
        void load();
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && auth()?.authorized) {
        wsClient.ensureConnected();
        void load();
        void loadWorkspaces();
      }
    };
    const offReconnect = wsClient.onReconnect(() => {
      if (auth()?.authorized) {
        void load();
        void loadWorkspaces();
      }
    });
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    let vvTimer: number | undefined;
    const syncViewport = () => {
      const vv = window.visualViewport;
      if (!vv) {
        return;
      }
      const layoutHeight = window.innerHeight || document.documentElement.clientHeight;
      const open = layoutHeight - vv.height > 120;
      document.documentElement.style.setProperty('--vv-height', `${Math.round(vv.height)}px`);
      setKeyboardOpen(open);
    };
    const scheduleSyncViewport = () => {
      if (vvTimer !== undefined) {
        window.clearTimeout(vvTimer);
      }
      vvTimer = window.setTimeout(syncViewport, 80);
    };
    syncViewport();
    const vv = window.visualViewport;
    vv?.addEventListener('resize', syncViewport);
    vv?.addEventListener('scroll', syncViewport);
    window.addEventListener('focusin', scheduleSyncViewport);
    window.addEventListener('focusout', scheduleSyncViewport);
    return () => {
      window.clearInterval(pollTimer);
      window.clearInterval(tickTimer);
      offReconnect();
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
      vv?.removeEventListener('resize', syncViewport);
      vv?.removeEventListener('scroll', syncViewport);
      window.removeEventListener('focusin', scheduleSyncViewport);
      window.removeEventListener('focusout', scheduleSyncViewport);
      if (vvTimer !== undefined) window.clearTimeout(vvTimer);
      if (toastTimer !== undefined) window.clearTimeout(toastTimer);
    };
  });

  return (
    <Show
      when={!auth() || auth()?.authorized}
      fallback={
        <AuthGate
          lanEnabled={auth()?.lanEnabled ?? false}
          onPaired={() => {
            void loadAuth().then((state) => {
              if (state.authorized) {
                void load();
                void loadWorkspaces();
              }
            });
          }}
        />
      }
    >
      <div {...stylex.attrs(styles.topbarWrap, hideMobileTopbar() && styles.topbarHiddenOnMobile)}>
        <header
          {...stylex.attrs(
            styles.topbar,
            (currentPage() === 'chats' || currentPage() === 'agent') && styles.topbarWide
          )}
        >
          <div {...stylex.attrs(styles.brand)}>
            <h1 {...stylex.attrs(styles.wordmark)}>Dune</h1>
            <nav {...stylex.attrs(styles.desktopNav)} aria-label="Primary">
              <a
                href="/dashboard/"
                {...stylex.attrs(styles.navBtn, currentPage() === 'dashboard' && styles.navBtnActive)}
              >
                Dashboard
              </a>
              <a
                href="/dashboard/agent"
                {...stylex.attrs(styles.navBtn, currentPage() === 'agent' && styles.navBtnActive)}
              >
                Agent
              </a>
              <a
                href="/dashboard/chats"
                {...stylex.attrs(styles.navBtn, currentPage() === 'chats' && styles.navBtnActive)}
              >
                Chats
              </a>
              <a
                href="/dashboard/pairing"
                {...stylex.attrs(styles.navBtn, currentPage() === 'pairing' && styles.navBtnActive)}
              >
                Pairing
              </a>
            </nav>
            <span {...stylex.attrs(styles.connStatus)}>
              <span
                {...stylex.attrs(
                  styles.connDot,
                  Boolean(errorMsg()) && styles.connDotOffline,
                  !errorMsg() && isStale() && styles.connDotStale
                )}
              />
              <span>{errorMsg() ? 'Offline' : isStale() ? 'Stale' : data() ? 'Live' : 'Connecting'}</span>
            </span>
            <span {...stylex.attrs(styles.sep, styles.hideOnMobile)}>·</span>
            <span {...stylex.attrs(styles.updatedAgo, styles.hideOnMobile, isStale() && styles.updatedAgoStale)}>
              {fetchedAt() ? `Updated ${fmtAgo(fetchedAt(), now())}` : 'Updated —'}
            </span>
          </div>

          <div {...stylex.attrs(styles.topbarActions)}>
            <Show when={currentPage() === 'dashboard'}>
              <button
                {...stylex.attrs(styles.keepaliveBtn, globalPaused() && styles.keepaliveBtnPaused)}
                type="button"
                onClick={() => void toggleGlobalPause(!globalPaused())}
              >
                <span {...stylex.attrs(styles.kaDot, globalPaused() && styles.kaDotPaused)} />
                <span>{globalPaused() ? 'Keepalive: Paused' : 'Keepalive: On'}</span>
              </button>
            </Show>
            <div {...stylex.attrs(styles.settingsAnchor)}>
              <button
                ref={settingsBtnRef}
                {...stylex.attrs(styles.iconBtn)}
                type="button"
                aria-label="Settings"
                title="Settings"
                aria-haspopup="dialog"
                aria-expanded={settingsOpen() ? 'true' : 'false'}
                onClick={(ev) => {
                  ev.stopPropagation();
                  setSettingsOpen(!settingsOpen());
                }}
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.5"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <circle cx="8" cy="8" r="2.3" />
                  <path d="M13.2 8a5.2 5.2 0 0 0-.08-.9l1.45-1.13-1.35-2.34-1.76.6a5.2 5.2 0 0 0-1.56-.9L9.6 1.5H6.4l-.3 1.83a5.2 5.2 0 0 0-1.56.9l-1.76-.6L1.43 5.97 2.88 7.1a5.2 5.2 0 0 0 0 1.8l-1.45 1.13 1.35 2.34 1.76-.6c.48.38 1 .68 1.56.9l.3 1.83h3.2l.3-1.83c.56-.22 1.08-.52 1.56-.9l1.76.6 1.35-2.34-1.45-1.13c.05-.3.08-.6.08-.9Z" />
                </svg>
              </button>
              <SettingsPopover
                open={settingsOpen()}
                config={data()?.keepaliveConfig ?? null}
                anchorEl={settingsBtnRef}
                onClose={() => setSettingsOpen(false)}
                onSave={saveSettings}
              />
            </div>
          </div>
        </header>
      </div>

      <main
        {...stylex.attrs(
          styles.shell,
          currentPage() === 'chats' || currentPage() === 'agent'
            ? styles.shellChats
            : styles.shellMobilePad
        )}
      >
        <Show when={currentPage() === 'agent'}>
          <PersonalAgentView
            workspaces={workspaces()}
            onOpenProjectSession={(workspaceCwd, agentId, sessionId) =>
              navigate(
                `/dashboard/chats?workspace=${encodeURIComponent(workspaceCwd)}&agentId=${encodeURIComponent(agentId)}&sessionId=${encodeURIComponent(sessionId)}`
              )
            }
            onNotify={toast}
          />
        </Show>

        <Show when={currentPage() === 'chats'}>
          <ChatsView
            workspaces={workspaces()}
            initialWorkspace={typeof searchParams.workspace === 'string' ? searchParams.workspace : undefined}
            initialAgentId={
              searchParams.agentId === 'pi' || searchParams.agentId === 'omp' || searchParams.agentId === 'agy'
                ? searchParams.agentId
                : undefined
            }
            initialSessionId={typeof searchParams.sessionId === 'string' ? searchParams.sessionId : undefined}
            onRefreshWorkspaces={loadWorkspaces}
            onRouteSync={(workspace, agentId, sessionId) =>
              setSearchParams(
                {
                  workspace: workspace || undefined,
                  agentId: agentId || undefined,
                  sessionId: sessionId || undefined,
                },
                { replace: true }
              )
            }
            onNotify={toast}
            onMobileThreadChange={setChatThreadOpen}
          />
        </Show>

        <Show when={currentPage() === 'pairing' && auth()}>
          {(authState) => (
            <PairingView
              auth={authState()}
              workspaces={workspaces()}
              onRefreshWorkspaces={loadWorkspaces}
              onNotify={toast}
              onCopy={copyText}
              onOpenWorkspaceChat={(cwd) => navigate(`/dashboard/chats?workspace=${encodeURIComponent(cwd)}`)}
            />
          )}
        </Show>

        <Show when={currentPage() === 'dashboard'}>
          <Show when={errorMsg()}>
            <div {...stylex.attrs(styles.banner, styles.bannerErr)} role="alert">
              <div {...stylex.attrs(styles.bannerLeft)}>
                <span>{errorMsg()}</span>
              </div>
            </div>
          </Show>

          <Show when={globalPaused()}>
            <div {...stylex.attrs(styles.banner, styles.bannerWarn)} role="status">
              <div {...stylex.attrs(styles.bannerLeft)}>
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.5"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <circle cx="8" cy="8" r="6.2" />
                  <path d="M6.4 5.6v4.8M9.6 5.6v4.8" />
                </svg>
                <span>Keepalive is paused. Session caches may expire.</span>
              </div>
              <button
                {...stylex.attrs(styles.resumeBtn)}
                type="button"
                onClick={() => void toggleGlobalPause(false)}
              >
                Resume
              </button>
            </div>
          </Show>

          <section {...stylex.attrs(styles.heroGrid)} aria-label="Token usage and quota">
            <UsageHero data={data()} range={range()} onRangeChange={handleRangeChange} />
            <QuotaHero
              data={data()}
              now={now()}
              refreshing={refreshingQuota()}
              onRefresh={() => void refreshQuota()}
            />
          </section>

          <SessionsSection
            sessions={data()?.sessions ?? []}
            archivedSessions={data()?.archivedSessions ?? []}
            range={range()}
            now={now()}
            selectedKey={selectedKey()}
            onSelectSession={(key) => setSelectedKey(key)}
            onToggleKeepalive={toggleSessionKeepalive}
            onBulkToggle={bulkToggle}
          />

          <footer {...stylex.attrs(styles.footer)}>
            <span>
              PID {data()?.daemon.pid ?? '—'} · :{data()?.daemon.port ?? '—'} ·{' '}
              {data()?.daemon.activeClients ?? 0} clients · {data()?.daemon.workspaceCount ?? 0} workspaces · Up{' '}
              {liveUptime()}
            </span>
            <span>
              {fetchedAt() ? `Last updated ${fmtAgo(fetchedAt(), now())}` : 'Waiting for first sync…'} · Synced every 5s
            </span>
          </footer>
        </Show>
      </main>

      <Show when={!hideMobileNav()}>
        <nav {...stylex.attrs(styles.mobileNav)} aria-label="Primary mobile navigation">
          <a
            href="/dashboard/"
            {...stylex.attrs(styles.mobileNavBtn, currentPage() === 'dashboard' && styles.mobileNavBtnActive)}
          >
            Dashboard
          </a>
          <a
            href="/dashboard/agent"
            {...stylex.attrs(styles.mobileNavBtn, currentPage() === 'agent' && styles.mobileNavBtnActive)}
          >
            Agent
          </a>
          <a
            href="/dashboard/chats"
            {...stylex.attrs(styles.mobileNavBtn, currentPage() === 'chats' && styles.mobileNavBtnActive)}
          >
            Chats
          </a>
          <a
            href="/dashboard/pairing"
            {...stylex.attrs(styles.mobileNavBtn, currentPage() === 'pairing' && styles.mobileNavBtnActive)}
          >
            Pairing
          </a>
        </nav>
      </Show>

      <SessionDrawer
        session={selectedSession()}
        range={range()}
        now={now()}
        onClose={() => setSelectedKey(null)}
        onCopy={copyText}
      />

      <div {...stylex.attrs(styles.toastHost)} aria-live="polite">
        <Show when={toastState()}>
          {(t) => (
            <div {...stylex.attrs(styles.toast, t().isError && styles.toastErr)} role="status">
              {t().text}
            </div>
          )}
        </Show>
      </div>
    </Show>
  );
}
