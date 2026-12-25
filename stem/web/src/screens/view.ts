import type { Range } from '../types';

/** The stretch of the song shown on screen, in seconds. */
export type View = Range;

export const NARROWEST = 2;

function place(centre: number, width: number, duration: number): View {
  const w = Math.min(duration, Math.max(NARROWEST, width));
  const a = Math.max(0, Math.min(duration - w, centre - w / 2));
  return { a, b: a + w };
}

/** `factor` below 1 zooms in. */
export function zoom(view: View, factor: number, centre: number, duration: number): View {
  return place(centre, (view.b - view.a) * factor, duration);
}

/** Zooms while keeping `at` under the same point of the screen. */
export function zoomAt(view: View, factor: number, at: number, duration: number): View {
  const span = view.b - view.a;
  const w = Math.min(duration, Math.max(NARROWEST, span * factor));
  const part = span > 0 ? (at - view.a) / span : 0.5;
  const a = Math.max(0, Math.min(duration - w, at - part * w));
  return { a, b: a + w };
}

/** Like `zoomAt`, but brings `at` into the middle if it is out of sight. */
export function zoomTo(view: View, factor: number, at: number, duration: number): View {
  const visible = at >= view.a && at <= view.b;
  return visible ? zoomAt(view, factor, at, duration) : zoom(view, factor, at, duration);
}

export function pan(view: View, centre: number, duration: number): View {
  return place(centre, view.b - view.a, duration);
}

export function fit(range: Range, duration: number): View {
  return place((range.a + range.b) / 2, (range.b - range.a) * 1.4, duration);
}

/**
 * Keeps up with the playhead as it moves from `before` to `t`. If it was already
 * out of sight, someone moved the view on purpose, so leave it alone.
 */
export function follow(view: View, t: number, duration: number, before: number): View {
  const visible = (at: number) => at >= view.a && at <= view.b;
  if (visible(t) || !visible(before)) return view;
  const width = view.b - view.a;
  return place(t + width * 0.4, width, duration);
}
