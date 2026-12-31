import { effectiveMarks, MERGE_WINDOW_SEC } from './marks';
import type { SheetMark, Swell } from './types';

export type SwellMark = {
  say: 'swell';
  bar: [number, number];
  t: number;
  to: number;
  way: Swell['way'] | 'none';
};

export const ROUNDING_SEC = 1e-9;

/** What counts now, by time, never overlapping by more than the merge window. */
export function swellsOf(marks: SheetMark[]): Swell[] {
  let swells: Swell[] = [];
  for (const mark of effectiveMarks(marks)) {
    if (mark.say !== 'swell') continue;
    const { t: from, to, way } = mark;
    swells = swells.filter(
      (old) =>
        // One between two fast notes can be shorter than the window; it must still go.
        !(old.from === from && old.to === to) &&
        Math.min(old.to, to) - Math.max(old.from, from) <= MERGE_WINDOW_SEC + ROUNDING_SEC,
    );
    if (way !== 'none') swells.push({ from, to, way });
  }
  return swells.sort((a, b) => a.from - b.from);
}

/** A move or turn clears the old range first. Both marks belong to one step. */
export function setSwell(
  old: Swell | null,
  next: Swell | null,
  barAt: (t: number) => [number, number],
): SwellMark[] {
  const marks: SwellMark[] = [];
  if (old) marks.push({ say: 'swell', bar: barAt(old.from), t: old.from, to: old.to, way: 'none' });
  if (next)
    marks.push({ say: 'swell', bar: barAt(next.from), t: next.from, to: next.to, way: next.way });
  return marks;
}
