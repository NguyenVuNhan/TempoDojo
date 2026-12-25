import { useEffect, useRef, type PointerEvent } from 'react';
import type { Edge } from '../loop';
import type { Range } from '../types';
import { useWheel } from './useWheel';
import { pan, zoomAt, type View } from './view';

const DRAG_PX = 8;
const GRAB_MOUSE_PX = 7;
const GRAB_TOUCH_PX = 22;
/** The view may reach the side of the screen, so scrolling starts a little before its side. */
const SCROLL_PX = 24;

/** Moves the view while something is dragged to its side. */
function useEdgeScroll(view: View, duration: number, onView: (view: View) => void, onTick: (view: View, x: number, box: DOMRect) => void) {
  const latest = useRef({ view, duration, onView, onTick });
  latest.current = { ...latest.current, duration, onView, onTick };
  useEffect(() => void (latest.current.view = view), [view.a, view.b]);
  const held = useRef<{ layer: Element; from: number; x: number; frame: number } | null>(null);

  const stop = () => {
    if (held.current) cancelAnimationFrame(held.current.frame);
    held.current = null;
  };
  useEffect(() => stop, []);

  /** Pixels into the zone at either side; only towards the side it was dragged to. */
  const depth = (box: DOMRect) => {
    const { from, x } = held.current!;
    const right = x - (box.left + box.width - SCROLL_PX);
    const left = box.left + SCROLL_PX - x;
    if (right > 0 && x > from) return right;
    return left > 0 && x < from ? -left : 0;
  };

  const step = () => {
    const now = held.current;
    if (!now) return;
    const box = now.layer.getBoundingClientRect();
    const by = depth(box);
    const { view: old, duration, onView, onTick } = latest.current;
    const pixels = Math.sign(by) * Math.min(40, Math.max(2, Math.abs(by) * 0.3));
    const next = pan(old, (old.a + old.b) / 2 + (pixels / box.width) * (old.b - old.a), duration);
    if (by === 0 || Math.abs(next.a - old.a) < 1e-6) {
      held.current = null;
      return;
    }
    latest.current.view = next;
    onView(next);
    onTick(next, now.x, box);
    now.frame = requestAnimationFrame(step);
  };

  const update = (layer: Element, from: number, x: number) => {
    if (held.current) {
      held.current.x = x;
      return;
    }
    held.current = { layer, from, x, frame: 0 };
    if (depth(layer.getBoundingClientRect()) === 0) held.current = null;
    else held.current.frame = requestAnimationFrame(step);
  };

  return { update, stop };
}

type Props = {
  label: string;
  view: View;
  duration: number;
  loop: Range | null;
  onSeek: (t: number) => void;
  /** Called while dragging with `done` false, then once with `done` true. */
  onSelect: (range: Range, done: boolean) => void;
  onEdge: (edge: Edge, t: number, done: boolean) => void;
  /** Shift+click. */
  onExtend: (t: number) => void;
  /** The drag ended without choosing anything. */
  onCancel: () => void;
  onView: (view: View) => void;
};

/** `offset` is from the finger to the end it holds, so that touching an end doesn't move it. */
type Drag = { x: number; t: number; moved: boolean; shift: boolean; hold: { edge: Edge; offset: number } | null };

/**
 * One layer over all the waveforms, so two fingers on different rows still make a pinch,
 * and a pinch that starts on an end of the loop is still a pinch.
 */
