import { describe, expect, it } from 'vitest';
import { feltBeats } from '@tempodojo/core-songlab';
import {
  ADD_DOWNBEAT_PRICE,
  METRE_SWITCH_PRICE,
  ODD_BAR_PRICE,
  SKIP_DOWNBEAT_PRICE,
  steadyBars,
  unsteadyShare,
  type Bars,
} from './bars';
import { CHAOS_BEATS } from './__fixtures__/chaos-beats';

type Beats = [t: number, down: 0 | 1][];

/** Builds synthetic felt beats from an array of bar lengths at fixed beat step. */
function barsToBeats(lengths: number[], step = 0.5, start = 0, pickup = 0): Beats {
  const beats: Beats = [];
  let t = start;
  for (let i = 0; i < pickup; i++) {
    beats.push([Math.round(t * 1000) / 1000, 0]);
    t += step;
  }
  for (const len of lengths) {
    for (let k = 0; k < len; k++) {
      beats.push([Math.round(t * 1000) / 1000, k === 0 ? 1 : 0]);
      t += step;
    }
  }
  return beats;
}

describe('steadyBars constants', () => {
  it('uses the measured prices from rules.md', () => {
    expect(ODD_BAR_PRICE).toBe(3);
    expect(METRE_SWITCH_PRICE).toBe(3);
    expect(SKIP_DOWNBEAT_PRICE).toBe(1);
    expect(ADD_DOWNBEAT_PRICE).toBe(1);
  });
});

