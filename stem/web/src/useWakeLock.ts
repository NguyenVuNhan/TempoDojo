import { useEffect } from 'react';

/** Keeps the screen awake while `on`, where the device allows it. */
export function useWakeLock(on: boolean): void {
  useEffect(() => {
    if (!on) return;
    const wakeLock = navigator.wakeLock;
    if (!wakeLock?.request) return;

    let cancelled = false;
    let sentinel: WakeLockSentinel | null = null;

    const requestLock = () => {
      wakeLock
        .request('screen')
        .then((lock) => {
          if (cancelled) {
            void lock.release().catch(() => {});
            return;
          }
          sentinel = lock;
        })
        .catch(() => {});
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        requestLock();
      } else {
        sentinel = null;
      }
    };

    requestLock();
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (sentinel) {
        const toRelease = sentinel;
        sentinel = null;
        void toRelease.release().catch(() => {});
      }
    };
  }, [on]);
}
