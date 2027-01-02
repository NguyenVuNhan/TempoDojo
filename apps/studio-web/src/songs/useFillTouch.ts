import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';

export const HIDE_MS = 3000,
  DOUBLE_MS = 300,
  MORE_MS = 650,
  SKIP_SEC = 10;

/** The part of the picture on each side where a double tap skips. */
const SIDE = 0.35;
const LOWER_BUTTONS = '.fill-now, .fill-loop button, .fill-btn--toggle, .fill-btn--exit, .fill-metronome';

export interface FillTouchOptions {
  playing: boolean;
  /** A finger on the bar, an open list, dock or sheet, or a keyboard focus: no hiding by itself. */
  busy: boolean;
  turned: boolean;
  /** Notes take their own taps, which also wake the controls. */
  sheet?: boolean;
  canSkip?: boolean;
  onSkip: (seconds: number) => void; // +10 or -10, once per tap that counts
}

export interface FillTouch {
  shown: boolean;
  show: () => void;
  toggle: () => void;
  set: (shown: boolean) => void;
  /** As `shown`, also before React has drawn again. */
  isShown: () => boolean;
  skip: (side: -1 | 1) => void;
  /** The sum for the sign; n changes with every tap so that the sign starts again. */
  skipped: { side: -1 | 1; seconds: number; n: number } | null;
  /** For the empty layer over the picture. */
  layer: { onPointerUp: (e: PointerEvent) => void };
}

/** Showing, hiding and double tap of the fullscreen controls, as on YouTube. */
export function useFillTouch({
  playing,
  busy,
  turned,
  sheet = false,
  canSkip = true,
  onSkip,
}: FillTouchOptions): FillTouch {
  const [shown, setShown] = useState(true);
  const [focused, setFocused] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const [skipped, setSkipped] = useState<FillTouch['skipped']>(null);
  // Two taps can arrive before React draws again, so they read from here.
  const shownRef = useRef(true);
  const revealedAt = useRef(-Infinity);
  const guardClick = useRef(false);
  const first = useRef<{ side: -1 | 0 | 1; at: number; wasShown: boolean } | null>(null);
  const run = useRef<{ side: -1 | 1; taps: number; last: number } | null>(null);
  const signs = useRef(0);

  const rearm = useCallback(() => {
    window.clearTimeout(timer.current);
    if (!shownRef.current || !playing || busy || focused) return;
    timer.current = window.setTimeout(() => {
      shownRef.current = false;
      setShown(false);
    }, HIDE_MS);
  }, [playing, busy, focused]);
  const set = useCallback(
    (next: boolean) => {
      if (next && !shownRef.current) revealedAt.current = performance.now();
      shownRef.current = next;
      setShown(next);
      rearm();
    },
    [rearm],
  );
  const show = useCallback(() => set(true), [set]);
  const toggle = useCallback(() => set(!shownRef.current), [set]);
  const isShown = useCallback(() => shownRef.current, []);

  // Play, pause and switching views show the controls. A tap cannot carry across views.
  useEffect(() => {
    shownRef.current = true;
    setShown(true);
    first.current = run.current = null;
    setSkipped(null);
  }, [playing, sheet]);

  useEffect(() => {
    rearm();
    return () => window.clearTimeout(timer.current);
  }, [shown, rearm]);

  useEffect(() => {
    const move = (e: globalThis.PointerEvent) => {
      if (e.pointerType === 'mouse' && (e.movementX || e.movementY)) show();
    };
    const focus = (e: FocusEvent) => {
      // A programmatic focus target (such as the iframe's focus return) is not a control.
      const keyboard = e.target instanceof HTMLElement && e.target.tabIndex >= 0 && e.target.matches(':focus-visible');
      setFocused(keyboard);
      if (keyboard) show();
    };
    const blur = () => setFocused(false);
    const press = (e: globalThis.PointerEvent) => {
      // The black margins above and below the tap layer belong to neither it nor the iframe.
      if (e.target instanceof Element && e.target.matches('.yt-stage')) show();
      // Chrome may deliver the second touch late while redrawing the controls.
      // Fall back to now for browsers whose event timestamps use the Unix epoch.
      const at = Math.min(e.timeStamp, performance.now());
      guardClick.current = e.pointerType !== 'mouse' && at - revealedAt.current < DOUBLE_MS;
      if (guardClick.current && e.target instanceof Element) {
        // Cancel a tap but let LoopTrack follow a deliberate drag.
        if (e.target.closest('.loop-track[data-slim]')) e.preventDefault();
        // Don't start the section-name hold timer.
        if (e.target.closest(LOWER_BUTTONS)) e.stopPropagation();
      }
      setFocused(false);
      if (sheet) show();
      else rearm();
    };
    const click = (e: MouseEvent) => {
      // A touch click is separate from pointerdown and may arrive after the guard expires.
      // Keyboard activation has no click count. A mouse press resets the guard above.
      if (guardClick.current && e.detail && e.target instanceof Element && e.target.closest(LOWER_BUTTONS)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    window.addEventListener('pointerdown', press, true);
    window.addEventListener('click', click, true);
    window.addEventListener('pointermove', move);
    window.addEventListener('focusin', focus);
    window.addEventListener('focusout', blur);
    window.addEventListener('keydown', show, true);

    return () => {
      window.removeEventListener('pointerdown', press, true);
      window.removeEventListener('click', click, true);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('focusin', focus);
      window.removeEventListener('focusout', blur);
      window.removeEventListener('keydown', show, true);
    };
  }, [rearm, show, sheet]);

  const skip = (side: -1 | 1, taps = 1) => {
    if (!canSkip) return;
    signs.current += 1;
    setSkipped({ side, seconds: taps * SKIP_SEC, n: signs.current });
    onSkip(side * SKIP_SEC);
  };

  // A tap answers at once; a second one on the same side takes that back and skips.
  const onPointerUp = (e: PointerEvent) => {
    if (e.isPrimary === false || e.button) return;
    if (!canSkip) {
      first.current = run.current = null;
      toggle();
      return;
    }
    const box = e.currentTarget.getBoundingClientRect();
    // A turned picture's own left to right runs down the glass.
    const along = turned ? (e.clientY - box.top) / box.height : (e.clientX - box.left) / box.width;
    const side = along < SIDE ? -1 : along > 1 - SIDE ? 1 : 0;
    const at = performance.now();

    const going = run.current;
    if (going && going.side === side && at - going.last < MORE_MS) {
      going.last = at;
      going.taps += 1;
      skip(going.side, going.taps);
      return;
    }

    const before = first.current;
    if (before && side && before.side === side && at - before.at < DOUBLE_MS) {
      run.current = { side, taps: 1, last: at };
      first.current = null;
      set(before.wasShown);
      skip(side, 1);
      return;
    }

    first.current = { side, at, wasShown: shownRef.current };
    run.current = null;
    toggle();
  };

  return { shown, show, toggle, set, isShown, skip, skipped, layer: { onPointerUp } };
}

/** Where a skip lands. Outside the loop it is A. */
export function skipTarget(time: number, by: number, duration: number, loop: { a: number; b: number } | null): number {
  const to = time + by;
  if (loop && (to < loop.a || to >= loop.b)) return loop.a;
  return Math.min(Math.max(to, 0), duration);
}
