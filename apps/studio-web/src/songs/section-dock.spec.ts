import { dockLayout, dockPick, dockRow } from './section-dock';

const COUNTS = [1, 7, 12, 18, 26, 40];
const HEIGHTS = [375, 390, 720];
const cases = HEIGHTS.flatMap((h) => COUNTS.map((n) => [n, h] as const));

describe('dockLayout', () => {
  it('takes the numbers of the page', () => {
    const low = dockLayout(375, 0, 0, 7);
    expect(low.font).toBe(26);
    expect(low.pitch).toBeCloseTo(26 * 1.7);
    expect(low.spread).toBe(0);
    expect(low.reach).toBeCloseTo(2.4 * 26 * 1.7);
    expect(low.top).toBeCloseTo(12 + (351 - 7 * 26 * 1.7) / 2);
    expect(dockLayout(720, 0, 0, 7).font).toBe(38);
  });

  it('keeps the 12 px and the safe areas free', () => {
    const plain = dockLayout(375, 0, 0, 7);
    const notched = dockLayout(375, 20, 40, 7);
    expect(notched.top).toBeGreaterThanOrEqual(12 + 20);
    expect(notched.pitch).toBeLessThan(plain.pitch);
  });
});

describe('dockRow', () => {
  it.each(cases)(
    'keeps %i rows inside %i px for every focus',
    (count, height) => {
      const l = dockLayout(height, 0, 0, count);
      for (let focus = 0; focus <= height; focus += 1) {
        for (let i = 0; i < count; i++) {
          const row = dockRow(l, i, focus, 1);
          const half = (l.font * row.scale) / 2;
          expect(row.y - half).toBeGreaterThanOrEqual(-0.01);
          expect(row.y + half).toBeLessThanOrEqual(height + 0.01);
        }
      }
    },
  );

  it.each(cases)(
    'never changes the order of %i rows at %i px',
    (count, height) => {
      const l = dockLayout(height, 0, 0, count);
      for (let focus = 0; focus <= height; focus += 1) {
        for (let i = 1; i < count; i++) {
          expect(dockRow(l, i, focus, 1).y).toBeGreaterThan(
            dockRow(l, i - 1, focus, 1).y,
          );
        }
      }
    },
  );

  it('is at rest without swell, and full size where the finger is', () => {
    const l = dockLayout(375, 0, 0, 7);
    const rest = dockRow(l, 3, 0, 0);
    expect(rest.y).toBeCloseTo(l.top + 3.5 * l.pitch);
    expect(rest.scale).toBeCloseTo(l.rest);
    expect(rest.weight).toBe(0);
    const full = dockRow(l, 3, rest.y, 1);
    expect(full).toEqual({ y: rest.y, scale: 1, weight: 1 });
  });
});

describe('dockPick', () => {
  it.each(cases)(
    'picks the row at the finger among %i rows at %i px',
    (count, height) => {
      const l = dockLayout(height, 0, 0, count);
      for (let i = 0; i < count; i++)
        expect(dockPick(l, dockRow(l, i, 0, 0).y, count)).toBe(i);
    },
  );

  it('stays at the first and last row beyond the ends', () => {
    const l = dockLayout(375, 0, 0, 7);
    expect(dockPick(l, -50, 7)).toBe(0);
    expect(dockPick(l, 900, 7)).toBe(6);
  });
});
