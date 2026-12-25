import { useEffect, useState, type FormEvent } from 'react';
import { accounts, Refused } from '../accounts';
import type { Me } from '../session';

type CheckState =
  | { kind: 'checking' }
  | { kind: 'ready'; name: string }
  | { kind: 'invalid' }
  | { kind: 'unreachable'; message: string };

export function Join({ secret, onDone }: { secret: string; onDone: (me: Me) => void }) {
  const [status, setStatus] = useState<CheckState>({ kind: 'checking' });
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [tries, setTries] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    history.replaceState(null, '', location.pathname);
  }, []);

  useEffect(() => {
    let active = true;
    setStatus({ kind: 'checking' });
    accounts
      .checkLink(secret)
      .then((result) => {
        if (active) setStatus({ kind: 'ready', name: result.name });
      })
      .catch((err: unknown) => {
        if (!active) return;
        if (err instanceof Refused && err.status === 404) setStatus({ kind: 'invalid' });
        else setStatus({ kind: 'unreachable', message: err instanceof Error ? err.message : String(err) });
      });
    return () => {
      active = false;
    };
  }, [secret, tries]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    if (password.length < 10) {
      setError('Use at least 10 characters.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const me = await accounts.join(secret, password);
      onDone(me);
    } catch (err: unknown) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : "Can't reach the app. Check your connection.",
      );
    } finally {
      setBusy(false);
    }
  };

  if (status.kind === 'checking') {
    return (
      <main className="door">
        <p>Checking link...</p>
      </main>
    );
  }

  if (status.kind === 'invalid') {
    return (
      <main className="door">
        <p role="alert">This link has expired or was already used. Ask for a new one.</p>
      </main>
    );
  }

  if (status.kind === 'unreachable') {
    return (
      <main className="door">
        <div className="door-form">
          <p role="alert">{status.message}</p>
          <button type="button" className="primary" onClick={() => setTries((n) => n + 1)}>
            Try again
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="door">
      <form className="door-form" onSubmit={(event) => void handleSubmit(event)}>
        <h1>{`Welcome, ${status.name}`}</h1>
        <p>Choose a password. Use at least 10 characters.</p>
        <label className="field">
          <span>Password</span>
          <input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="new-password"
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <button type="submit" className="primary" disabled={busy}>
          Start
        </button>
      </form>
    </main>
  );
}
