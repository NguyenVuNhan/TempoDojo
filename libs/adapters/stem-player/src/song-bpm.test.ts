import { describe, expect, it } from 'vitest';
import type { StemSong } from './contract';
import { songBpm } from './song-bpm';

function fromGaps(gaps: number[], start = 0.5): NonNullable<StemSong['beats']> {
  const beats: NonNullable<StemSong['beats']> = [[start, 1]];
  let t = start;
  for (let i = 0; i < gaps.length; i++) {
    t += gaps[i];
    beats.push([t, (i + 1) % 4 === 0 ? 1 : 0]);
  }
  return beats;
}

function steady(bpm: number, count: number, start = 0.25): NonNullable<StemSong['beats']> {
  const gap = 60 / bpm;
  return Array.from({ length: count }, (_, i) => [start + i * gap, i % 4 === 0 ? 1 : 0]);
}

describe('songBpm', () => {
  it('returns the exact whole BPM for steady beat lists', () => {
    expect(songBpm(steady(120, 8))).toBe(120);
    expect(songBpm(steady(90, 12))).toBe(90);
    expect(songBpm(steady(128, 17))).toBe(128);
    expect(songBpm(fromGaps(Array(9).fill(0.483)))).toBe(124);
    expect(songBpm(fromGaps(Array(9).fill(0.481)))).toBe(125);
  });

  it('finds the median tempo for slightly uneven beat lists', () => {
    // 8 gaps (even count): middle two are 0.49 and 0.51 -> 0.50 -> 120 BPM
    expect(songBpm(fromGaps([0.49, 0.51, 0.49, 0.51, 0.49, 0.51, 0.49, 0.51]))).toBe(120);
    // 9 gaps (odd count): jitter around 0.60 s (100 BPM)
    expect(songBpm(fromGaps([0.58, 0.62, 0.59, 0.6, 0.61, 0.59, 0.61, 0.6, 0.58]))).toBe(100);
    // A single huge pause does not skew the median
    expect(songBpm(fromGaps([0.5, 0.5, 0.5, 4.0, 0.5, 0.5, 0.5, 0.5]))).toBe(120);
  });

  it('ignores occasional missing beats', () => {
    const all = steady(120, 16);
    const withHoles = all.filter((_, i) => i !== 4 && i !== 10);
    expect(songBpm(withHoles)).toBe(120);
  });

  it('returns null for missing, empty, or too-short beat lists', () => {
    expect(songBpm(undefined)).toBeNull();
    expect(songBpm([])).toBeNull();
    expect(songBpm(steady(120, 1))).toBeNull();
    expect(songBpm(steady(120, 7))).toBeNull();
    expect(songBpm(steady(120, 8))).toBe(120);
  });

  it('enforces the 30 to 300 BPM bounds', () => {
    expect(songBpm(steady(30, 8))).toBe(30);
    expect(songBpm(steady(300, 8))).toBe(300);
    expect(songBpm(steady(29, 8))).toBeNull();
    expect(songBpm(steady(301, 8))).toBeNull();
  });

  it('returns null when gaps are non-positive or non-finite', () => {
    const duplicate: NonNullable<StemSong['beats']> = Array.from({ length: 8 }, () => [1, 0]);
    expect(songBpm(duplicate)).toBeNull();

    const nonFinite: NonNullable<StemSong['beats']> = [
      [0, 1],
      [0.5, 0],
      [Number.NaN, 0],
      [1.5, 0],
      [2, 1],
      [2.5, 0],
      [3, 0],
      [3.5, 0],
    ];
    expect(songBpm(nonFinite)).toBeNull();
  });

  it('does not mutate the input list', () => {
    const beats = fromGaps([0.52, 0.48, 0.51, 0.49, 0.5, 0.53, 0.47, 0.5]);
    const copy = beats.map(([t, down]) => [t, down]);
    expect(songBpm(beats)).toBe(120);
    expect(beats).toEqual(copy);
  });
});
