import { describe, expect, it } from 'vitest';
import { double, half, replaceWithTaps, shift, snap, } from './beats';
import type { Beat } from './types';

function makeBeats(): Beat[] {
  return Array.from({ length: 10 }, (_, t) => ({
    t,
    down: t === 0 || t === 4 || t === 8,
  }));
}

describe('half', () => {
  it('keeps 4, 6, 8 starting from the first bar start on 3-9 and drops 3, 5, 7', () => {
    const input = makeBeats();
    const result = half(input, { a: 3, b: 9 });

    expect(result).toEqual([
      { t: 0, down: true },
      { t: 1, down: false },
      { t: 2, down: false },
      { t: 4, down: true },
      { t: 6, down: false },
      { t: 8, down: true },
      { t: 9, down: false },
    ]);
    expect(input).toEqual(makeBeats());
    expect(result[0]).not.toBe(input[0]);
  });

  it('keeps the first beat when there is no bar start in range', () => {
    const input = makeBeats();
    const result = half(input, { a: 1, b: 4 });

    expect(result).toEqual([
      { t: 0, down: true },
      { t: 1, down: false },
      { t: 3, down: false },
      { t: 4, down: true },
      { t: 5, down: false },
      { t: 6, down: false },
      { t: 7, down: false },
      { t: 8, down: true },
      { t: 9, down: false },
    ]);
  });

  it('applies the 0.01 s edge tolerance to range boundaries', () => {
    const input: Beat[] = [
      { t: 2.995, down: false },
      { t: 4, down: true },
      { t: 5, down: false },
      { t: 8.995, down: false },
    ];
    const result = half(input, { a: 3, b: 9 });

    expect(result).toEqual([
      { t: 4, down: true },
      { t: 8.995, down: false },
    ]);
  });

  it('returns sorted beats unchanged when no beats fall in range', () => {
    const input = makeBeats().reverse();
    expect(half(input, { a: 2.2, b: 2.8 })).toEqual(makeBeats());
  });
});

describe('double', () => {
  it('adds 2.5 and 3.5 as ordinary beats on 2-4', () => {
    const input = makeBeats();
    const result = double(input, { a: 2, b: 4 });

    expect(result).toEqual([
      { t: 0, down: true },
      { t: 1, down: false },
      { t: 2, down: false },
      { t: 2.5, down: false },
      { t: 3, down: false },
      { t: 3.5, down: false },
      { t: 4, down: true },
      { t: 5, down: false },
      { t: 6, down: false },
      { t: 7, down: false },
      { t: 8, down: true },
      { t: 9, down: false },
    ]);
    expect(input).toEqual(makeBeats());
  });

  it('does not insert midpoints past the end of the range', () => {
    const input: Beat[] = [
      { t: 2, down: false },
      { t: 3, down: false },
      { t: 10, down: false },
    ];
    expect(double(input, { a: 2, b: 4 })).toEqual([
      { t: 2, down: false },
      { t: 2.5, down: false },
      { t: 3, down: false },
      { t: 10, down: false },
    ]);
  });
});

describe('shift', () => {
  it('shifts by -0.02 twice using the returned range, moving the same beats by -0.04 and keeping bar starts', () => {
    const input = makeBeats();
    const first = shift(input, { a: 3, b: 9 }, -0.02);
    const second = shift(first.beats, first.range, -0.02);

    expect(second.range.a).toBeCloseTo(2.96, 6);
    expect(second.range.b).toBeCloseTo(8.96, 6);

    const expectedTimes = [0, 1, 2, 2.96, 3.96, 4.96, 5.96, 6.96, 7.96, 9];
    const expectedDowns = [true, false, false, false, true, false, false, false, true, false];
    expect(second.beats).toHaveLength(expectedTimes.length);
    second.beats.forEach((beat, i) => {
      expect(beat.t).toBeCloseTo(expectedTimes[i], 6);
      expect(beat.down).toBe(expectedDowns[i]);
    });
    expect(input).toEqual(makeBeats());
  });

  it('keeps results sorted and clamps negative times to 0', () => {
    const input: Beat[] = [
      { t: 0, down: true },
      { t: 1, down: false },
      { t: 2, down: false },
    ];
    const result = shift(input, { a: 0, b: 2 }, -0.5);

    expect(result.range).toEqual({ a: 0, b: 1.5 });
    expect(result.beats).toEqual([
      { t: 0, down: true },
      { t: 0.5, down: false },
      { t: 2, down: false },
    ]);
  });

  it('shifts beats later and sorts past untouched beats', () => {
    const input = makeBeats();
    const result = shift(input, { a: 2, b: 4 }, 2.5);

    expect(result.beats.map((b) => b.t)).toEqual([0, 1, 4, 4.5, 5, 5.5, 6, 7, 8, 9]);
    expect(result.range).toEqual({ a: 4.5, b: 6.5 });
  });
});

