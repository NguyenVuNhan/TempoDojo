import type { StemSong } from './contract';

const MIN_BEATS = 8;
const MIN_BPM = 30;
const MAX_BPM = 300;

/** Whole beats per minute at full speed, from the middle one of all gaps; null under 8 beats or outside 30–300. */
export function songBpm(beats: StemSong['beats']): number | null {
  if (!beats || beats.length < MIN_BEATS) return null;
  const gaps: number[] = [];
  for (let i = 1; i < beats.length; i++) {
    const gap = beats[i][0] - beats[i - 1][0];
    if (Number.isFinite(gap) && gap > 0) gaps.push(gap);
  }
  if (gaps.length < MIN_BEATS - 1) return null;
  gaps.sort((a, b) => a - b);
  const mid = Math.floor(gaps.length / 2);
  const middle = gaps.length % 2 === 1 ? gaps[mid] : (gaps[mid - 1] + gaps[mid]) / 2;
  const bpm = Math.round(60 / middle);
  if (!Number.isFinite(bpm) || bpm < MIN_BPM || bpm > MAX_BPM) return null;
  return bpm;
}
