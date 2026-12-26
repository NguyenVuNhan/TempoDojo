import { useCallback, useEffect, useState } from 'react';
import { accounts } from './accounts';

/** `open`: this app has no sign-in. */
export type Me = { name: string; owner: boolean; open?: boolean };

type SessionState = {
  me: Me | null;
  needsSetup: boolean;
  loading: boolean;
  error: string | null;
  expired: boolean;
};

const listeners = new Set<() => void>();

export function onSignedOut(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function reportSignedOut(): void {
  for (const listener of [...listeners]) {
    listener();
  }
}

export function useSession(): {
  me: Me | null;
  needsSetup: boolean;
  loading: boolean;
  error: string | null;
  expired: boolean;
  signedIn(me: Me): void;
  signOut(): Promise<void>;
} {
  const [state, setState] = useState<SessionState>({
    me: null,
    needsSetup: false,
    loading: true,
    error: null,
    expired: false,
  });

  useEffect(() => {
    let active = true;
    accounts
      .me()
      .then((result) => {
        if (!active) return;
        setState({
          me: result.me,
          needsSetup: result.needsSetup,
          loading: false,
          error: null,
          expired: false,
        });
      })
      .catch((err: unknown) => {
        if (!active) return;
        const message =
          err instanceof Error && err.message
            ? err.message
            : "Can't reach the app. Check your connection.";
        setState((prev) => ({
          ...prev,
          loading: false,
          error: message,
        }));
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    return onSignedOut(() => {
      setState((prev) => (prev.me ? { ...prev, expired: true } : prev));
    });
  }, []);

  const signedIn = useCallback((me: Me) => {
    setState((prev) => ({
      ...prev,
      me,
      needsSetup: false,
      loading: false,
      error: null,
      expired: false,
    }));
  }, []);

  const signOut = useCallback(async () => {
    await accounts.signOut();
    setState((prev) => ({ ...prev, me: null, expired: false }));
  }, []);

  return { ...state, signedIn, signOut };
}
