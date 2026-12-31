import { sectionEnd, sectionTitles, shownList } from './found';
import type { AudioSong, LoopRange, Song } from './types';

type TimeRange = Extract<LoopRange, { kind: 'time' }>;

/** Each pair is [video, file] in seconds. The second checks the first, never stretches it. */
export function copyPractice(from: Song, to: AudioSong, pairs: [number, number][], makeId: () => string) {
  const preview = { ...to, lastPercent: from.lastPercent };
  const duration = to.audio.frames / 44100;
  const notes: string[] = [];
  const offset = pairs.length ? pairs[0][1] - pairs[0][0] : 0;
  if (pairs.length !== 2 ||
    !pairs.every(([v, f]) => Number.isFinite(v) && v >= 0 && f >= 0 && f <= duration) ||
    pairs[1][0] <= pairs[0][0] || pairs[1][1] <= pairs[0][1] ||
    Math.abs(pairs[1][1] - pairs[1][0] - offset) > 0.1 + 1e-9) {
    return { preview, clipped: 0, drift: true, notes };
  }

  function move(name: string, a: number, b: number, minLength = 0): TimeRange | null {
    const startSec = Math.max(0, a + offset);
    const endSec = Math.min(duration, b + offset);
    if (!(endSec > startSec) || endSec - startSec < minLength - 1e-9) {
      notes.push('Skipped ' + name);
      return null;
    }
    if (a + offset < 0 || b + offset > duration) notes.push('Clipped ' + name);
    return { kind: 'time', startSec, endSec };
  }

  if (from.loop?.kind === 'time') {
    preview.loop = move('loop', from.loop.startSec, from.loop.endSec, 1) ?? to.loop;
  }
  preview.sections = [...to.sections];
  function add(name: string, start: number, end: number) {
    const range = move(name, start, end);
    if (!range || preview.sections.some(s => s.name === name && s.range.kind === 'time' &&
      Math.abs(s.range.startSec - range.startSec) < 1e-9 && Math.abs(s.range.endSec - range.endSec) < 1e-9)) return;
    preview.sections.push({ id: makeId(), name, range, fromFile: false, exerciseId: null, bestCleanPercent: null });
  }
  for (const { name, range, fromFile } of from.sections) {
    if (!fromFile && name.trim() && range.kind === 'time') add(name, range.startSec, range.endSec);
  }
  const { found } = from;
  if (found?.mine?.checked) {
    const list = shownList(found);
    const titles = sectionTitles(list);
    list.forEach((part, i) => add(titles[i], part.start + found.shift,
      sectionEnd(list, i, found.duration) + found.shift));
  }
  return { preview, clipped: notes.length, drift: false, notes };
}
