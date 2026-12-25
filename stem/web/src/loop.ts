import { snap } from './beats';
import type { Beat, Range } from './types';

export type Edge = 'a' | 'b';
/** `beats` is empty when snapping is off, or the song has none. */
export type Grid = { beats: Beat[]; duration: number };
export const SHORTEST = 0.2;
export const STEP = 0.01;

const TOL = 0.001;
/** Played beats are uneven, so this much of a beat counts as a whole one. */
const WHOLE_BEAT = 0.9;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function sortedTimes(beats: Beat[], duration: number): number[] {
  return beats.map((beat) => clamp(beat.t, 0, duration)).sort((x, y) => x - y);
}

function snapTo(grid: Grid, t: number): number {
  const clamped = clamp(t, 0, grid.duration);
  if (grid.beats.length === 0) return clamped;
  return clamp(snap(grid.beats, clamped), 0, grid.duration);
}

function beatAfter(t: number, grid: Grid): number {
  for (const time of sortedTimes(grid.beats, grid.duration)) {
    if (time > t + TOL) return time;
  }
  return grid.duration;
}

function beatBefore(t: number, grid: Grid): number {
  const times = sortedTimes(grid.beats, grid.duration);
  for (let i = times.length - 1; i >= 0; i--) {
    if (times[i] < t - TOL) return times[i];
  }
  return 0;
}

/**
 * The first beat that leaves at least one beat of loop after `t`. If `t` is itself off
 * the beat, the nearest one is passed over when it is less than a beat away.
 */
function roomAfter(t: number, grid: Grid): number {
  const next = beatAfter(t, grid);
  const onBeat = grid.beats.some((beat) => Math.abs(beat.t - t) <= TOL);
  const following = beatAfter(next, grid);
  return !onBeat && next - t < (following - next) * WHOLE_BEAT ? following : next;
}

function roomBefore(t: number, grid: Grid): number {
  const previous = beatBefore(t, grid);
  const onBeat = grid.beats.some((beat) => Math.abs(beat.t - t) <= TOL);
  const earlier = beatBefore(previous, grid);
  return !onBeat && t - previous < (previous - earlier) * WHOLE_BEAT ? earlier : previous;
}

export function selectRange(from: number, to: number, grid: Grid): Range {
  const lo = clamp(Math.min(from, to), 0, grid.duration);
  const hi = clamp(Math.max(from, to), 0, grid.duration);

  if (grid.beats.length === 0) {
    const minLen = Math.min(SHORTEST, grid.duration);
    if (hi - lo >= minLen) return { a: lo, b: hi };
    const b = Math.min(grid.duration, lo + minLen);
    return { a: Math.max(0, b - minLen), b };
  }

  const a = snapTo(grid, lo);
  const b = snapTo(grid, hi);
  if (b > a + TOL) return { a, b };

  const next = beatAfter(a, grid);
  if (next > a + TOL) return { a, b: next };
  return { a: beatBefore(a, grid), b: a };
}

export function moveEdge(range: Range, edge: Edge, t: number, grid: Grid): Range {
  if (grid.beats.length === 0) {
    if (edge === 'a') {
      return { a: clamp(t, 0, Math.max(0, range.b - SHORTEST)), b: range.b };
    }
    return { a: range.a, b: clamp(t, Math.min(grid.duration, range.a + SHORTEST), grid.duration) };
  }

  const candidate = snapTo(grid, t);
  if (edge === 'a') {
    return { a: Math.min(candidate, roomBefore(range.b, grid)), b: range.b };
  }
  return { a: range.a, b: Math.max(candidate, roomAfter(range.a, grid)) };
}

export function stepEdge(range: Range, edge: Edge, direction: -1 | 1, grid: Grid): Range {
  if (grid.beats.length === 0) {
    return moveEdge(range, edge, range[edge] + direction * STEP, grid);
  }

  // Use the next/previous beat directly so stepping past the outer beat can reach 0 or duration.
  const target = direction === 1 ? beatAfter(range[edge], grid) : beatBefore(range[edge], grid);
  if (edge === 'a') {
    const maxA = roomBefore(range.b, grid);
    if (direction === 1 && target > maxA + TOL) return { a: range.a, b: range.b };
    return { a: Math.min(target, maxA), b: range.b };
  }

  const minB = roomAfter(range.a, grid);
  if (direction === -1 && target < minB - TOL) return { a: range.a, b: range.b };
  return { a: range.a, b: Math.max(target, minB) };
}

/** Start here and End here. */
export function putEdge(range: Range | null, edge: Edge, t: number, grid: Grid): Range {
  const pos = snapTo(grid, t);

  if (grid.beats.length === 0) {
    const minLen = Math.min(SHORTEST, grid.duration);
    if (edge === 'a') {
      const b = range === null || pos >= range.b ? grid.duration : range.b;
      return { a: Math.min(pos, Math.max(0, b - minLen)), b };
    }
    const a = range === null || pos <= range.a ? 0 : range.a;
    return { a, b: Math.max(pos, Math.min(grid.duration, a + minLen)) };
  }

  if (edge === 'a') {
    const b = range === null || pos >= range.b - TOL ? grid.duration : range.b;
    const maxA = roomBefore(b, grid);
    return { a: pos > maxA + TOL ? maxA : pos, b };
  }

  const a = range === null || pos <= range.a + TOL ? 0 : range.a;
  const minB = roomAfter(a, grid);
  return { a, b: pos < minB - TOL ? minB : pos };
}

export function nearestEdge(range: Range, t: number): Edge {
  return Math.abs(t - range.a) <= Math.abs(t - range.b) ? 'a' : 'b';
}

export function parseTime(text: string): number | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  const colonMatch = /^(\d+):(\d+(?:\.\d+)?)$/.exec(trimmed);
  if (colonMatch) {
    const minutes = Number(colonMatch[1]);
    const seconds = Number(colonMatch[2]);
    if (seconds >= 60) return null;
    const total = minutes * 60 + seconds;
    return Number.isFinite(total) ? total : null;
  }

  if (/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(trimmed)) {
    const value = Number(trimmed);
    return Number.isFinite(value) ? value : null;
  }

  return null;
}

export function formatExact(seconds: number): string {
  // Round to hundredths first so values like 59.999 roll over to 1:00.00.
  const hundredths = Math.max(0, Math.round(seconds * 100));
  const mins = Math.floor(hundredths / 6000);
  const secs = Math.floor((hundredths % 6000) / 100);
  const frac = hundredths % 100;
  return `${mins}:${String(secs).padStart(2, '0')}.${String(frac).padStart(2, '0')}`;
}
