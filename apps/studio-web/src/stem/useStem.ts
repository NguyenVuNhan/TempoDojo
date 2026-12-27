import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StemError, type StemApi } from '@tempodojo/stem-player';
import type { KvRepository } from '@tempodojo/storage';
import { deviceLabel } from './device-label';
import type { Stem, StemAccess } from './types';

const STEM_KEY = 'stem';

interface StoredName {
  name: string;
}

interface StoredSignedOut {
  signedOut: true;
}

function isStoredName(value: unknown): value is StoredName {
  return (
    typeof value === 'object' &&
    value !== null &&
    'name' in value &&
    typeof (value as { name: unknown }).name === 'string'
  );
}

function isStoredSignedOut(value: unknown): value is StoredSignedOut {
  return (
    typeof value === 'object' &&
    value !== null &&
    'signedOut' in value &&
    (value as { signedOut: unknown }).signedOut === true
  );
}

function isInstalled(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches
  );
}

/** Tracks this device's STEM activation state using the `stem` kv entry. */
export function useStem(kv: KvRepository, api: StemApi | null): Stem | null {
  const [access, setAccess] = useState<StemAccess>({ kind: 'loading' });
  const genRef = useRef(0);

  const signedOut = useCallback(() => {
    genRef.current += 1;
    setAccess({ kind: 'signed-out' });
    void kv.set(STEM_KEY, { signedOut: true });
  }, [kv]);

  useEffect(() => {
    if (!api) return;
    let cancelled = false;
    const gen = genRef.current;

    void kv.get(STEM_KEY).then((stored) => {
      if (cancelled || genRef.current !== gen) return;

      if (isStoredName(stored)) {
        setAccess({ kind: 'on', name: stored.name });
        void api.me().catch((err: unknown) => {
          if (cancelled || genRef.current !== gen) return;
          if (err instanceof StemError && err.kind === 'signed-out') {
            signedOut();
          }
        });
      } else if (isStoredSignedOut(stored)) {
        setAccess({ kind: 'signed-out' });
      } else {
        setAccess({ kind: 'off' });
      }
    });

    return () => {
      cancelled = true;
    };
  }, [kv, api, signedOut]);

  const activate = useCallback(
    async (code: string) => {
      if (!api) return;
      const { name } = await api.activate(code, deviceLabel(navigator, isInstalled()));
      genRef.current += 1;
      await kv.set(STEM_KEY, { name });
      setAccess({ kind: 'on', name });
    },
    [kv, api],
  );

  const turnOff = useCallback(async () => {
    if (!api) return;
    await api.deactivate();
    genRef.current += 1;
    await kv.set(STEM_KEY, null);
    setAccess({ kind: 'off' });
  }, [kv, api]);

  return useMemo(() => {
    if (!api) return null;
    return { access, api, activate, turnOff, signedOut };
  }, [access, api, activate, turnOff, signedOut]);
}
