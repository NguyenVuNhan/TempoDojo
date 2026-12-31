import { MAX_BPM, MIN_BPM } from '@tempodojo/core-metronome';
import type { AudioSong } from './types';

export type GridBeat = { t: number; down: boolean };

const FRAMES_PER_SECOND = 44_100;

/** Convert the tempo tapped at a playback rate to the recording's tempo. */
export function originalBpm(tapped: number, rate: number): number {
  if (!Number.isFinite(tapped) || !Number.isFinite(rate) || rate <= 0) return NaN;

  return Math.min(MAX_BPM, Math.max(MIN_BPM, tapped / rate));
}

/** Build the click grid in seconds of the original recording. */
export function audioBeats(song: AudioSong): GridBeat[] {
  const { bpm, audio: { frames, oneSec } } = song;
  if (bpm === null || !Number.isFinite(bpm) || bpm <= 0) return [];
  if (oneSec === null || !Number.isFinite(oneSec) || oneSec < 0) return [];
  if (!Number.isFinite(frames)) return [];

  const duration = frames / FRAMES_PER_SECOND;
  const secondsPerBeat = 60 / bpm;
  if (!Number.isFinite(secondsPerBeat)) return [];

  const beats: GridBeat[] = [];
  for (let index = 0; ; index++) {
    const t = oneSec + index * secondsPerBeat;
    if (t >= duration) break;
    beats.push({ t, down: index % 4 === 0 });
  }
  return beats;
}
