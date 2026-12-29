import { describe, expect, it } from 'vitest';
import { feltBeats, feltBpm, tempoFinder } from './felt-beats';

type Beats = [t: number, down: 0 | 1][];

function song(...parts: { bpm: number; beats: number; bar?: number }[]): Beats {
  const beats: Beats = [];
  let t = 1;
  for (const { bpm, beats: count, bar = 4 } of parts) {
    for (let i = 0; i < count; i++) {
      beats.push([Math.round(t * 50) / 50, i % bar === 0 ? 1 : 0]);
      t += 60 / bpm;
    }
  }
  return beats;
}

describe('felt-beats in core-songlab', () => {
  it('halves doubled stretches and returns felt BPM and local tempo', () => {
    const felt = feltBeats(song({ bpm: 210, beats: 240, bar: 6 }));
    expect(feltBpm(felt)).toBe(105);
    expect(tempoFinder(felt)(5)).toBeCloseTo(105, 0);
  });

  it('doubles on request and drops invalid beats', () => {
    const beats = song({ bpm: 120, beats: 24 });
    expect(feltBpm(feltBeats(beats, true))).toBe(240);
    expect(feltBeats([...beats.slice(0, 4), [Number.NaN, 0], [0.5, 0], ...beats.slice(4)])).toEqual(beats);
  });
});