describe('shift, pressed repeatedly', () => {
  it('Later never picks up the beat at the end of the range, and Earlier undoes it', () => {
    let beats = makeBeats();
    let range = { a: 1, b: 3 };
    for (let i = 0; i < 5; i++) ({ beats, range } = shift(beats, range, 0.02));
    expect(beats.slice(0, 5).map((b) => +b.t.toFixed(3))).toEqual([0, 1.1, 2.1, 3, 4]);
    for (let i = 0; i < 5; i++) ({ beats, range } = shift(beats, range, -0.02));
    expect(beats.slice(0, 5).map((b) => +b.t.toFixed(3))).toEqual([0, 1, 2, 3, 4]);
  });
});

describe('replaceWithTaps, with human timing', () => {
  const times = (taps: number[]) => replaceWithTaps(makeBeats(), { a: 1, b: 5 }, taps).map((b) => +b.t.toFixed(2));

  it('drops a tap meant for the beat just after the range', () => {
    expect(times([1.02, 2.01, 3.03, 3.98, 4.95])).toEqual([0, 1.02, 2.01, 3.03, 3.98, 5, 6, 7, 8, 9]);
  });

  it('counts a slightly early first tap as the first beat', () => {
    expect(times([0.94, 2.01, 3, 4])).toEqual([0, 1, 2.01, 3, 4, 5, 6, 7, 8, 9]);
  });

  it('keeps the first beat when nobody tapped it', () => {
    expect(times([2.01, 3, 4])).toEqual([0, 1, 2.01, 3, 4, 5, 6, 7, 8, 9]);
  });
});

describe('replaceWithTaps', () => {
  it('replaces beats in range with ordinary beats and drops taps outside the range', () => {
    const input = makeBeats();
    const result = replaceWithTaps(input, { a: 3, b: 7 }, [1.5, 5.2, 3.1, 4.2, 7.0, 8.995]);

    expect(result).toEqual([
      { t: 0, down: true },
      { t: 1, down: false },
      { t: 2, down: false },
      { t: 3.1, down: false },
      { t: 4.2, down: false },
      { t: 5.2, down: false },
      { t: 7, down: false },
      { t: 8, down: true },
      { t: 9, down: false },
    ]);
    expect(input).toEqual(makeBeats());
  });

  it('leaves beats unchanged when fewer than 2 taps are provided', () => {
    const input = makeBeats();
    expect(replaceWithTaps(input, { a: 3, b: 7 }, [])).toEqual(input);
    expect(replaceWithTaps(input, { a: 3, b: 7 }, [4.5])).toEqual(input);
  });

  it('leaves beats unchanged when fewer than 2 taps fall inside the range', () => {
    const input = makeBeats();
    expect(replaceWithTaps(input, { a: 3, b: 7 }, [1.0, 4.5, 7.0, 9.0])).toEqual(input);
  });

  it('excludes taps within 0.01 s of the end edge', () => {
    const input = makeBeats();
    const result = replaceWithTaps(input, { a: 3, b: 7 }, [3.5, 5.5, 6.995]);

    expect(result).toEqual([
      { t: 0, down: true },
      { t: 1, down: false },
      { t: 2, down: false },
      { t: 3.5, down: false },
      { t: 5.5, down: false },
      { t: 7, down: false },
      { t: 8, down: true },
      { t: 9, down: false },
    ]);
  });
});

describe('snap', () => {
  it('returns t itself when there are no beats', () => {
    expect(snap([], 3.3)).toBe(3.3);
  });

  it('returns the nearest beat and breaks ties toward the earlier beat', () => {
    const input = makeBeats();
    expect(snap(input, 2.4)).toBe(2);
    expect(snap(input, 2.6)).toBe(3);
    expect(snap(input, 2.5)).toBe(2);
    expect(snap(input, 4)).toBe(4);
  });
});
