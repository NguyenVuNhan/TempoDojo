import { describe, expect, test } from 'vitest';
import {
  formatExact,
  moveEdge,
  nearestEdge,
  parseTime,
  putEdge,
  selectRange,
  stepEdge,
  type Grid,
} from './loop';

const B = Array.from({ length: 100 }, (_, i) => ({ t: i, down: i % 4 === 0 }));
const on: Grid = { beats: B, duration: 100 };
const off: Grid = { beats: [], duration: 100 };

describe('selectRange', () => {
  test('snaps to beats, handles reverse drags, never empty, and clamps to song end', () => {
    expect(selectRange(15.8, 10.3, on)).toEqual({ a: 10, b: 16 });
    expect(selectRange(10.1, 10.3, on)).toEqual({ a: 10, b: 11 });
    expect(selectRange(99.9, 100, on)).toEqual({ a: 99, b: 100 });
  });

  test('keeps exact times and enforces shortest length when snapping is off', () => {
    expect(selectRange(10.123, 15.456, off)).toEqual({ a: 10.123, b: 15.456 });
    expect(selectRange(99.95, 100, off)).toEqual({ a: 99.8, b: 100 });
  });
});

describe('moveEdge', () => {
  test('moves only the chosen edge and prevents crossing', () => {
    expect(moveEdge({ a: 10, b: 16 }, 'b', 12.4, on)).toEqual({ a: 10, b: 12 });
    expect(moveEdge({ a: 10, b: 16 }, 'b', 3, on)).toEqual({ a: 10, b: 11 });
    expect(moveEdge({ a: 10, b: 16 }, 'a', 40, on)).toEqual({ a: 15, b: 16 });
    expect(moveEdge({ a: 10, b: 16 }, 'a', 40, off).a).toBeCloseTo(15.8);
    expect(moveEdge({ a: 10.5, b: 16 }, 'b', 12, on)).toEqual({ a: 10.5, b: 12 });
  });

  test('stops at the first beat when beats start after 0', () => {
    const lateBeats: Grid = {
      beats: Array.from({ length: 10 }, (_, i) => ({ t: i + 3, down: i % 4 === 0 })),
      duration: 20,
    };
    expect(moveEdge({ a: 5, b: 9 }, 'a', 0, lateBeats)).toEqual({ a: 3, b: 9 });
  });
});

describe('stepEdge', () => {
  test('steps by one beat with snapping on and 0.01 s with snapping off', () => {
    expect(stepEdge({ a: 10, b: 16 }, 'a', -1, on)).toEqual({ a: 9, b: 16 });
    expect(stepEdge({ a: 10.4, b: 16 }, 'a', 1, on)).toEqual({ a: 11, b: 16 });
    expect(stepEdge({ a: 0, b: 16 }, 'a', -1, on)).toEqual({ a: 0, b: 16 });
    expect(stepEdge({ a: 10, b: 16 }, 'b', 1, off).b).toBeCloseTo(16.01);
  });
});

describe('putEdge', () => {
  test('sets start or end here, expanding when null or past the other edge', () => {
    expect(putEdge(null, 'a', 20.2, on)).toEqual({ a: 20, b: 100 });
    expect(putEdge(null, 'b', 20.2, on)).toEqual({ a: 0, b: 20 });
    expect(putEdge({ a: 10, b: 16 }, 'a', 30, on)).toEqual({ a: 30, b: 100 });
    expect(putEdge({ a: 10, b: 16 }, 'b', 5, on)).toEqual({ a: 0, b: 5 });
  });

  test('returns a range at least one beat long inside the song at the song boundaries', () => {
    const endAtZero = putEdge(null, 'b', 0, on);
    expect(endAtZero).toEqual({ a: 0, b: 1 });
    expect(endAtZero.b - endAtZero.a).toBeGreaterThanOrEqual(1);

    const startAtEnd = putEdge(null, 'a', 100, on);
    expect(startAtEnd).toEqual({ a: 99, b: 100 });
    expect(startAtEnd.b - startAtEnd.a).toBeGreaterThanOrEqual(1);
  });
});

test('snapping never leaves a sliver behind an end that is off the beat', () => {
  expect(moveEdge({ a: 10, b: 16.05 }, 'a', 40, on)).toEqual({ a: 15, b: 16.05 });
  expect(moveEdge({ a: 10, b: 16.6 }, 'a', 40, on)).toEqual({ a: 15, b: 16.6 });
  expect(moveEdge({ a: 9.95, b: 16 }, 'b', 0, on)).toEqual({ a: 9.95, b: 11 });
  expect(stepEdge({ a: 15, b: 16.05 }, 'a', 1, on)).toEqual({ a: 15, b: 16.05 });
  // A quicker beat ahead is still a whole beat.
  const quicker: Grid = { beats: [0, 1, 2, 2.3, 2.6].map((t) => ({ t, down: false })), duration: 10 };
  expect(moveEdge({ a: 2, b: 5 }, 'b', 0, quicker)).toEqual({ a: 2, b: 2.3 });
});

test('Start here just before the old end keeps that end', () => {
  const start = putEdge({ a: 10, b: 16 }, 'a', 15.9, off);
  expect(start.a).toBeCloseTo(15.8);
  expect(start.b).toBe(16);
  expect(putEdge({ a: 10, b: 16 }, 'b', 10.1, off)).toEqual({ a: 10, b: 10.2 });
});

test('nearestEdge picks the closer end', () => {
  expect(nearestEdge({ a: 10, b: 16 }, 12.9)).toBe('a');
  expect(nearestEdge({ a: 10, b: 16 }, 13.1)).toBe('b');
});

test('parseTime parses mm:ss.xx and plain seconds, rejecting invalid strings', () => {
  expect(['1:23.45', '83.45', ' 5 ', '1:75', '-3', 'abc', ''].map(parseTime)).toEqual([
    83.45,
    83.45,
    5,
    null,
    null,
    null,
    null,
  ]);
});

test('formatExact formats to hundredths of a second', () => {
  expect([0, 59.999, 83.456].map(formatExact)).toEqual(['0:00.00', '1:00.00', '1:23.46']);
});

test('does not mutate input arguments', () => {
  const range = { a: 10, b: 16 };
  const beats = B.map((beat) => ({ ...beat }));
  const grid: Grid = { beats, duration: 100 };

  selectRange(5, 12, grid);
  moveEdge(range, 'a', 12, grid);
  stepEdge(range, 'b', 1, grid);
  putEdge(range, 'a', 20, grid);
  nearestEdge(range, 11);

  expect(range).toEqual({ a: 10, b: 16 });
  expect(beats).toEqual(B);
});
