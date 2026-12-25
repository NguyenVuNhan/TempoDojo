import { useEffect, useRef, type RefObject } from 'react';
import { pan, zoomTo, type View } from './view';

/** The wheel zooms around the pointer; sideways or with Shift it scrolls. With `whole`, the element shows the whole song. */
export function useWheel(
  ref: RefObject<HTMLElement | null>,
  view: View,
  duration: number,
  onView?: (view: View) => void,
  whole = false,
): void {
  const latest = useRef({ view, duration, onView });
  latest.current = { view, duration, onView };

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    // React's own wheel listener can't stop the page from scrolling.
    const onWheel = (event: WheelEvent) => {
      const { view: cur, duration: dur, onView: update } = latest.current;
      if (!update || dur <= 0) return;

      const box = el.getBoundingClientRect();
      if (!box.width) return;

      event.preventDefault();

      const scale = event.deltaMode === 1 ? 33 : event.deltaMode === 2 ? 400 : 1;
      const dx = event.deltaX * scale;
      const dy = event.deltaY * scale;

      if (event.ctrlKey || (!event.shiftKey && Math.abs(dy) >= Math.abs(dx))) {
        if (dy === 0) return;
        const denom = event.ctrlKey ? 40 : 100;
        const steps = Math.max(-4, Math.min(4, dy / denom));
        const factor = 1.25 ** steps;
        const part = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
        const at = whole ? part * dur : cur.a + part * (cur.b - cur.a);
        update(zoomTo(cur, factor, at, dur));
      } else {
        const delta = Math.abs(dx) >= Math.abs(dy) ? dx : dy;
        if (delta === 0) return;
        const span = cur.b - cur.a;
        const centre = (cur.a + cur.b) / 2 + (delta / box.width) * span;
        update(pan(cur, centre, dur));
      }
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [ref, whole]);
}
