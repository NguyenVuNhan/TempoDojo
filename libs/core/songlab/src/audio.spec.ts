import { MAX_BPM, MIN_BPM } from '@tempodojo/core-metronome';
import { describe, expect, it } from 'vitest';
import { audioBeats, originalBpm, type AudioSong } from './index';

const song: AudioSong = {
  id: 'song',
  title: 'Audio practice',
  kind: 'audio',
  fileId: 'file',
  fileName: 'practice.wav',
  youtubeId: null,
  bpm: 120,
  audio: {
    format: 'wav',
    artist: '',
    size: 352_844,
    sha256: '',
    frames: 176_400,
    oneSec: 0,
    countIn: false,
  },
  sections: [],
  lastPercent: 100,
  trainer: null,
  createdAt: 0,
  lastOpenedAt: null,
};

describe('audio beat rules', () => {
  it('gridAtHalfSpeed', () => {
    const bpm = originalBpm(60, 0.5);
    expect(bpm).toBe(120);
    expect(audioBeats({ ...song, bpm }).slice(0, 5)).toEqual([
      { t: 0, down: true },
      { t: 0.5, down: false },
      { t: 1, down: false },
      { t: 1.5, down: false },
      { t: 2, down: true },
    ]);
  });

  it('beforeOne', () => {
    expect(audioBeats({ ...song, audio: { ...song.audio, oneSec: 3.25 } })).toEqual([
      { t: 3.25, down: true },
      { t: 3.75, down: false },
    ]);
  });

  it('endsBeforeDuration', () => {
    expect(audioBeats(song).map(({ t }) => t)).toEqual([0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5]);
  });

  it('noAnchor', () => {
    expect(audioBeats({ ...song, audio: { ...song.audio, oneSec: null } })).toEqual([]);
    expect(audioBeats({ ...song, bpm: null })).toEqual([]);
  });

  it('keeps fractional tempo and calculates each beat from One', () => {
    const bpm = originalBpm(68.75, 0.5);
    const oneSec = 0.125;
    expect(bpm).toBe(137.5);
    const beats = audioBeats({ ...song, bpm, audio: { ...song.audio, oneSec } });
    expect(beats[8]).toEqual({ t: oneSec + 8 * (60 / bpm), down: true });
  });

  it('clamps original BPM to the metronome bounds', () => {
    expect(originalBpm(30, 2)).toBe(MIN_BPM);
    expect(originalBpm(230, 0.5)).toBe(MAX_BPM);
  });

  it('gives no grid for non-finite timing values', () => {
    for (const invalid of [NaN, Infinity, -Infinity]) {
      expect(audioBeats({ ...song, bpm: invalid })).toEqual([]);
      expect(audioBeats({ ...song, audio: { ...song.audio, oneSec: invalid } })).toEqual([]);
      expect(audioBeats({ ...song, audio: { ...song.audio, frames: invalid } })).toEqual([]);
    }
  });

  it('rejects non-finite tap values and rates', () => {
    for (const invalid of [NaN, Infinity, -Infinity]) {
      expect(originalBpm(invalid, 1)).toBeNaN();
      expect(originalBpm(60, invalid)).toBeNaN();
    }
  });
});