export function Gestures({ label, view, duration, loop, onSeek, onSelect, onEdge, onExtend, onCancel, onView }: Props) {
  const layer = useRef<HTMLDivElement>(null);
  const fingers = useRef(new Map<number, number>());
  const drag = useRef<Drag | null>(null);
  const pinch = useRef<{ gap: number; mid: number; at: number; view: View } | null>(null);
  useWheel(layer, view, duration, onView);

  const timeAt = (x: number, box: DOMRect, v: View) =>
    Math.min(duration, v.a + Math.min(1, Math.max(0, (x - box.left) / box.width)) * (v.b - v.a));

  /** Reports the drag as it stands with the pointer at `x`. */
  const follow = (x: number, box: DOMRect, v: View, done: boolean) => {
    const held = drag.current!;
    const t = timeAt(x, box, v);
    if (held.hold) onEdge(held.hold.edge, Math.min(duration, Math.max(0, t + held.hold.offset)), done);
    else onSelect({ a: Math.min(t, held.t), b: Math.max(t, held.t) }, done);
  };

  const scroll = useEdgeScroll(view, duration, onView, (next, x, box) => {
    if (drag.current?.moved) follow(x, box, next, false);
  });

  /** The end of the loop within reach of a pointer at `x`, the nearer one if both are. */
  const edgeNear = (event: PointerEvent, box: DOMRect): Edge | null => {
    if (!loop) return null;
    const at = (edge: Edge) => ((loop[edge] - view.a) / (view.b - view.a)) * box.width;
    const distance = (edge: Edge) => Math.abs(event.clientX - box.left - at(edge));
    const edge = distance('a') <= distance('b') ? 'a' : 'b';
    if (event.pointerType === 'mouse') return distance(edge) <= GRAB_MOUSE_PX ? edge : null;
    // Beside the side of the view, a finger has only one half to land on, so that half is wider.
    const toSide = Math.min(at(edge), box.width - at(edge));
    const missing = toSide >= 0 ? Math.max(0, GRAB_TOUCH_PX - toSide) : 0;
    return distance(edge) <= GRAB_TOUCH_PX + missing ? edge : null;
  };

  const spread = () => {
    const [p, q] = [...fingers.current.values()];
    return { gap: Math.max(20, Math.abs(p - q)), mid: (p + q) / 2 };
  };

  const dropDrag = () => {
    scroll.stop();
    if (drag.current?.moved) onCancel();
    drag.current = null;
  };

  // A second finger anywhere else on the page also ends the drag, and does nothing itself.
  const dropRef = useRef(dropDrag);
  dropRef.current = dropDrag;
  useEffect(() => {
    const elsewhere = (event: globalThis.PointerEvent) => {
      if (!drag.current || event.isPrimary || layer.current?.contains(event.target as Node)) return;
      event.stopPropagation();
      dropRef.current();
    };
    window.addEventListener('pointerdown', elsewhere, true);
    return () => window.removeEventListener('pointerdown', elsewhere, true);
  }, []);

  const down = (event: PointerEvent) => {
    // On a Mac, Ctrl+click opens a menu that swallows the release.
    if (event.button !== 0 || event.ctrlKey) return;
    if (event.isPrimary) {
      // The first finger down: any other still listed was lost without a word.
      fingers.current.clear();
      pinch.current = null;
      dropDrag();
    }
    event.currentTarget.setPointerCapture?.(event.pointerId);
    fingers.current.set(event.pointerId, event.clientX);
    const box = event.currentTarget.getBoundingClientRect();
    if (fingers.current.size === 2) {
      dropDrag();
      const { gap, mid } = spread();
      pinch.current = { gap, mid, at: timeAt(mid, box, view), view };
    } else if (fingers.current.size === 1) {
      const t = timeAt(event.clientX, box, view);
      const edge = event.shiftKey ? null : edgeNear(event, box);
      drag.current = { x: event.clientX, t, moved: false, shift: event.shiftKey && loop !== null, hold: edge && { edge, offset: loop![edge] - t } };
    }
  };

  const move = (event: PointerEvent<HTMLElement>) => {
    if (!fingers.current.has(event.pointerId)) return;
    const box = event.currentTarget.getBoundingClientRect();
    fingers.current.set(event.pointerId, event.clientX);
    if (pinch.current && fingers.current.size === 2) {
      const start = pinch.current;
      const { gap, mid } = spread();
      const zoomed = zoomAt(start.view, start.gap / gap, start.at, duration);
      const width = zoomed.b - zoomed.a;
      onView(pan(zoomed, (zoomed.a + zoomed.b) / 2 + ((start.mid - mid) / box.width) * width, duration));
      return;
    }
    const held = drag.current;
    if (!held) return;
    if (Math.abs(event.clientX - held.x) > DRAG_PX) held.moved = true;
    if (!held.moved) return;
    follow(event.clientX, box, view, false);
    scroll.update(event.currentTarget, held.x, event.clientX);
  };

  const up = (event: PointerEvent) => {
    if (!fingers.current.delete(event.pointerId)) return;
    pinch.current = null;
    scroll.stop();
    const held = drag.current;
    if (!held) return;
    if (held.moved) follow(event.clientX, event.currentTarget.getBoundingClientRect(), view, true);
    else if (held.shift) onExtend(held.t);
    else onSeek(held.t);
    drag.current = null;
  };

  /** Also hears of a lost capture, which follows every ordinary release as well. */
  const cancel = (event: PointerEvent) => {
    if (!fingers.current.delete(event.pointerId)) return;
    pinch.current = null;
    dropDrag();
  };

  return (
    <div
      ref={layer}
      className="gestures"
      role="group"
      aria-label={label}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={cancel}
      // Not from an end inside, which passes its pointer on to this layer.
      onLostPointerCapture={(event) => event.target === event.currentTarget && cancel(event)}
    >
      {loop &&
        [loop.a, loop.b].map((t, i) => (
          // Shows the pointer that an end can be held, and keeps a finger on it from scrolling the page.
          <div key={i} className="edge-zone" style={{ left: `${((t - view.a) / (view.b - view.a)) * 100}%` }} />
        ))}
    </div>
  );
}
