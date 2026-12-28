import { foundIn } from './fill-song';
import { stemSong } from './test-utils';

describe('foundIn', () => {
  it('combines artist, title and full-speed tempo', () => {
    const beats = Array.from({ length: 8 }, (_, i): [number, 0] => [i / 2, 0]);
    expect(foundIn(stemSong({ artist: 'Band', title: 'Track', beats }))).toEqual({
      title: 'Band - Track',
      bpm: 120,
    });
  });

  it.each([['Band', 'Track by BAND'], ['', 'Track']])(
    'keeps the title for artist "%s" and accepts older answers without beats',
    (artist, title) => {
      expect(foundIn(stemSong({ artist, title }))).toEqual({ title, bpm: null });
    },
  );
});
