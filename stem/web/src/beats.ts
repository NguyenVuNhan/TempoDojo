import type { Beat, Range } from './types';

// Absorbs tiny drift from repeated shifts at half-open [a, b) edit boundaries.
const EDGE_TOLERANCE = 0.01;

function inRange(t: number, r: Range): boolean {
  return t >= r.a - EDGE_TOLERANCE && t < r.b - EDGE_TOLERANCE;
}

function copySorted(beats: Beat[]): Beat[] {
  return beats.map((beat) => ({ t: beat.t, down: beat.down })).sort((x, y) => x.t - y.t);
}

/** The first beat after the range, which edits leave alone. */
function nextAfter(b: Beat[], r: Range): Beat | undefined {
  return copySorted(b).find((beat) => beat.t >= r.b - EDGE_TOLERANCE);
}

function median(values: number[]): number {
  return [...values].sort((x, y) => x - y)[Math.floor(values.length / 2)];
}

export function half(b: Beat[], r: Range): Beat[] {
  const sorted = copySorted(b);
  const inside = sorted.filter((beat) => inRange(beat.t, r));
  if (inside.length === 0) return sorted;

  const firstDown = inside.findIndex((beat) => beat.down);
  const anchor = firstDown === -1 ? 0 : firstDown;
  const kept = new Set(inside.filter((_, i) => (i - anchor) % 2 === 0));

  return sorted.filter((beat) => !inRange(beat.t, r) || kept.has(beat));
}

export function double(b: Beat[], r: Range): Beat[] {
  const sorted = copySorted(b);
  const out: Beat[] = [];

  for (let i = 0; i < sorted.length; i++) {
    const current = sorted[i];
    out.push(current);
    if (inRange(current.t, r) && i + 1 < sorted.length) {
      const mid = (current.t + sorted[i + 1].t) / 2;
      if (inRange(mid, r)) {
        out.push({ t: mid, down: false });
      }
    }
  }

  return out;
}

export function shift(b: Beat[], r: Range, seconds: number): { beats: Beat[]; range: Range } {
  const beats = b
    .map((beat) => ({
      t: inRange(beat.t, r) ? Math.max(0, beat.t + seconds) : beat.t,
      down: beat.down,
    }))
    .sort((x, y) => x.t - y.t);

  const a = Math.max(0, r.a + seconds);
  let end = Math.max(0, r.b + seconds);
  // Stop at the next beat, or pressing Later again would start moving that one too.
  const next = nextAfter(b, r);
  if (seconds > 0 && next && next.t > a) end = Math.min(end, next.t);
  return { beats, range: { a, b: end } };
}

export function replaceWithTaps(b: Beat[], r: Range, taps: number[]): Beat[] {
  const sorted = [...taps].sort((x, y) => x - y);
  const inside = sorted.filter((t) => inRange(t, r));
  if (inside.length < 2) return copySorted(b);

  // People tap a little early or late, so judge the edges by the tapped beat length.
  const gap = median(inside.slice(1).map((t, i) => t - inside[i]));
  const next = nextAfter(b, r);
  const validTaps = inside.filter((t) => !next || next.t - t > gap * 0.4);
  const untapped = (validTaps[0] ?? r.b) - r.a > gap * 0.4;
  const tappedEarly = sorted.some((t) => t < r.a && r.a - t < gap * 0.4);
  const hadBeat = b.some((beat) => Math.abs(beat.t - r.a) <= EDGE_TOLERANCE);
  if (untapped && (tappedEarly || (hadBeat && validTaps[0] - r.a > gap * 0.6))) validTaps.unshift(r.a);

  const outside = b.filter((beat) => !inRange(beat.t, r)).map((beat) => ({ t: beat.t, down: beat.down }));
  const replacement = validTaps.map((t) => ({ t, down: false }));
  return [...outside, ...replacement].sort((x, y) => x.t - y.t);
}

export function snap(b: Beat[], t: number): number {
  if (b.length === 0) return t;

  let best = b[0].t;
  let bestDist = Math.abs(best - t);
  for (let i = 1; i < b.length; i++) {
    const candidate = b[i].t;
    const dist = Math.abs(candidate - t);
    if (dist < bestDist || (dist === bestDist && candidate < best)) {
      best = candidate;
      bestDist = dist;
    }
  }
  return best;
}

