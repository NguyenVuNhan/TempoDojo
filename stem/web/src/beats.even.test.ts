import { describe, expect, it } from 'vitest';
import { evenCount, evenOut, tempoAt } from './beats';
import type { Beat } from './types';

function seq(times: number[], downs: number[] = []): Beat[] {
  const downSet = new Set(downs);
  return times.map((t, i) => ({ t, down: downSet.has(i) }));
}

function regular(start: number, count: number, gap: number, bar = 4, firstDownOffset = 0): Beat[] {
  return Array.from({ length: count }, (_, i) => ({
    t: start + i * gap,
    down: bar > 0 && (i + firstDownOffset) % bar === 0,
  }));
}

describe('evenOut', () => {
  it('spaces beats evenly, leaves beats outside untouched, and does not change the input', () => {
    const input: Beat[] = [
      { t: 0, down: false },
      { t: 1, down: false },
      { t: 2, down: false },
      { t: 2.3, down: false },
      { t: 3.7, down: false },
      { t: 5, down: false },
      { t: 6, down: false },
    ];
    const snapshot = input.map((beat) => ({ ...beat }));

    const result = evenOut(input, { a: 2, b: 5 }, 3);

    expect(result.map((beat) => beat.t)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(input).toEqual(snapshot);
    expect(result[0]).not.toBe(input[0]);
  });

  it('counts bar starts back from the next down and keeps the first beat down (14 beats, 4 per bar: 0, 2, 6, 10)', () => {
    const before = regular(0, 11, 1, 4, 2); // 0..10; down at 2, 6, 10
    const messy: Beat[] = [
      { t: 11.1, down: false },
      { t: 12.8, down: false },
      { t: 15.2, down: false },
    ];
    const after = regular(17, 5, 0.5, 4, 0); // 17..19; down at 17, 19
    const input = [...before, ...messy, ...after];

    const result = evenOut(input, { a: 10, b: 17 }, 14);
    const replaced = result.filter((beat) => beat.t >= 10 && beat.t < 17);

    expect(replaced).toHaveLength(14);
    replaced.forEach((beat, k) => {
      expect(beat.t).toBeCloseTo(10 + k * 0.5, 6);
    });
    expect(replaced.flatMap((beat, k) => (beat.down ? [k] : []))).toEqual([0, 2, 6, 10]);
  });

  it('counts bar starts back when the next down is 1 beat past the range', () => {
    const before = regular(0, 10, 1, 4, 0); // 0..9; down at 0, 4, 8 (beat at 10 not down)
    const inside: Beat[] = [
      { t: 10, down: false },
      { t: 12.3, down: false },
      { t: 14.9, down: false },
    ];
    const after = regular(17, 6, 0.5, 4, 3); // 17 not down, 17.5 down, 19.5 down
    const input = [...before, ...inside, ...after];

    const result = evenOut(input, { a: 10, b: 17 }, 14);
    const replaced = result.filter((beat) => beat.t >= 10 && beat.t < 17);

    expect(replaced).toHaveLength(14);
    expect(replaced.flatMap((beat, k) => (beat.down ? [k] : []))).toEqual([3, 7, 11]);
  });

  it('uses 3 beats per bar when 3 is the most common bar length', () => {
    const before = regular(0, 9, 1, 3, 0); // 0..8; down at 0, 3, 6
    const inside: Beat[] = [
      { t: 9, down: false },
      { t: 11, down: false },
      { t: 12.5, down: false },
    ];
    const after = regular(14, 7, 1, 3, 0); // 14..20; down at 14, 17, 20
    const input = [...before, ...inside, ...after];

    const result = evenOut(input, { a: 9, b: 14 }, 8);
    const replaced = result.filter((beat) => beat.t >= 9 && beat.t < 14);

    expect(replaced).toHaveLength(8);
    expect(replaced.flatMap((beat, k) => (beat.down ? [k] : []))).toEqual([2, 5]);
  });

  it('leaves all new beats ordinary when there is no down beat anywhere', () => {
    const input = seq([0, 1, 2, 2.4, 3.8, 5, 6, 7]);
    const result = evenOut(input, { a: 2, b: 5 }, 6);
    const replaced = result.filter((beat) => beat.t >= 2 && beat.t < 5);

    expect(replaced).toHaveLength(6);
    expect(replaced.every((beat) => !beat.down)).toBe(true);
  });

  it('returns a sorted copy unchanged when range end is not after start', () => {
    const input = seq([3, 1, 2], [0]);
    const result = evenOut(input, { a: 2, b: 2 }, 4);

    expect(result).toEqual([
      { t: 1, down: false },
      { t: 2, down: false },
      { t: 3, down: true },
    ]);
    expect(evenOut(input, { a: 3, b: 1 }, 4)).toEqual(result);
  });

  it('rounds count and keeps at least 1 beat', () => {
    const input = seq([0, 1, 2, 3, 4]);
    const one = evenOut(input, { a: 1, b: 3 }, 0);
    expect(one.filter((beat) => beat.t >= 1 && beat.t < 3).map((beat) => beat.t)).toEqual([1]);

    const three = evenOut(input, { a: 1, b: 4 }, 2.6);
    expect(three.filter((beat) => beat.t >= 1 && beat.t < 4).map((beat) => beat.t)).toEqual([1, 2, 3]);
  });
});

describe('evenCount', () => {
  const before = regular(0.5, 10, 0.5, 0); // 0.5..5.0 (gap 0.5 -> 6 beats in 3 s)
  const after = regular(8.0, 10, 0.3, 0); // 8.0..10.7 (gap 0.3 -> 10 beats in 3 s)
  const range = { a: 5.0, b: 8.0 };

  it('picks the new tempo when the messy beats fit it better', () => {
    const messy = Array.from({ length: 9 }, (_, i) => ({
      t: 5.0 + (i + 1) * 0.3 + (i % 2 === 0 ? 0.01 : -0.01),
      down: false,
    }));
    const input = [...before, ...messy, ...after];
    const snapshot = input.map((beat) => ({ ...beat }));

    expect(evenCount(input, range)).toBe(10);
    expect(input).toEqual(snapshot);
  });

  it('picks the old tempo when the messy beats fit it better', () => {
    const messy = Array.from({ length: 5 }, (_, i) => ({
      t: 5.0 + (i + 1) * 0.5 + (i % 2 === 0 ? 0.01 : -0.01),
      down: false,
    }));
    expect(evenCount([...before, ...messy, ...after], range)).toBe(6);
  });

  it('breaks a grid-fit tie in favour of the tempo after the range', () => {
    expect(evenCount([...before, ...after], range)).toBe(10);
  });

  it('uses the available side when only one side has at least 2 beats', () => {
    expect(evenCount(before, range)).toBe(6);
    expect(evenCount(after, range)).toBe(10);
  });

  it('falls back to the existing beat count in range, at least 1, when neither side has 2 beats', () => {
    const sparse = seq([5.0, 5.8, 6.6, 8.0]);
    expect(evenCount(sparse, range)).toBe(3);
    expect(evenCount([], range)).toBe(1);
    expect(evenCount(seq([5.0, 8.0]), { a: 6.0, b: 7.0 })).toBe(1);
  });
});

describe('tempoAt', () => {
  it('stays within 2 BPM of 194 at every beat when times are rounded to 0.02 s', () => {
    const gap = 60 / 194;
    const input: Beat[] = Array.from({ length: 20 }, (_, i) => ({
      t: Math.round(i * gap * 50) / 50,
      down: i % 4 === 0,
    }));

    for (const beat of input) {
      const bpm = tempoAt(input, beat.t);
      expect(bpm).not.toBeNull();
      expect(Math.abs(bpm! - 194)).toBeLessThanOrEqual(2);
    }
  });

  it('tracks an abrupt 150 to 194 BPM change cleanly on each side of the boundary', () => {
    const slow = Array.from({ length: 7 }, (_, i) => i * 0.4); // 0..2.4 (150 BPM)
    const fast = Array.from({ length: 8 }, (_, i) => 2.4 + (i + 1) * (60 / 194));
    const input = seq([...slow, ...fast]);

    expect(tempoAt(input, 2.39)).toBeCloseTo(150, 1);
    expect(tempoAt(input, 2.41)).toBeCloseTo(194, 1);
  });

  it('uses the first gap before the first beat and the last gap after the last beat', () => {
    const slow = Array.from({ length: 6 }, (_, i) => 2 + i * 0.4); // 150 BPM
    const fast = Array.from({ length: 6 }, (_, i) => 4 + (i + 1) * (60 / 194)); // 194 BPM
    const input = seq([...slow, ...fast]);

    expect(tempoAt(input, 0.5)).toBeCloseTo(150, 1);
    expect(tempoAt(input, 20)).toBeCloseTo(194, 1);
  });

  it('returns null for a 3 s gap', () => {
    const input = seq([0, 0.5, 1.0, 4.0, 4.5, 5.0]);
    expect(tempoAt(input, 2.0)).toBeNull();
    expect(tempoAt(input, 0.7)).toBeCloseTo(120, 1);
    expect(tempoAt(input, 4.2)).toBeCloseTo(120, 1);
  });

  it('returns null for 0 or 1 beats', () => {
    expect(tempoAt([], 1)).toBeNull();
    expect(tempoAt([{ t: 1, down: true }], 1)).toBeNull();
  });
});

describe('tempoAt beside a tempo change', () => {
  // From "Welcome to the Black Parade", 1:39 to 1:44: the last 150 BPM beats wobble, then 194.
  const times = [99.48, 99.88, 100.26, 100.66, 101.08, 101.5, 101.86, 102.26, 102.68, 102.991, 103.303, 103.614, 103.926, 104.237];
  const beats = times.map((t) => ({ t, down: false }));

  it('one short gap before the change does not pull in the new tempo', () => {
    for (let t = 99.5; t < 102.6; t += 0.1) expect(Math.abs(tempoAt(beats, t)! - 150)).toBeLessThan(5);
    for (let t = 102.7; t < 104; t += 0.1) expect(Math.abs(tempoAt(beats, t)! - 192.6)).toBeLessThan(2);
  });
});
