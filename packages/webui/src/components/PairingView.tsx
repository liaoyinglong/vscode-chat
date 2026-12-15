import * as stylex from '@stylexjs/stylex';
import { For, Show, createMemo, createSignal, onMount } from 'solid-js';
import { renderSVG } from 'uqr';
import type { AuthState, KnownWorkspaceItem, PairingOverview } from '../types';
import { fmtAgo } from '../utils';

const styles = stylex.create({
  page: {
    display: 'flex',
    flexDirection: 'column',
    gap: 32,
  },
  section: {
    display: 'flex',
    flexDirection: 'column',
    gap: 12,
  },
  sectionHead: {
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 16,
  },
  sectionHeadLeft: {
    display: 'flex',
    flexDirection: 'column',
    gap: 3,
    minWidth: 0,
  },
  titleRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
  },
  title: {
    fontSize: 13,
    fontWeight: 600,
    letterSpacing: '-0.01em',
    color: 'var(--text)',
  },
  count: {
    fontSize: 12,
    color: 'var(--faint)',
    fontVariantNumeric: 'tabular-nums',
  },
  desc: {
    fontSize: 12,
    color: 'var(--muted)',
    lineHeight: 1.45,
  },
  formRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
  },
  input: {
    flex: 1,
    minWidth: 0,
    height: 32,
    paddingInline: 10,
    borderRadius: 6,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line-strong)',
    backgroundColor: 'var(--surface)',
    color: 'var(--text)',
    fontSize: 12.5,
    outline: 'none',
    transition: 'border-color 140ms ease, box-shadow 140ms ease',
    '::placeholder': {
      color: 'var(--faint)',
    },
    ':focus': {
      borderColor: 'var(--accent)',
      boxShadow: '0 0 0 2px color-mix(in srgb, var(--accent) 18%, transparent)',
    },
  },
  inputMono: {
    fontFamily: 'var(--font-mono)',
    fontSize: 12,
  },
  btn: {
    height: 32,
    paddingInline: 12,
    borderRadius: 6,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line-strong)',
    backgroundColor: 'var(--surface)',
    color: 'var(--text)',
    fontSize: 12,
    fontWeight: 500,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    flexShrink: 0,
    transition:
      'transform 140ms var(--ease-out), background-color 140ms ease, border-color 140ms ease, color 140ms ease',
    ':hover': {
      '@media (hover: hover) and (pointer: fine)': {
        backgroundColor: 'var(--hover)',
        borderColor: 'var(--line-strong)',
      },
    },
    ':active': {
      transform: 'scale(0.97)',
    },
    ':disabled': {
      opacity: 0.5,
      cursor: 'not-allowed',
      transform: 'none',
    },
  },
  btnSm: {
    height: 28,
    paddingInline: 10,
    fontSize: 12,
  },
  btnPrimary: {
    backgroundColor: 'var(--accent)',
    borderColor: 'var(--accent)',
    color: '#FFFFFF',
    ':hover': {
      '@media (hover: hover) and (pointer: fine)': {
        backgroundColor: 'color-mix(in srgb, var(--accent) 88%, #000000)',
        borderColor: 'color-mix(in srgb, var(--accent) 88%, #000000)',
      },
    },
  },
  btnGhost: {
    borderColor: 'transparent',
    backgroundColor: 'transparent',
    color: 'var(--muted)',
    ':hover': {
      '@media (hover: hover) and (pointer: fine)': {
        backgroundColor: 'var(--hover)',
        color: 'var(--text)',
        borderColor: 'transparent',
      },
    },
  },
  btnGhostDanger: {
    borderColor: 'transparent',
    backgroundColor: 'transparent',
    color: 'var(--muted)',
    ':hover': {
      '@media (hover: hover) and (pointer: fine)': {
        backgroundColor: 'color-mix(in srgb, var(--danger) 10%, transparent)',
        color: 'var(--danger)',
        borderColor: 'transparent',
      },
    },
  },
  btnDangerSubtle: {
    color: 'var(--danger)',
    borderColor: 'color-mix(in srgb, var(--danger) 35%, var(--line))',
    backgroundColor: 'transparent',
    ':hover': {
      '@media (hover: hover) and (pointer: fine)': {
        backgroundColor: 'color-mix(in srgb, var(--danger) 8%, transparent)',
        borderColor: 'color-mix(in srgb, var(--danger) 50%, var(--line))',
      },
    },
  },
  switchBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 8,
    paddingBlock: 4,
    paddingInline: 0,
    borderWidth: 0,
    backgroundColor: 'transparent',
    cursor: 'pointer',
    flexShrink: 0,
    color: 'var(--muted)',
    fontSize: 12,
    fontWeight: 500,
    transition: 'color 140ms ease',
    ':disabled': {
      opacity: 0.5,
      cursor: 'not-allowed',
    },
  },
  switchBtnOn: {
    color: 'var(--text)',
  },
  switchTrack: {
    width: 32,
    height: 18,
    borderRadius: 999,
    padding: 2,
    display: 'inline-flex',
    alignItems: 'center',
    backgroundColor: 'var(--surface-sunken)',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line-strong)',
    transition: 'background-color 180ms ease, border-color 180ms ease',
  },
  switchTrackOn: {
    backgroundColor: 'var(--accent)',
    borderColor: 'var(--accent)',
  },
  switchThumb: {
    width: 12,
    height: 12,
    borderRadius: '50%',
    backgroundColor: 'var(--muted)',
    transform: 'translateX(0px)',
    transition: 'transform 180ms var(--ease-out), background-color 180ms ease',
  },
  switchThumbOn: {
    backgroundColor: '#FFFFFF',
    transform: 'translateX(14px)',
  },
  sheet: {
    backgroundColor: 'var(--surface)',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    borderRadius: 8,
    overflow: 'hidden',
    display: 'flex',
    flexDirection: 'column',
  },
  listItem: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 16,
    paddingBlock: 11,
    paddingInline: 14,
    transition: 'background-color 140ms ease',
    ':hover': {
      '@media (hover: hover) and (pointer: fine)': {
        backgroundColor: 'var(--hover)',
      },
    },
  },
  listItemDivider: {
    borderTopWidth: 1,
    borderTopStyle: 'solid',
    borderTopColor: 'var(--line)',
  },
  itemLeading: {
    display: 'flex',
    alignItems: 'center',
    gap: 11,
    minWidth: 0,
    flex: 1,
  },
  itemIconBox: {
    width: 28,
    height: 28,
    borderRadius: 6,
    backgroundColor: 'var(--surface-sunken)',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    color: 'var(--muted)',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  itemMain: {
    minWidth: 0,
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    gap: 2,
  },
  itemTitleRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    minWidth: 0,
  },
  itemTitle: {
    fontSize: 13,
    fontWeight: 500,
    color: 'var(--text)',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    minWidth: 0,
  },
  activeBadge: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 5,
    fontSize: 11,
    fontWeight: 500,
    color: 'var(--vscode-testing-iconPassed)',
    flexShrink: 0,
  },
  activeDot: {
    width: 6,
    height: 6,
    borderRadius: '50%',
    backgroundColor: 'var(--vscode-testing-iconPassed)',
    flexShrink: 0,
  },
  itemSub: {
    fontSize: 11.5,
    color: 'var(--muted)',
    fontFamily: 'var(--font-mono)',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  itemMeta: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    fontSize: 11.5,
    color: 'var(--muted)',
    fontVariantNumeric: 'tabular-nums',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  tokenChip: {
    fontFamily: 'var(--font-mono)',
    fontSize: 11,
    color: 'var(--text)',
    backgroundColor: 'var(--surface-sunken)',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    borderRadius: 4,
    paddingBlock: 1,
    paddingInline: 5,
    flexShrink: 0,
  },
  itemActions: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    flexShrink: 0,
  },
  emptyState: {
    paddingBlock: 24,
    paddingInline: 16,
    textAlign: 'center',
    fontSize: 12.5,
    color: 'var(--faint)',
  },
  noteBanner: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    paddingBlock: 9,
    paddingInline: 12,
    borderRadius: 6,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--warn) 35%, var(--line))',
    backgroundColor: 'color-mix(in srgb, var(--warn) 7%, transparent)',
    color: 'var(--warn)',
    fontSize: 12,
    lineHeight: 1.45,
  },
  inlineCode: {
    fontFamily: 'var(--font-mono)',
    fontSize: 11,
    paddingBlock: 1,
    paddingInline: 5,
    borderRadius: 4,
    backgroundColor: 'color-mix(in srgb, var(--warn) 14%, transparent)',
    color: 'var(--text)',
    whiteSpace: 'nowrap',
  },
  qrBox: {
    display: 'flex',
    alignItems: 'center',
    gap: 18,
    flexWrap: 'wrap',
    padding: 16,
    borderRadius: 8,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'color-mix(in srgb, var(--accent) 28%, var(--line))',
    backgroundColor: 'var(--surface)',
    opacity: 1,
    transform: 'translateY(0) scale(1)',
    transition: 'opacity 180ms var(--ease-out), transform 180ms var(--ease-out)',
    '@starting-style': {
      opacity: 0,
      transform: 'translateY(4px) scale(0.98)',
    },
  },
  qrSvgWrap: {
    width: 148,
    height: 148,
    padding: 8,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  qrMeta: {
    flex: 1,
    minWidth: 220,
    display: 'flex',
    flexDirection: 'column',
    gap: 10,
  },
  qrHeading: {
    display: 'flex',
    flexDirection: 'column',
    gap: 2,
  },
  urlText: {
    fontFamily: 'var(--font-mono)',
    fontSize: 11.5,
    color: 'var(--text)',
    wordBreak: 'break-all',
    paddingBlock: 8,
    paddingInline: 10,
    borderRadius: 6,
    backgroundColor: 'var(--bg)',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    lineHeight: 1.45,
  },
  qrActions: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  fallbackCard: {
    backgroundColor: 'var(--surface)',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    borderRadius: 8,
    padding: 16,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 16,
    flexWrap: 'wrap',
  },
});

function FolderIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.4"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.6a1 1 0 0 1 .76.35L7.9 4.65A1 1 0 0 0 8.66 5H12.5A1.5 1.5 0 0 1 14 6.5v5A1.5 1.5 0 0 1 12.5 13h-9A1.5 1.5 0 0 1 2 11.5v-7Z" />
    </svg>
  );
}

function PhoneIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.4"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <rect x="4.5" y="1.75" width="7" height="12.5" rx="1.5" />
      <path d="M7.25 11.75h1.5" />
    </svg>
  );
}

function QrIcon() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.4"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <rect x="2" y="2" width="4.5" height="4.5" rx="0.8" />
      <rect x="9.5" y="2" width="4.5" height="4.5" rx="0.8" />
      <rect x="2" y="9.5" width="4.5" height="4.5" rx="0.8" />
      <path d="M10 10h1.5v1.5H10zM12.5 12.5H14V14h-1.5zM10 13.5h1.2M13.5 10v1.2" />
    </svg>
  );
}

function CopyIcon() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.4"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.4" />
      <path d="M10.5 5.5V4A1.5 1.5 0 0 0 9 2.5H4A1.5 1.5 0 0 0 2.5 4v5A1.5 1.5 0 0 0 4 10.5h1.5" />
    </svg>
  );
}

function WarnIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.4"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      style={{ 'flex-shrink': '0' }}
    >
      <path d="M8 2.2 14.2 13H1.8L8 2.2Z" />
      <path d="M8 6.4v3.1M8 11.3v.1" />
    </svg>
  );
}

export interface PairingViewProps {
  auth: AuthState;
  workspaces: KnownWorkspaceItem[];
  onRefreshWorkspaces: () => Promise<void>;
  onNotify: (msg: string, isError?: boolean) => void;
  onCopy: (text: string, label?: string) => void;
  onOpenWorkspaceChat: (cwd: string) => void;
}

export function PairingView(props: PairingViewProps) {
  const [pairing, setPairing] = createSignal<PairingOverview | null>(null);
  const [label, setLabel] = createSignal('Phone');
  const [createdUrl, setCreatedUrl] = createSignal<string | null>(null);
  const [newPath, setNewPath] = createSignal('');
  const [busy, setBusy] = createSignal(false);

  const loadPairing = async () => {
    if (!props.auth.isLoopback) {
      return;
    }
    try {
      const res = await fetch('/api/pairing');
      if (!res.ok) {
        return;
      }
      setPairing((await res.json()) as PairingOverview);
    } catch {
      // ignore transient errors
    }
  };

  onMount(() => {
    void loadPairing();
    void props.onRefreshWorkspaces();
  });

  const qrSvg = createMemo(() => {
    const url = createdUrl();
    if (!url) return '';
    return renderSVG(url, { border: 1, pixelSize: 4 });
  });

  const lanEnabled = () => pairing()?.lan.lanEnabled ?? false;
  const tokens = () => pairing()?.tokens ?? [];

  const toggleLan = async () => {
    const current = lanEnabled();
    setBusy(true);
    try {
      const res = await fetch('/api/pairing/lan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: !current }),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      await loadPairing();
      props.onNotify(!current ? 'LAN access enabled' : 'LAN access disabled');
    } catch (err) {
      props.onNotify(`Failed to update LAN: ${err instanceof Error ? err.message : String(err)}`, true);
    } finally {
      setBusy(false);
    }
  };

  const createToken = async (ev: Event) => {
    ev.preventDefault();
    setBusy(true);
    try {
      const res = await fetch('/api/pairing/tokens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: label().trim() || 'Phone' }),
      });
      const body = (await res.json()) as {
        error?: string;
        pairingUrls?: string[];
        localhostUrl?: string;
      };
      if (!res.ok) {
        throw new Error(body.error || `HTTP ${res.status}`);
      }
      const primary = body.pairingUrls?.[0] ?? body.localhostUrl ?? null;
      setCreatedUrl(primary);
      await loadPairing();
      props.onNotify('Pairing token created');
    } catch (err) {
      props.onNotify(`Failed to create token: ${err instanceof Error ? err.message : String(err)}`, true);
    } finally {
      setBusy(false);
    }
  };

  const revokeToken = async (id: string) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/pairing/tokens/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      await loadPairing();
      props.onNotify('Token revoked');
    } catch (err) {
      props.onNotify(`Failed to revoke: ${err instanceof Error ? err.message : String(err)}`, true);
    } finally {
      setBusy(false);
    }
  };

  const addWorkspace = async (ev: Event) => {
    ev.preventDefault();
    const cwd = newPath().trim();
    if (!cwd) return;
    setBusy(true);
    try {
      const res = await fetch('/api/workspaces', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cwd }),
      });
      const body = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(body.error || `HTTP ${res.status}`);
      }
      setNewPath('');
      await props.onRefreshWorkspaces();
      props.onNotify('Workspace added');
    } catch (err) {
      props.onNotify(err instanceof Error ? err.message : String(err), true);
    } finally {
      setBusy(false);
    }
  };

  const removeWorkspace = async (cwd: string) => {
    setBusy(true);
    try {
      await fetch('/api/workspaces', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cwd }),
      });
      await props.onRefreshWorkspaces();
      props.onNotify('Workspace removed');
    } catch (err) {
      props.onNotify(err instanceof Error ? err.message : String(err), true);
    } finally {
      setBusy(false);
    }
  };

  const logout = async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    window.location.reload();
  };

  return (
    <div {...stylex.props(styles.page)}>
      <section {...stylex.props(styles.section)}>
        <div {...stylex.props(styles.sectionHead)}>
          <div {...stylex.props(styles.sectionHeadLeft)}>
            <div {...stylex.props(styles.titleRow)}>
              <h2 {...stylex.props(styles.title)}>Workspaces</h2>
              <span {...stylex.props(styles.count)}>{props.workspaces.length}</span>
            </div>
            <p {...stylex.props(styles.desc)}>
              Tracked workspaces plus any folder paths you add manually.
            </p>
          </div>
        </div>

        <form {...stylex.props(styles.formRow)} onSubmit={(ev) => void addWorkspace(ev)}>
          <input
            {...stylex.props(styles.input, styles.inputMono)}
            type="text"
            placeholder="/path/to/project"
            autocapitalize="none"
            autocorrect="off"
            value={newPath()}
            onInput={(ev) => setNewPath(ev.currentTarget.value)}
          />
          <button
            {...stylex.props(styles.btn, styles.btnPrimary)}
            type="submit"
            disabled={busy() || !newPath().trim()}
          >
            Add path
          </button>
        </form>

        <div {...stylex.props(styles.sheet)}>
          <For
            each={props.workspaces}
            fallback={<p {...stylex.props(styles.emptyState)}>No workspaces registered yet.</p>}
          >
            {(ws, idx) => (
              <div {...stylex.props(styles.listItem, idx() > 0 && styles.listItemDivider)}>
                <div {...stylex.props(styles.itemLeading)}>
                  <span {...stylex.props(styles.itemIconBox)}>
                    <FolderIcon />
                  </span>
                  <div {...stylex.props(styles.itemMain)}>
                    <div {...stylex.props(styles.itemTitleRow)}>
                      <span {...stylex.props(styles.itemTitle)} title={ws.name}>
                        {ws.name}
                      </span>
                      <Show when={ws.isActive}>
                        <span {...stylex.props(styles.activeBadge)}>
                          <span {...stylex.props(styles.activeDot)} />
                          active
                        </span>
                      </Show>
                    </div>
                    <span {...stylex.props(styles.itemSub)} title={ws.cwd}>
                      {ws.cwd}
                    </span>
                  </div>
                </div>
                <div {...stylex.props(styles.itemActions)}>
                  <button
                    {...stylex.props(styles.btn, styles.btnSm)}
                    type="button"
                    onClick={() => props.onOpenWorkspaceChat(ws.cwd)}
                  >
                    Chat
                  </button>
                  <button
                    {...stylex.props(styles.btn, styles.btnSm, styles.btnGhostDanger)}
                    type="button"
                    disabled={busy()}
                    onClick={() => void removeWorkspace(ws.cwd)}
                  >
                    Remove
                  </button>
                </div>
              </div>
            )}
          </For>
        </div>
      </section>

      <Show
        when={props.auth.isLoopback}
        fallback={
          <section {...stylex.props(styles.section)}>
            <div {...stylex.props(styles.fallbackCard)}>
              <div {...stylex.props(styles.sectionHeadLeft)}>
                <h2 {...stylex.props(styles.title)}>Paired device</h2>
                <p {...stylex.props(styles.desc)}>
                  Token management is only available from localhost on your computer.
                </p>
              </div>
              <button
                {...stylex.props(styles.btn, styles.btnSm, styles.btnDangerSubtle)}
                type="button"
                onClick={() => void logout()}
              >
                Unpair this device
              </button>
            </div>
          </section>
        }
      >
        <section {...stylex.props(styles.section)}>
          <div {...stylex.props(styles.sectionHead)}>
            <div {...stylex.props(styles.sectionHeadLeft)}>
              <div {...stylex.props(styles.titleRow)}>
                <h2 {...stylex.props(styles.title)}>LAN Access & Phone Pairing</h2>
                <span {...stylex.props(styles.count)}>{tokens().length}</span>
              </div>
              <p {...stylex.props(styles.desc)}>
                Allow devices on the same WiFi to connect with a revocable pairing token.
              </p>
            </div>
            <button
              {...stylex.props(styles.switchBtn, lanEnabled() && styles.switchBtnOn)}
              type="button"
              role="switch"
              aria-checked={lanEnabled()}
              disabled={busy()}
              onClick={() => void toggleLan()}
            >
              <span>{lanEnabled() ? 'LAN on' : 'LAN off'}</span>
              <span {...stylex.props(styles.switchTrack, lanEnabled() && styles.switchTrackOn)}>
                <span {...stylex.props(styles.switchThumb, lanEnabled() && styles.switchThumbOn)} />
              </span>
            </button>
          </div>

          <Show when={pairing()?.lan.bindHost === '127.0.0.1'}>
            <div {...stylex.props(styles.noteBanner)} role="status">
              <WarnIcon />
              <span>
                Daemon is bound to <code {...stylex.props(styles.inlineCode)}>127.0.0.1</code>. Start{' '}
                <code {...stylex.props(styles.inlineCode)}>duneagent --host 0.0.0.0</code> to accept WiFi connections.
              </span>
            </div>
          </Show>

          <form {...stylex.props(styles.formRow)} onSubmit={(ev) => void createToken(ev)}>
            <input
              {...stylex.props(styles.input)}
              type="text"
              placeholder="Device label (e.g. iPhone)"
              value={label()}
              onInput={(ev) => setLabel(ev.currentTarget.value)}
            />
            <button
              {...stylex.props(styles.btn, styles.btnPrimary)}
              type="submit"
              disabled={busy()}
            >
              <QrIcon />
              New pairing QR
            </button>
          </form>

          <Show when={createdUrl()}>
            {(url) => (
              <div {...stylex.props(styles.qrBox)}>
                {/* eslint-disable-next-line solid/no-innerhtml */}
                <div {...stylex.props(styles.qrSvgWrap)} innerHTML={qrSvg()} />
                <div {...stylex.props(styles.qrMeta)}>
                  <div {...stylex.props(styles.qrHeading)}>
                    <div {...stylex.props(styles.title)}>Scan on your phone</div>
                    <p {...stylex.props(styles.desc)}>
                      Make sure your device is on the same WiFi network.
                    </p>
                  </div>
                  <div {...stylex.props(styles.urlText)}>{url()}</div>
                  <div {...stylex.props(styles.qrActions)}>
                    <button
                      {...stylex.props(styles.btn, styles.btnSm)}
                      type="button"
                      onClick={() => props.onCopy(url(), 'Pairing link copied')}
                    >
                      <CopyIcon />
                      Copy link
                    </button>
                    <button
                      {...stylex.props(styles.btn, styles.btnSm, styles.btnGhost)}
                      type="button"
                      onClick={() => setCreatedUrl(null)}
                    >
                      Hide
                    </button>
                  </div>
                </div>
              </div>
            )}
          </Show>

          <div {...stylex.props(styles.sheet)}>
            <For
              each={tokens()}
              fallback={<p {...stylex.props(styles.emptyState)}>No pairing tokens created yet.</p>}
            >
              {(tok, idx) => (
                <div {...stylex.props(styles.listItem, idx() > 0 && styles.listItemDivider)}>
                  <div {...stylex.props(styles.itemLeading)}>
                    <span {...stylex.props(styles.itemIconBox)}>
                      <PhoneIcon />
                    </span>
                    <div {...stylex.props(styles.itemMain)}>
                      <span {...stylex.props(styles.itemTitle)}>{tok.label}</span>
                      <div {...stylex.props(styles.itemMeta)}>
                        <span {...stylex.props(styles.tokenChip)}>{tok.tokenPrefix}…</span>
                        <span>created {fmtAgo(tok.createdAt)}</span>
                        <Show when={tok.lastUsedAt}>
                          <span>· used {fmtAgo(tok.lastUsedAt)}</span>
                        </Show>
                      </div>
                    </div>
                  </div>
                  <div {...stylex.props(styles.itemActions)}>
                    <button
                      {...stylex.props(styles.btn, styles.btnSm, styles.btnGhostDanger)}
                      type="button"
                      disabled={busy()}
                      onClick={() => void revokeToken(tok.id)}
                    >
                      Revoke
                    </button>
                  </div>
                </div>
              )}
            </For>
          </div>
        </section>
      </Show>
    </div>
  );
}
