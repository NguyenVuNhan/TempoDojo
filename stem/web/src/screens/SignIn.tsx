import { useState, type FormEvent } from 'react';
import { accounts } from '../accounts';
import type { Me } from '../session';

export function SignIn({
  needsSetup,
  name,
  onDone,
}: {
  needsSetup: boolean;
  name?: string;
  onDone: (me: Me) => void;
}) {
  const [code, setCode] = useState('');
  const [userName, setUserName] = useState(name ?? '');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const me = needsSetup
        ? await accounts.setup(code, userName, password)
        : await accounts.signIn(userName, password);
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

  return (
    <main className="door">
      <form className="door-form" onSubmit={(event) => void handleSubmit(event)}>
        <h1>{needsSetup ? 'Set up the app' : 'Sign in'}</h1>
        {needsSetup && <p>The code is in the app&apos;s log on the NAS.</p>}
        {needsSetup && (
          <label className="field">
            <span>Setup code</span>
            <input
              type="text"
              value={code}
              onChange={(event) => setCode(event.target.value)}
              autoComplete="one-time-code"
            />
          </label>
        )}
        <label className="field">
          <span>Name</span>
          <input
            type="text"
            value={userName}
            onChange={(event) => setUserName(event.target.value)}
            autoComplete="username"
          />
        </label>
        <label className="field">
          <span>Password</span>
          <input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete={needsSetup ? 'new-password' : 'current-password'}
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <button type="submit" className="primary" disabled={busy}>
          {needsSetup ? 'Create owner account' : 'Sign in'}
        </button>
      </form>
    </main>
  );
}
