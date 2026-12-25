import { describe, expect, test } from 'vitest';
import { zoomAt, zoomTo } from './view';

describe('zoomAt', () => {
  test('keeps the pointed time under the same position on screen', () => {
    expect(zoomAt({ a: 20, b: 40 }, 0.5, 25, 100)).toEqual({ a: 22.5, b: 32.5 });
  });

  test('never narrows the view below 2 seconds', () => {
    expect(zoomAt({ a: 20, b: 24 }, 0.1, 21, 100)).toEqual({ a: 20.5, b: 22.5 });
  });

  test('never extends outside the song', () => {
    expect(zoomAt({ a: 0, b: 20 }, 2, 5, 100)).toEqual({ a: 0, b: 40 });
    expect(zoomAt({ a: 80, b: 100 }, 2, 95, 100)).toEqual({ a: 60, b: 100 });
    expect(zoomAt({ a: 20, b: 60 }, 4, 40, 100)).toEqual({ a: 0, b: 100 });
    expect(zoomAt({ a: 0, b: 1.5 }, 0.5, 0.5, 1.5)).toEqual({ a: 0, b: 1.5 });
  });

  test('does not mutate its view argument', () => {
    const view = { a: 20, b: 40 };
    zoomAt(view, 0.5, 25, 100);
    expect(view).toEqual({ a: 20, b: 40 });
  });
});

test('zoomTo brings something out of sight into the middle', () => {
  expect(zoomTo({ a: 100, b: 110 }, 0.5, 10, 300)).toEqual({ a: 7.5, b: 12.5 });
  expect(zoomTo({ a: 20, b: 40 }, 0.5, 25, 100)).toEqual({ a: 22.5, b: 32.5 });
});
