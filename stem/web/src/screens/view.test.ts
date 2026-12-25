import { describe, expect, test } from 'vitest';
import { fit, follow, pan, zoom } from './view';

const D = 300;

describe('zoom', () => {
  test('keeps the centre in place', () => {
    expect(zoom({ a: 100, b: 140 }, 0.5, 120, D)).toEqual({ a: 110, b: 130 });
  });
  test('stops at 2 seconds', () => {
    const v = zoom({ a: 100, b: 108 }, 0.25, 104, D);
    expect(v).toEqual({ a: 103, b: 105 });
  });
  test('stops at the whole song', () => {
    expect(zoom({ a: 0, b: 200 }, 4, 100, D)).toEqual({ a: 0, b: D });
  });
  test('never shows time outside the song', () => {
    expect(zoom({ a: 0, b: 20 }, 2, 5, D)).toEqual({ a: 0, b: 40 });
    expect(zoom({ a: 280, b: 300 }, 2, 298, D)).toEqual({ a: 260, b: 300 });
  });
  test('a song shorter than 2 seconds is always shown whole', () => {
    expect(zoom({ a: 0, b: 1.5 }, 0.5, 1, 1.5)).toEqual({ a: 0, b: 1.5 });
  });
});

test('pan keeps the width and stays in the song', () => {
  expect(pan({ a: 0, b: 40 }, 100, D)).toEqual({ a: 80, b: 120 });
  expect(pan({ a: 0, b: 40 }, 299, D)).toEqual({ a: 260, b: 300 });
});

test('fit shows the loop with some room around it', () => {
  const v = fit({ a: 100, b: 110 }, D);
  expect(v.a).toBeCloseTo(98);
  expect(v.b).toBeCloseTo(112);
});

describe('follow', () => {
  test('changes nothing while the playhead is visible', () => {
    const v = { a: 100, b: 140 };
    expect(follow(v, 139, D, 138.9)).toBe(v);
  });
  test('moves on when the playhead leaves, keeping the width', () => {
    const v = follow({ a: 100, b: 140 }, 141, D, 139.9);
    expect(v.b - v.a).toBeCloseTo(40);
    expect(v.a).toBeLessThan(141);
    expect(v.a).toBeGreaterThan(130);
  });
  test('a view at the end of the song does not keep changing', () => {
    const v = { a: 260, b: 300 };
    expect(follow(v, 300, D, 299.9)).toBe(v);
  });
  test('leaves the view alone when you moved it away from the playhead', () => {
    const v = { a: 200, b: 240 };
    expect(follow(v, 50.1, D, 50)).toBe(v);
  });
  test('follows a loop or a jump out of sight', () => {
    const v = follow({ a: 100, b: 140 }, 20, D, 139.9);
    expect(v.a).toBeLessThanOrEqual(20);
    expect(v.b).toBeGreaterThan(20);
  });
});