function beatsPerBar(sorted: Beat[]): number {
  const downs: number[] = [];
  for (let i = 0; i < sorted.length; i++) {
    if (sorted[i].down) downs.push(i);
  }
  if (downs.length < 2) return 4;

  const counts = new Map<number, number>();
  for (let i = 1; i < downs.length; i++) {
    const gap = downs[i] - downs[i - 1];
    counts.set(gap, (counts.get(gap) ?? 0) + 1);
  }

  let bestGap = 4;
  let bestCount = -1;
  for (const [gap, count] of counts) {
    if (count > bestCount || (count === bestCount && gap < bestGap)) {
      bestGap = gap;
      bestCount = count;
    }
  }
  return bestGap;
}

function medianGap(beats: Beat[]): number | null {
  if (beats.length < 2) return null;
  const gaps = beats.slice(1).map((beat, i) => beat.t - beats[i].t);
  const gap = median(gaps);
  return gap > 0 ? gap : null;
}

function gridFit(inner: number[], r: Range, n: number): number {
  if (n <= 1 || inner.length === 0) return 0;
  const span = r.b - r.a;
  let sum = 0;
  for (let k = 1; k < n; k++) {
    const target = r.a + (k * span) / n;
    let best = Infinity;
    for (const t of inner) {
      const dist = Math.abs(t - target);
      if (dist < best) best = dist;
    }
    const z = best / 0.04;
    sum += Math.exp(-0.5 * z * z);
  }
  return sum / (n - 1);
}

/** Replaces the beats in the range with `count` evenly spaced ones. */
export function evenOut(b: Beat[], r: Range, count: number): Beat[] {
  const sorted = copySorted(b);
  if (r.b <= r.a) return sorted;

  const n = Math.max(1, Math.round(count));
  const bar = beatsPerBar(sorted);
  const after = sorted.filter((beat) => beat.t >= r.b - EDGE_TOLERANCE);
  const d = after.findIndex((beat) => beat.down);
  const startDown = sorted.some((beat) => Math.abs(beat.t - r.a) <= EDGE_TOLERANCE && beat.down);

  const span = r.b - r.a;
  const grid: Beat[] = Array.from({ length: n }, (_, k) => ({
    t: r.a + (k * span) / n,
    down: (d !== -1 && (n - k + d) % bar === 0) || (k === 0 && startDown),
  }));

  const outside = sorted.filter((beat) => !inRange(beat.t, r));
  return [...outside, ...grid].sort((x, y) => x.t - y.t);
}

/** The most likely number of beats in the range, at least 1. */
export function evenCount(b: Beat[], r: Range): number {
  const sorted = copySorted(b);
  const beforeGap = medianGap(sorted.filter((beat) => beat.t <= r.a + EDGE_TOLERANCE).slice(-9));
  const afterGap = medianGap(sorted.filter((beat) => beat.t >= r.b - EDGE_TOLERANCE).slice(0, 9));

  const span = r.b - r.a;
  const beforeCand = beforeGap !== null ? Math.max(1, Math.round(span / beforeGap)) : null;
  const afterCand = afterGap !== null ? Math.max(1, Math.round(span / afterGap)) : null;

  if (beforeCand === null && afterCand === null) {
    return Math.max(1, sorted.filter((beat) => inRange(beat.t, r)).length);
  }
  if (beforeCand === null) return afterCand!;
  if (afterCand === null) return beforeCand;

  const inner = sorted
    .filter((beat) => beat.t > r.a + EDGE_TOLERANCE && beat.t < r.b - EDGE_TOLERANCE)
    .map((beat) => beat.t);
  return gridFit(inner, r, beforeCand) > gridFit(inner, r, afterCand) ? beforeCand : afterCand;
}

/** The song's tempo at `t` in beats per minute, or null where there is no steady beat. */
export function tempoAt(b: Beat[], t: number): number | null {
  const sorted = copySorted(b);
  if (sorted.length < 2) return null;

  let idx = 0;
  for (let i = 0; i < sorted.length - 1; i++) {
    if (sorted[i].t <= t) idx = i;
    else break;
  }

  const g = sorted[idx + 1].t - sorted[idx].t;
  if (g <= 0 || g > 2) return null;

  // Compare with the average so far: one short gap must not reach across a tempo change.
  let lo = idx;
  let hi = idx + 1;
  const average = () => (sorted[hi].t - sorted[lo].t) / (hi - lo);
  const fits = (gap: number) => Math.abs(gap - average()) <= 0.18 * average();
  while (lo > 0 && idx - lo < 4 && fits(sorted[lo].t - sorted[lo - 1].t)) lo--;
  while (hi < sorted.length - 1 && hi - idx - 1 < 4 && fits(sorted[hi + 1].t - sorted[hi].t)) hi++;

  return 60 / average();
}
