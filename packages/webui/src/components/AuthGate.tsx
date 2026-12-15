import * as stylex from '@stylexjs/stylex';
import { Show, createSignal } from 'solid-js';

const styles = stylex.create({
  wrap: {
    minHeight: '100dvh',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
    backgroundColor: 'var(--bg)',
  },
  card: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: 'var(--surface)',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line)',
    borderRadius: 12,
    padding: 24,
    display: 'flex',
    flexDirection: 'column',
    gap: 14,
  },
  title: {
    fontSize: 18,
    fontWeight: 600,
    color: 'var(--text)',
    letterSpacing: '-0.02em',
  },
  desc: {
    fontSize: 13,
    color: 'var(--muted)',
    lineHeight: 1.5,
  },
  input: {
    width: '100%',
    height: 40,
    paddingInline: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--line-strong)',
    backgroundColor: 'var(--bg)',
    color: 'var(--text)',
    outline: 'none',
  },
  btn: {
    height: 40,
    borderRadius: 8,
    borderWidth: 0,
    backgroundColor: 'var(--accent)',
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: 500,
    cursor: 'pointer',
    ':active': {
      transform: 'scale(0.98)',
    },
  },
  err: {
    fontSize: 12,
    color: 'var(--danger)',
  },
});

export interface AuthGateProps {
  lanEnabled: boolean;
  onPaired: () => void;
}

export function AuthGate(props: AuthGateProps) {
  const [token, setToken] = createSignal('');
  const [submitting, setSubmitting] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);

  const handleSubmit = async (ev: Event) => {
    ev.preventDefault();
    const trimmed = token().trim();
    if (!trimmed) {
      setError('Enter the pairing token from your computer.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: trimmed }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || 'Pairing failed');
      }
      props.onPaired();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div {...stylex.props(styles.wrap)}>
      <form {...stylex.props(styles.card)} onSubmit={(ev) => void handleSubmit(ev)}>
        <h1 {...stylex.props(styles.title)}>Dune</h1>
        <p {...stylex.props(styles.desc)}>
          {props.lanEnabled
            ? 'Scan the QR code from /dashboard/pairing on your computer, or paste a pairing token below.'
            : 'LAN access is currently disabled on the host daemon.'}
        </p>
        <Show when={props.lanEnabled}>
          <input
            {...stylex.props(styles.input)}
            type="password"
            placeholder="Pairing token"
            autocapitalize="none"
            autocorrect="off"
            value={token()}
            onInput={(ev) => setToken(ev.currentTarget.value)}
          />
          <button {...stylex.props(styles.btn)} type="submit" disabled={submitting()}>
            {submitting() ? 'Connecting…' : 'Connect'}
          </button>
        </Show>
        <Show when={error()}>
          <p {...stylex.props(styles.err)} role="alert">
            {error()}
          </p>
        </Show>
      </form>
    </div>
  );
}
