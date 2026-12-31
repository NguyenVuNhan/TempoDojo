import { dockLayout, dockPick, dockRow } from './section-dock';

const HEIGHTS = [320, 360, 375, 390, 430, 720, 1080];
const cases = HEIGHTS.flatMap((height) =>
  [
    [0, 0],
    [0, 21],
    [47, 0],
    [47, 21],
    [0, 47],
  ].map(([top, bottom]) => [height, top, bottom] as const),
);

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

  it('uses the largest fitting pitch and shrinks the font only once necessary', () => {
    const dense = dockLayout(375, 0, 21, 28);
    expect(dense.pitch).toBeGreaterThan(0);
    expect(dense.font).toBeCloseTo(25.196, 3);
    expect(dense.pitch * 28 + dense.spread * dense.reach).toBeCloseTo(330);
    const justFits = dockLayout(375, 0, 21, 26);
    expect(justFits.font).toBe(26);
    expect(justFits.pitch).toBeCloseTo(8.1732, 3);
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
    'keeps names inside, ordered and selectable at %i px with insets %i and %i',
    (height, top, bottom) => {
      for (let count = 1; count <= 60; count++) {
        const l = dockLayout(height, top, bottom, count);
        const label = `${count} names`;
        expect(l.pitch, label).toBeGreaterThan(0);
        expect(l.font * l.rest, label).toBeLessThanOrEqual(l.pitch + 1e-8);
        for (let i = 0; i < count; i++) {
          const rest = dockRow(l, i, 0, 0);
          expect(dockPick(l, rest.y, count), label).toBe(i);
          expect(dockRow(l, i, rest.y, 1).scale, label).toBeGreaterThan(
            rest.scale,
          );
        }

        // Check every pixel, collecting the worst margins before asserting.
        let clearance = Infinity;
        let gap = Infinity;
        let pickError = 0;
        for (let focus = 0; focus <= height; focus++) {
          const picked = dockPick(l, focus, count);
          const distance = Math.abs(dockRow(l, picked, focus, 1).y - focus);
          let previous = -Infinity;
          for (let i = 0; i < count; i++) {
            const row = dockRow(l, i, focus, 1);
            const half = (l.font * row.scale) / 2;
            clearance = Math.min(
              clearance,
              row.y - half - top,
              height - bottom - row.y - half,
            );
            gap = Math.min(gap, row.y - previous);
            pickError = Math.max(pickError, distance - Math.abs(row.y - focus));
            previous = row.y;
          }
        }
        expect(clearance, label).toBeGreaterThanOrEqual(-0.01);
        expect(gap, label).toBeGreaterThan(0);
        expect(pickError, label).toBeLessThan(1e-8);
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
  it('stays at the first and last row beyond the ends', () => {
    const l = dockLayout(375, 0, 0, 7);
    expect(dockPick(l, -50, 7)).toBe(0);
    expect(dockPick(l, 900, 7)).toBe(6);
  });
});
