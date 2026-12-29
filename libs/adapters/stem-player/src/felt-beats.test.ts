import { describe, expect, it } from 'vitest';
import { feltBeats, feltBpm, tempoFinder } from './felt-beats';

type Beats = [t: number, down: 0 | 1][];

/** Beats as the detector gives them: on a grid of 0.02 s. */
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

const gaps = (beats: Beats) => beats.slice(1).map((beat, i) => beat[0] - beats[i][0]);

describe('feltBpm', () => {
  it('measures over several beats, so the 0.02 s grid does not show', () => {
    for (const bpm of [93, 97, 105, 124, 138]) expect(feltBpm(feltBeats(song({ bpm, beats: 200 })))).toBe(bpm);
  });

  it('counts eighth notes as half: 210 with six in a bar is 105 with three', () => {
    const felt = feltBeats(song({ bpm: 210, beats: 240, bar: 6 }));
    expect(feltBpm(felt)).toBe(105);
    expect(felt.slice(0, 7).map((beat) => beat[1])).toEqual([1, 0, 0, 1, 0, 0, 1]);
  });

  it('is null for songs without enough beats', () => {
    expect(feltBpm(feltBeats(undefined))).toBeNull();
    expect(feltBpm(feltBeats(song({ bpm: 120, beats: 7 })))).toBeNull();
    expect(tempoFinder([])(3)).toBeNull();
  });
});

describe('feltBeats', () => {
  it('leaves an ordinary song alone', () => {
    const beats = song({ bpm: 124, beats: 100 });
    expect(feltBeats(beats)).toEqual(beats);
  });

  it('keeps a slow start, and halves only where the detector doubled', () => {
    const felt = feltBeats(song({ bpm: 75, beats: 60 }, { bpm: 150, beats: 60 }, { bpm: 194, beats: 400 }));
    const at = tempoFinder(felt);
    expect(at(20)).toBeCloseTo(75, 0);
    expect(at(60)).toBeCloseTo(75, 0);
    expect(at(130)).toBeCloseTo(97, 0);
    expect(feltBpm(felt)).toBe(97);
  });

  it('changes the way of counting on the right beat, so the click never runs double for a moment', () => {
    const felt = feltBeats(song({ bpm: 75, beats: 60 }, { bpm: 150, beats: 60 }, { bpm: 75, beats: 200 }));
    expect(Math.min(...gaps(felt))).toBeGreaterThan(0.75);
    expect(Math.max(...gaps(felt))).toBeLessThan(0.85);
  });

  it('keeps a real change to a faster part', () => {
    const felt = feltBeats(song({ bpm: 80, beats: 100 }, { bpm: 130, beats: 200 }));
    expect(tempoFinder(felt)(30)).toBeCloseTo(80, 0);
    expect(tempoFinder(felt)(120)).toBeCloseTo(130, 0);
  });

  it('finds the bars again after one with an odd number of beats, without two clicks close together', () => {
    const beats = [...song({ bpm: 200, beats: 85 })];
    const end = beats[84][0];
    beats.push(...song({ bpm: 200, beats: 80 }).map(([t, down]): [number, 0 | 1] => [t - 1 + end + 0.3, down]));
    const felt = feltBeats(beats);
    expect(Math.min(...gaps(felt))).toBeGreaterThan(0.5);
    const late = felt.filter((beat) => beat[0] > end + 3);
    expect(late.filter((beat) => beat[1] === 1).length).toBeGreaterThanOrEqual(late.length / 2 - 1);
  });

  it('doubles on request: the beats as found where they were halved, and one in between elsewhere', () => {
    const fast = song({ bpm: 200, beats: 100 });
    expect(feltBeats(fast, true)).toEqual(fast);
    expect(feltBpm(feltBeats(song({ bpm: 100, beats: 100 }), true))).toBe(200);
  });

  it('drops beats that are no number or go back in time', () => {
    const beats = song({ bpm: 120, beats: 20 });
    expect(feltBeats([...beats.slice(0, 5), [Number.NaN, 0], [1, 0], ...beats.slice(5)])).toEqual(beats);
  });
});
