import { useEffect, useMemo, useState } from 'react';
import { evenCount } from '../beats';
import type { Beat, Range } from '../types';

const MIN_BEATS = 1;
const MAX_BEATS = 999;

function clampCount(count: number): number {
  return Math.min(MAX_BEATS, Math.max(MIN_BEATS, Math.round(count)));
}

export function EvenOut({
  beats,
  range,
  onApply,
}: {
  beats: Beat[];
  range: Range | null;
  onApply: (count: number) => void;
}) {
  const rangeA = range?.a ?? null;
  const rangeB = range?.b ?? null;

  const suggested = useMemo(
    () =>
      rangeA !== null && rangeB !== null
        ? clampCount(evenCount(beats, { a: rangeA, b: rangeB }))
        : 0,
    [beats, rangeA, rangeB],
  );

  // Store the user's pick alongside the range it belongs to so a new range
  // immediately falls back to the suggestion without a stale render.
  const [override, setOverride] = useState<{ a: number; b: number; count: number } | null>(null);

  useEffect(() => {
    setOverride(null);
  }, [rangeA, rangeB]);

  const hasRange = rangeA !== null && rangeB !== null;
  const activeOverride =
    hasRange && override !== null && override.a === rangeA && override.b === rangeB
      ? override.count
      : null;
  const count = hasRange ? (activeOverride ?? suggested) : 0;

  const change = (delta: number) => {
    if (rangeA === null || rangeB === null) return;
    setOverride((prev) => {
      const current =
        prev !== null && prev.a === rangeA && prev.b === rangeB ? prev.count : suggested;
      return { a: rangeA, b: rangeB, count: clampCount(current + delta) };
    });
  };

  return (
    <div className="even-out" role="group" aria-label="Even out the click">
      <button
        type="button"
        aria-label="Fewer beats"
        disabled={!hasRange || count <= MIN_BEATS}
        onClick={() => change(-1)}
      >
        {'\u2212'}
      </button>
      <span className="even-count">{count === 1 ? '1 beat' : `${count} beats`}</span>
      <button
        type="button"
        aria-label="More beats"
        disabled={!hasRange || count >= MAX_BEATS}
        onClick={() => change(1)}
      >
        +
      </button>
      <button
        type="button"
        disabled={!hasRange}
        onClick={() => {
          if (hasRange) onApply(count);
        }}
      >
        Even out
      </button>
    </div>
  );
}
