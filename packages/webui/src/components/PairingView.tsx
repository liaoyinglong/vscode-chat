import * as stylex from '@stylexjs/stylex';
import { For, Show, createMemo, createSignal, onMount } from 'solid-js';
import { renderSVG } from 'uqr';
import type { AuthState, KnownWorkspaceItem, PairingOverview } from '../types';
import { fmtAgo } from '../utils';

const styles = stylex.create({
  stack: {
    display: 'flex',
    flexDirection: 'column',
    gap: 16,
  },
  card: {
    backgroundColor: 'var(--surface)',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    borderRadius: 10,
    padding: 18,
    display: 'flex',
    flexDirection: 'column',
    gap: 12,
  },
  cardHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    flexWrap: 'wrap',
  },
  title: {
    fontSize: 14,
    fontWeight: 600,
    color: 'var(--text)',
  },
  desc: {
    fontSize: 12,
    color: 'var(--muted)',
    lineHeight: 1.5,
  },
  row: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  input: {
    flex: 1,
    minWidth: 180,
    height: 36,
    paddingInline: 10,
    borderRadius: 7,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line-strong)',
    backgroundColor: 'var(--bg)',
    color: 'var(--text)',
    outline: 'none',
  },
  btn: {
    height: 36,
    paddingInline: 12,
    borderRadius: 7,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line-strong)',
    backgroundColor: 'var(--surface)',
    color: 'var(--text)',
    fontSize: 12,
    fontWeight: 500,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    ':active': {
      transform: 'scale(0.97)',
    },
  },
  btnPrimary: {
    backgroundColor: 'var(--accent)',
    borderColor: 'var(--accent)',
    color: '#FFFFFF',
  },
  btnDanger: {
    color: 'var(--danger)',
    borderColor: 'color-mix(in srgb, var(--danger) 35%, var(--line))',
  },
  togglePill: {
    height: 32,
    paddingInline: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line-strong)',
    backgroundColor: 'transparent',
    color: 'var(--muted)',
    fontSize: 12,
    fontWeight: 500,
    cursor: 'pointer',
  },
  togglePillOn: {
    borderColor: 'var(--accent)',
    color: 'var(--accent)',
    backgroundColor: 'color-mix(in srgb, var(--accent) 10%, transparent)',
  },
  qrBox: {
    display: 'flex',
    alignItems: 'center',
    gap: 16,
    flexWrap: 'wrap',
    padding: 14,
    borderRadius: 8,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    backgroundColor: 'var(--bg)',
  },
  qrSvgWrap: {
    width: 176,
    height: 176,
    padding: 8,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  qrMeta: {
    flex: 1,
    minWidth: 200,
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
  },
  urlText: {
    fontFamily: 'var(--font-mono)',
    fontSize: 11,
    color: 'var(--text)',
    wordBreak: 'break-all',
    padding: 8,
    borderRadius: 6,
    backgroundColor: 'var(--surface)',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
  },
  list: {
    display: 'flex',
    flexDirection: 'column',
  },
  listItem: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingBlock: 10,
    borderBottomWidth: 1,
    borderBottomStyle: 'solid',
    borderBottomColor: 'var(--line)',
  },
  itemMain: {
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: 2,
  },
  itemTitle: {
    fontSize: 13,
    fontWeight: 500,
    color: 'var(--text)',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  itemSub: {
    fontSize: 11,
    color: 'var(--muted)',
    fontFamily: 'var(--font-mono)',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  note: {
    fontSize: 12,
    color: 'var(--warn)',
  },
});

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

  const toggleLan = async () => {
    const current = pairing()?.lan.lanEnabled ?? false;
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
    <div {...stylex.props(styles.stack)}>
      <section {...stylex.props(styles.card)}>
        <div {...stylex.props(styles.cardHeader)}>
          <div>
            <h2 {...stylex.props(styles.title)}>Workspaces</h2>
            <p {...stylex.props(styles.desc)}>
              Tracked workspaces plus any folder paths you add manually.
            </p>
          </div>
        </div>
        <form {...stylex.props(styles.row)} onSubmit={(ev) => void addWorkspace(ev)}>
          <input
            {...stylex.props(styles.input)}
            type="text"
            placeholder="/path/to/project"
            autocapitalize="none"
            autocorrect="off"
            value={newPath()}
            onInput={(ev) => setNewPath(ev.currentTarget.value)}
          />
          <button {...stylex.props(styles.btn, styles.btnPrimary)} type="submit" disabled={busy()}>
            Add path
          </button>
        </form>
        <div {...stylex.props(styles.list)}>
          <For
            each={props.workspaces}
            fallback={<p {...stylex.props(styles.desc)}>No workspaces registered yet.</p>}
          >
            {(ws) => (
              <div {...stylex.props(styles.listItem)}>
                <div {...stylex.props(styles.itemMain)}>
                  <span {...stylex.props(styles.itemTitle)}>
                    {ws.name} {ws.isActive ? '· active' : ''}
                  </span>
                  <span {...stylex.props(styles.itemSub)}>{ws.cwd}</span>
                </div>
                <div {...stylex.props(styles.row)}>
                  <button
                    {...stylex.props(styles.btn)}
                    type="button"
                    onClick={() => props.onOpenWorkspaceChat(ws.cwd)}
                  >
                    Chat
                  </button>
                  <button
                    {...stylex.props(styles.btn, styles.btnDanger)}
                    type="button"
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
          <section {...stylex.props(styles.card)}>
            <h2 {...stylex.props(styles.title)}>Paired device</h2>
            <p {...stylex.props(styles.desc)}>
              Token management is only available from localhost on your computer.
            </p>
            <div>
              <button {...stylex.props(styles.btn, styles.btnDanger)} type="button" onClick={() => void logout()}>
                Unpair this device
              </button>
            </div>
          </section>
        }
      >
        <section {...stylex.props(styles.card)}>
          <div {...stylex.props(styles.cardHeader)}>
            <div>
              <h2 {...stylex.props(styles.title)}>LAN Access & Phone Pairing</h2>
              <p {...stylex.props(styles.desc)}>
                Allow devices on the same WiFi to connect with a revocable pairing token.
              </p>
            </div>
            <button
              {...stylex.props(styles.togglePill, pairing()?.lan.lanEnabled && styles.togglePillOn)}
              type="button"
              disabled={busy()}
              onClick={() => void toggleLan()}
            >
              {pairing()?.lan.lanEnabled ? 'LAN: On' : 'LAN: Off'}
            </button>
          </div>

          <Show when={pairing()?.lan.bindHost === '127.0.0.1'}>
            <p {...stylex.props(styles.note)}>
              Daemon is currently bound to 127.0.0.1. To accept WiFi connections from a phone, start duneagent with <code>--host 0.0.0.0</code>.
            </p>
          </Show>

          <form {...stylex.props(styles.row)} onSubmit={(ev) => void createToken(ev)}>
            <input
              {...stylex.props(styles.input)}
              type="text"
              placeholder="Device label (e.g. iPhone)"
              value={label()}
              onInput={(ev) => setLabel(ev.currentTarget.value)}
            />
            <button {...stylex.props(styles.btn, styles.btnPrimary)} type="submit" disabled={busy()}>
              New pairing QR
            </button>
          </form>

          <Show when={createdUrl()}>
            {(url) => (
              <div {...stylex.props(styles.qrBox)}>
                {/* eslint-disable-next-line solid/no-innerhtml */}
                <div {...stylex.props(styles.qrSvgWrap)} innerHTML={qrSvg()} />
                <div {...stylex.props(styles.qrMeta)}>
                  <div {...stylex.props(styles.title)}>Scan on your phone</div>
                  <div {...stylex.props(styles.urlText)}>{url()}</div>
                  <div {...stylex.props(styles.row)}>
                    <button
                      {...stylex.props(styles.btn)}
                      type="button"
                      onClick={() => props.onCopy(url(), 'Pairing link copied')}
                    >
                      Copy link
                    </button>
                    <button
                      {...stylex.props(styles.btn)}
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

          <div {...stylex.props(styles.list)}>
            <For
              each={pairing()?.tokens ?? []}
              fallback={<p {...stylex.props(styles.desc)}>No pairing tokens created yet.</p>}
            >
              {(tok) => (
                <div {...stylex.props(styles.listItem)}>
                  <div {...stylex.props(styles.itemMain)}>
                    <span {...stylex.props(styles.itemTitle)}>{tok.label}</span>
                    <span {...stylex.props(styles.itemSub)}>
                      {tok.tokenPrefix}… · created {fmtAgo(tok.createdAt)}
                      {tok.lastUsedAt ? ` · used ${fmtAgo(tok.lastUsedAt)}` : ''}
                    </span>
                  </div>
                  <button
                    {...stylex.props(styles.btn, styles.btnDanger)}
                    type="button"
                    disabled={busy()}
                    onClick={() => void revokeToken(tok.id)}
                  >
                    Revoke
                  </button>
                </div>
              )}
            </For>
          </div>
        </section>
      </Show>
    </div>
  );
}
