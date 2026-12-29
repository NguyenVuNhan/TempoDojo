import { foundIn } from './fill-song';
import { stemSong } from './test-utils';

function gridBeats(bpm: number, count: number, bar = 4): [number, 0 | 1][] {
  const beats: [number, 0 | 1][] = [];
  let t = 1;
  for (let i = 0; i < count; i++) {
    beats.push([Math.round(t * 50) / 50, i % bar === 0 ? 1 : 0]);
    t += 60 / bpm;
  }
  return beats;
}

describe('foundIn', () => {
  it('combines artist, title and full-speed tempo', () => {
    const beats = Array.from({ length: 8 }, (_, i): [number, 0] => [i / 2, 0]);
    expect(foundIn(stemSong({ artist: 'Band', title: 'Track', beats }))).toEqual({
      title: 'Band - Track',
      bpm: 120,
      countedBpm: 120,
    });
  });

  it('returns felt bpm and old counted bpm when STEM doubled the beats', () => {
    const beats = gridBeats(210, 240, 6);
    expect(foundIn(stemSong({ artist: 'Band', title: 'Fast', beats }))).toEqual({
      title: 'Band - Fast',
      bpm: 105,
      countedBpm: 214,
    });
  });

  it.each([['Band', 'Track by BAND'], ['', 'Track']])(
    'keeps the title for artist "%s" and accepts older answers without beats',
    (artist, title) => {
      expect(foundIn(stemSong({ artist, title }))).toEqual({ title, bpm: null, countedBpm: null });
    },
  );
});
