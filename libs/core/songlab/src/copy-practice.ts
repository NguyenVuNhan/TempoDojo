import { sectionEnd, sectionTitles, shownList } from './found';
import type { AudioSong, LoopRange, Song } from './types';

type TimeRange = Extract<LoopRange, { kind: 'time' }>;

function sameRange(saved: Song['loop'], next: TimeRange, within = 0.5) {
  return saved?.kind === 'time' && Math.abs(saved.startSec - next.startSec) <= within &&
    Math.abs(saved.endSec - next.endSec) <= within;
}

export function markSpacing(file: AudioSong, videoDuration: number) {
  return Math.min(file.audio.frames / 44100, videoDuration) / 2;
}

/** How much closer the file's beats may be than the rule, as much as the drift check allows. */
export const FILE_SLACK = 0.1;

/** Each pair is [video, file] in seconds. The second checks the first, never stretches it. */
export function copyPractice(from: Song, to: AudioSong, pairs: [number, number][], makeId: () => string,
  videoDuration = Infinity) {
  const spacing = markSpacing(to, videoDuration);
  const preview = { ...to, lastPercent: from.lastPercent };
  const duration = to.audio.frames / 44100;
  const notes: string[] = [];
  const offset = pairs.length ? pairs[0][1] - pairs[0][0] : 0;
  if (pairs.length !== 2 ||
    !pairs.every(([v, f]) => Number.isFinite(v) && v >= 0 && v <= videoDuration && f >= 0 && f <= duration) ||
    !(spacing > 0) || pairs[1][0] - pairs[0][0] < spacing || pairs[1][1] - pairs[0][1] < spacing - FILE_SLACK - 1e-9 ||
    Math.abs(pairs[1][1] - pairs[1][0] - offset) > 0.1 + 1e-9) {
    return { preview, clipped: 0, drift: true, notes };
  }

  function move(name: string, a: number, b: number, loop = false): TimeRange | null {
    const startSec = Math.max(0, a + offset);
    const endSec = Math.min(duration, b + offset);
    const clipped = a + offset < 0 || b + offset > duration;
    if (!(endSec > startSec) || ((loop || clipped) && endSec - startSec < 1 - 1e-9)) {
      notes.push('Skipped ' + name);
      return null;
    }
    if (clipped) notes.push('Clipped ' + name);
    return { kind: 'time', startSec, endSec };
  }

  if (from.loop?.kind === 'time') {
    const loop = move('loop', from.loop.startSec, from.loop.endSec, true);
    if (loop && !sameRange(to.loop, loop)) preview.loop = loop;
  }
  preview.sections = [...to.sections];
  function add(name: string, start: number, end: number) {
    const range = move(name, start, end);
    // What the recording already had may lie a little off; sections of one copy are only dropped as twins.
    if (!range || preview.sections.some((s, i) => s.name === name &&
      sameRange(s.range, range, i < to.sections.length ? 0.5 : 0.01))) return;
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