describe('steadyBars', () => {
  it('gives bars of 4 throughout for C.h.a.o.s.m.y.t.h. felt beats', () => {
    const felt = feltBeats(CHAOS_BEATS);
    const bars = steadyBars(felt, 317);
    expect(bars).not.toBeNull();
    if (!bars) return;

    expect(bars.unit).toBe(4);
    expect(bars.pickup).toBeUndefined();
    expect(bars.list).toHaveLength(121);
    expect(bars.list[0].from).toBe(1.06);
    expect(bars.list.every((b) => b.beats.length === 4)).toBe(true);
    expect(bars.list.every((b) => b.steady)).toBe(true);
    expect(bars.list[120].from).toBe(310.84);
    expect(bars.list[120].to).toBeLessThanOrEqual(317);
    expect(unsteadyShare(bars)).toBe(0);
  });

  it('keeps a real change to 3/4 for 8 bars inside a 4/4 song as steady', () => {
    const pattern = [...Array(12).fill(4), ...Array(8).fill(3), ...Array(12).fill(4)];
    const beats = barsToBeats(pattern, 0.5, 1.0);
    const bars = steadyBars(beats, 100);
    expect(bars).not.toBeNull();
    if (!bars) return;

    expect(bars.unit).toBe(4);
    expect(bars.list.map((b) => b.beats.length)).toEqual(pattern);
    expect(bars.list.every((b) => b.steady)).toBe(true);
    expect(unsteadyShare(bars)).toBe(0);
  });

  it('overrules 2 or 3 wrongly heard short bars in a row when heard starts allow 4/4', () => {
    const twoShort = barsToBeats([...Array(10).fill(4), 3, 3, 2, ...Array(10).fill(4)], 0.5, 0);
    const bars2 = steadyBars(twoShort, 100);
    expect(bars2).not.toBeNull();
    expect(bars2?.list.every((b) => b.beats.length === 4)).toBe(true);
    expect(bars2?.list).toHaveLength(22);

    const threeShort = barsToBeats(
      [...Array(10).fill(4), 2, 3, 3, ...Array(10).fill(4)],
      0.5,
      0,
    );
    const bars3 = steadyBars(threeShort, 100);
    expect(bars3).not.toBeNull();
    expect(bars3?.list.every((b) => b.beats.length === 4)).toBe(true);
    expect(bars3?.list).toHaveLength(22);
  });

  it('keeps one isolated odd bar that shifts phase and marks the song steady', () => {
    const pattern = [...Array(10).fill(4), 3, ...Array(10).fill(4)];
    const beats = barsToBeats(pattern, 0.5, 0);
    const bars = steadyBars(beats, 100);
    expect(bars).not.toBeNull();
    if (!bars) return;

    expect(bars.list.map((b) => b.beats.length)).toEqual(pattern);
    expect(bars.list.every((b) => b.steady)).toBe(true);
    expect(unsteadyShare(bars)).toBe(0);
  });

  it('marks two or more odd bars within 8 bars as unsteady and computes time share', () => {
    // 6 bars of 4, odd 3, 2 bars of 4, odd 5, 6 bars of 4 -> odd at indices 6 and 9 (gap 3 < 8)
    const pattern = [...Array(6).fill(4), 3, 4, 4, 5, ...Array(6).fill(4)];
    const beats = barsToBeats(pattern, 0.5, 0);
    const bars = steadyBars(beats, 100);
    expect(bars).not.toBeNull();
    if (!bars) return;

    expect(bars.list.map((b) => b.beats.length)).toEqual(pattern);
    for (let i = 0; i < bars.list.length; i++) {
      expect(bars.list[i].steady).toBe(i < 6 || i > 9);
    }
    // Unsteady stretch spans 3 + 4 + 4 + 5 = 16 beats out of 64 beats = 0.25 (> 0.2).
    expect(unsteadyShare(bars)).toBeCloseTo(16 / 64, 6);
  });

  it('forms one shorter steady pickup bar from beats before the first bar start', () => {
    const beats = barsToBeats([4, 4, 4, 4], 0.5, 0.4, 2);
    const bars = steadyBars(beats, 20);
    expect(bars).not.toBeNull();
    if (!bars) return;

    expect(bars.pickup).toBe(true);
    expect(bars.list).toHaveLength(5);
    expect(bars.list[0]).toEqual({
      from: 0.4,
      to: 1.4,
      steady: true,
      beats: [0.4, 0.9],
    });
    expect(bars.list[1].from).toBe(1.4);
    expect(bars.list[1].beats).toHaveLength(4);
    expect(unsteadyShare(bars)).toBe(0);
  });

  it('pairs felt 2-beat bars into 4-beat bars', () => {
    const beats = barsToBeats(Array(16).fill(2), 0.6, 0.2);
    const bars = steadyBars(beats, 40);
    expect(bars).not.toBeNull();
    if (!bars) return;

    expect(bars.unit).toBe(4);
    expect(bars.list).toHaveLength(8);
    expect(bars.list.every((b) => b.beats.length === 4)).toBe(true);
    expect(bars.list.every((b) => b.steady)).toBe(true);
  });

  it('sets unit to 8 for songs felt in 6/8', () => {
    const beats = barsToBeats(Array(8).fill(6), 0.35, 0.5);
    const bars = steadyBars(beats, 30);
    expect(bars).not.toBeNull();
    if (!bars) return;

    expect(bars.unit).toBe(8);
    expect(bars.list).toHaveLength(8);
    expect(bars.list.every((b) => b.beats.length === 6)).toBe(true);
    expect(unsteadyShare(bars)).toBe(0);
  });

  it('fills the final bar from the median gap of the last 8 beats and caps at duration', () => {
    // 2 full bars of 4 (0..3.5), plus one trailing downbeat at 4.0.
    const beats: Beats = [...barsToBeats([4, 4], 0.5, 0), [4.0, 1]];

    const full = steadyBars(beats, 10);
    expect(full?.list).toHaveLength(3);
    expect(full?.list[2]).toEqual({
      from: 4.0,
      to: 6.0,
      steady: true,
      beats: [4.0, 4.5, 5.0, 5.5],
    });

    // Cut at 5.2 s -> beat at 5.5 is omitted and `to` is clamped to 5.2.
    const cut = steadyBars(beats, 5.2);
    expect(cut?.list).toHaveLength(3);
    expect(cut?.list[2]).toEqual({
      from: 4.0,
      to: 5.2,
      steady: true,
      beats: [4.0, 4.5, 5.0],
    });
  });

  it('returns null when there are no usable beats or no downbeats', () => {
    expect(steadyBars([], 120)).toBeNull();
    expect(steadyBars([[Number.NaN, 1]], 120)).toBeNull();
    expect(steadyBars([[1, 0], [1.5, 0], [2, 0]], 10)).toBeNull();
    expect(steadyBars([[1, 1], [1.5, 0]], 0)).toBeNull();
    expect(steadyBars([[10, 1], [10.5, 0]], 5)).toBeNull();
  });
});

describe('unsteadyShare', () => {
  it('returns 0 for empty bar lists and weights by bar duration', () => {
    const empty: Bars = { unit: 4, list: [] };
    expect(unsteadyShare(empty)).toBe(0);

    const mixed: Bars = {
      unit: 4,
      list: [
        { from: 0, to: 8, steady: true, beats: [0, 2, 4, 6] },
        { from: 8, to: 10, steady: false, beats: [8, 9] },
      ],
    };
    expect(unsteadyShare(mixed)).toBeCloseTo(0.2, 6);
  });
});
