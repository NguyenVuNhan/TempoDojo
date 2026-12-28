import { useCallback, useEffect, useRef, useState } from 'react';

interface OrientationWithLock {
  lock?: (orientation: 'landscape') => Promise<void>;
  unlock?: () => void;
  addEventListener?: (type: string, listener: EventListener) => void;
  removeEventListener?: (type: string, listener: EventListener) => void;
}

export interface UseFillScreenOptions {
  /** True when fullscreen is available (split songs). */
  enabled: boolean;
  /** True while a modal sheet is open over fullscreen. */
  sheetOpen?: boolean;
}

export interface FillScreen {
  active: boolean;
  turned: boolean;
  enter: () => void;
  exit: () => void;
}

function getOrientation(): OrientationWithLock | undefined {
  return window.screen?.orientation as OrientationWithLock | undefined;
}

function isPortrait(): boolean {
  return window.innerHeight > window.innerWidth;
}

/**
 * Manages fullscreen playback: asks for browser fullscreen and landscape orientation lock
 * (silently tolerating missing/refused APIs), falls back to a CSS 90° turn when the page stays
 * taller than wide, and undoes everything on exit, Escape, system fullscreen exit, or page close.
 */
export function useFillScreen({ enabled, sheetOpen = false }: UseFillScreenOptions): FillScreen {
  const [active, setActive] = useState(false);
  const [turned, setTurned] = useState(false);

  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const activeRef = useRef(false);
  const mountedRef = useRef(true);
  const enteredFullscreenRef = useRef(false);
  const lockedOrientationRef = useRef(false);
  const sessionRef = useRef(0);

  const releaseHardware = useCallback(() => {
    sessionRef.current += 1;
    if (lockedOrientationRef.current) {
      lockedOrientationRef.current = false;
      try {
        getOrientation()?.unlock?.();
      } catch {
        // Silent fallback when orientation unlock is unsupported or refused.
      }
    }
    const hadFullscreen = enteredFullscreenRef.current;
    enteredFullscreenRef.current = false;
    if (hadFullscreen && document.fullscreenElement && typeof document.exitFullscreen === 'function') {
      try {
        void Promise.resolve(document.exitFullscreen()).catch(() => undefined);
      } catch {
        // Silent fallback when exitFullscreen throws synchronously.
      }
    }
  }, []);

  const exit = useCallback(() => {
    const wasActive = activeRef.current;
    activeRef.current = false;
    releaseHardware();
    if (wasActive && mountedRef.current) {
      setActive(false);
      setTurned(false);
    }
  }, [releaseHardware]);

  const enter = useCallback(() => {
    if (!enabledRef.current || activeRef.current) return;
    activeRef.current = true;
    setActive(true);
    setTurned(isPortrait());

    const session = ++sessionRef.current;
    const run = async () => {
      const target = document.documentElement;
      if (typeof target.requestFullscreen === 'function') {
        try {
          await target.requestFullscreen();
          if (sessionRef.current !== session || !activeRef.current || !mountedRef.current) {
            if (document.fullscreenElement && typeof document.exitFullscreen === 'function') {
              try {
                await document.exitFullscreen();
              } catch {
                // Silent fallback.
              }
            }
            return;
          }
          enteredFullscreenRef.current = true;
        } catch {
          // Refused or unsupported; stay in fill mode and fall back to CSS turn if needed.
        }
      }

      if (sessionRef.current !== session || !activeRef.current || !mountedRef.current) return;

      const orientation = getOrientation();
      if (typeof orientation?.lock === 'function') {
        try {
          await orientation.lock('landscape');
          if (sessionRef.current !== session || !activeRef.current || !mountedRef.current) {
            try {
              orientation.unlock?.();
            } catch {
              // Silent fallback.
            }
            return;
          }
          lockedOrientationRef.current = true;
        } catch {
          // Refused or unsupported; stay in fill mode and fall back to CSS turn if needed.
        }
      }

      if (sessionRef.current === session && activeRef.current && mountedRef.current) {
        setTurned(isPortrait());
      }
    };

    void run();
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      activeRef.current = false;
      releaseHardware();
    };
  }, [releaseHardware]);

  useEffect(() => {
    if (!enabled && activeRef.current) {
      exit();
    }
  }, [enabled, exit]);

  useEffect(() => {
    if (!active) return;

    const syncTurned = () => {
      if (activeRef.current) setTurned(isPortrait());
    };

    const onFullscreenChange = () => {
      if (document.fullscreenElement) {
        enteredFullscreenRef.current = true;
        syncTurned();
      } else if (enteredFullscreenRef.current) {
        exit();
      }
    };

    const onPageHide = () => {
      exit();
    };

    window.addEventListener('resize', syncTurned);
    window.addEventListener('orientationchange', syncTurned);
    const orientation = getOrientation();
    orientation?.addEventListener?.('change', syncTurned);
    document.addEventListener('fullscreenchange', onFullscreenChange);
    window.addEventListener('pagehide', onPageHide);

    return () => {
      window.removeEventListener('resize', syncTurned);
      window.removeEventListener('orientationchange', syncTurned);
      orientation?.removeEventListener?.('change', syncTurned);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [active, exit]);

  useEffect(() => {
    if (!active || sheetOpen) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('[aria-modal="true"]')) return;
      exit();
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, sheetOpen, exit]);

  return { active, turned, enter, exit };
}
