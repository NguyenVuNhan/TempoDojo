import { expect, it } from 'vitest';
import { copyPractice, type AudioSong, type Song } from './index';

const range = (startSec: number, endSec: number) => ({ kind: 'time' as const, startSec, endSec });
const section = (name: string, start: number, end: number) => ({
  name, id: name, range: range(start, end), bestCleanPercent: 99, exerciseId: null, fromFile: false,
});
const file: AudioSong = {
  id: 'file', title: 'Practice', fileId: 'wav', fileName: 'test.wav', youtubeId: null, kind: 'audio',
  audio: { format: 'wav', frames: 120 * 44100, size: 1, artist: '', sha256: '', oneSec: null, countIn: false },
  bpm: null, sections: [section('Mine', 3, 6)], loop: range(2, 4), lastPercent: 100, trainer: null,
  createdAt: 0, lastOpenedAt: null,
};
const video: Song = {
  ...file, audio: undefined, id: 'video', kind: 'youtube', youtubeId: 'vid', fileId: null,
  lastPercent: 85, loop: range(12, 112), sections: [section('Solo', 15, 24)],
  stem: { id: 'split', ready: true, drums: true },
};
const pairs: [number, number][] = [[12, 9], [112, 109]];
const copy = (from = video, to = file, marks = pairs) => {
  let id = 0;
  return copyPractice(from, to, marks, () => 'new' + ++id);
};

it('earlierIntro', () => {
  const original = structuredClone(video);
  const { preview, clipped, drift } = copy();
  expect([clipped, drift]).toEqual([0, false]);
  expect(preview).toEqual({ ...file, lastPercent: 85, loop: range(9, 109),
    sections: [...file.sections, { ...section('Solo', 12, 21), id: 'new1', bestCleanPercent: null }] });
  expect(copy(video, preview).preview).toEqual(preview);
  expect(video).toEqual(original);
  expect(file.sections).toHaveLength(1);
});

it('lateDrift', () => {
  expect(copy(video, file, [[12, 9], [112, 109.1]]).drift).toBe(false);
  const bad: [number, number][][] = [[], [[12, 9]], [[12, 9], [112, 109.101]],
    [[12, 9], [12, 9]], [[12, 9], [11, 8]], [[12, 9], [13, NaN]]];
  for (const marks of bad) {
    expect(copy(video, file, marks)).toMatchObject({ drift: true, preview: { ...file, lastPercent: 85 } });
  }
});

it('keeps every track speed exactly', () => {
  for (let lastPercent = 50; lastPercent <= 150; lastPercent++) {
    expect(copy({ ...video, lastPercent }).preview.lastPercent).toBe(lastPercent);
  }
});

it('correctedShiftOnce', () => {
  const found = {
    state: 'ready' as const, run: 'run', shift: 4, duration: 60, beats: [], unsent: [], undo: [],
    drums: { changes: [], fills: [] }, list: [], mine: { checked: true, base: 'run', changedAt: 1,
      list: [{ id: 'a', kind: 'verse' as const, start: 0 }, { id: 'b', kind: 'verse' as const, start: 20 }] },
  };
  const from = { ...video, found, sections: [] };
  expect(copy(from).preview.sections.slice(1)).toEqual([
    { ...section('Verse 1', 1, 21), id: 'new1', bestCleanPercent: null },
    { ...section('Verse 2', 21, 61), id: 'new2', bestCleanPercent: null },
  ]);
  found.mine.checked = false;
  expect(copy(from).preview.sections).toEqual(file.sections);
});

it('clippedPreview', () => {
  const { preview, clipped } = copy({ ...video, loop: range(1, 3.9),
    sections: [section('Start', 0, 8), section('End', 120, 130), section('Gone', 130, 135)] });
  expect(clipped).toBe(4);
  expect(preview.loop).toEqual(file.loop);
  expect(preview.sections.map(s => s.range)).toEqual([range(3, 6), range(0, 5), range(117, 120)]);
});

it('retains a short named section even when it is too short for a loop', () => {
  const { preview } = copy({ ...video, loop: range(3, 3.5), sections: [section('Hit', 3, 3.5)] });
  expect(preview.loop).toEqual(file.loop);
  expect(preview.sections.at(-1)?.range).toEqual(range(0, 0.5));
});

it.each([0.02, 0.1, 0.5])('preserves saved ranges and history after remarking %s seconds later', delta => {
  const saved = copy().preview;
  const solo = { ...saved.sections[1], bestCleanPercent: 90, exerciseId: 'linked' };
  saved.sections[1] = solo;
  const { preview } = copy(video, saved, [[12, 9 + delta], [112, 109 + delta]]);
  expect(preview.sections).toEqual(saved.sections);
  expect(preview.loop).toBe(saved.loop);
  expect(copy(video, saved, [[12, 9.501], [112, 109.501]]).preview.sections).toHaveLength(3);
});

it('requires half the shorter duration between both pairs', () => {
  expect(copy(video, file, [[0, 0], [60, 59.89]]).drift).toBe(true);
  expect(copy(video, file, [[0, 0], [59.99, 60]]).drift).toBe(true);
  expect(copyPractice(video, file, [[0, 0], [40, 40]], () => 'id', 80).drift).toBe(false);
  expect(copyPractice(video, file, [[0, 0], [39, 39]], () => 'id', 80).drift).toBe(true);
});

it('skips a clipped section fragment shorter than a second', () => {
  const { preview, notes } = copy({ ...video, sections: [section('Hit', 0, 3.01)] });
  expect(preview.sections).toEqual(file.sections);
  expect(notes).toEqual(['Skipped Hit']);
});

it('copies two same-named sections that lie close together', () => {
  const riffs = { ...video, loop: null, sections: [section('Riff', 70, 71.2), section('Riff', 70.4, 71.6)] };
  const { preview } = copy(riffs);
  expect(preview.sections.slice(1).map(s => s.range)).toEqual([range(67, 68.2), range(67.4, 68.6)]);
  expect(copy(riffs, preview).preview.sections).toEqual(preview.sections);
});

it('copies a section listed twice only once', () => {
  const twice = { ...video, loop: null, sections: [section('Riff', 70, 71.2), section('Riff', 70, 71.2)] };
  expect(copy(twice).preview.sections).toHaveLength(2);
});

it('allows the file beats 0.1 s less than half the shorter length', () => {
  expect(copy(video, file, [[0, 0], [60.02, 59.97]]).drift).toBe(false);
});
