import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Song } from '@tempodojo/core-songlab';
import type { KvRepository } from '@tempodojo/storage';
import { FakeEngine } from '../metronome/test-utils';
import { big, memoryKv, press, quickLabels, sheet, touch } from './speed-spec/test-utils';
import { fakeFactories, songRow, type FakeVideoPlayer } from './test-utils';
import type { SongLibrary } from './types';
import { YoutubePlayerScreen } from './YoutubePlayerScreen';

const HINT = 'YouTube only plays this video at the marked speeds here.';

const fakeLibrary = (song: Song): SongLibrary => ({
  loaded: true,
  songs: [song],
  importFile: vi.fn(),
  addYoutube: vi.fn(),
  rename: vi.fn(async () => undefined),
  update: vi.fn(async () => undefined),
  remove: vi.fn(),
  touch: vi.fn(async () => undefined),
  file: vi.fn(async () => undefined),
});

afterEach(() => {
  vi.useRealTimers();
});

/** A player that says what it plays: what was asked, unless `answer` says otherwise. */
function speaking(video: FakeVideoPlayer, answer: (asked: number, now: number) => number = (asked) => asked) {
  let now = 1;
  const listeners = new Set<(rate: number) => void>();
  const say = (rate: number) => {
    if (rate === now) return;
    now = rate;
    listeners.forEach((cb) => cb(rate));
  };
  video.setRate.mockImplementation((asked) => {
    say(answer(asked as number, now));
    return undefined;
  });
  return Object.assign(video, {
    rate: () => now,
    onRate(cb: (rate: number) => void) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    say: (rate: number) => act(() => say(rate)),
  });
}

async function setup(
  patch: Partial<Song> = {},
  { kv, answer }: { kv?: KvRepository; answer?: (asked: number, now: number) => number } = {},
) {
  const song = songRow('y', { kind: 'youtube', fileId: null, fileName: null, youtubeId: 'dQw4w9WgXcQ', ...patch });
  const library = fakeLibrary(song);
  const f = fakeFactories();
  const video = speaking(f.video, answer);
  const engine = new FakeEngine();
  render(
    <YoutubePlayerScreen song={song} library={library} players={f.factories} engine={engine} exercises={[]}
      onBack={vi.fn()} onOpenExercise={vi.fn()} pollMs={10} kv={kv} />,
  );
  await act(async () => undefined);
  await waitFor(() => expect(screen.getByRole('slider', { name: 'Loop end B' }).getAttribute('aria-valuemax')).toBe('240'));
  return { video, engine, library, update: vi.mocked(library.update) };
}

const percent = () => screen.getByTestId('song-percent').textContent;
const head = () => document.querySelector('.song-bpm-value')?.textContent;
const loopBox = () => screen.getByRole('checkbox', { name: 'Loop' });
const key = (k: string) => fireEvent.keyDown(document.body, { key: k });
const wait = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));
const loop = { kind: 'time', startSec: 20, endSec: 23 } as const;

it('a slide is heard at every step of 5 and saved once on letting go', async () => {
  const { video, update } = await setup();
  press(/^Speed/);
  touch('down', 100);
  touch('move', 80);
  expect(video.setRate).toHaveBeenLastCalledWith(0.8);
  touch('move', 72);
  expect(video.setRate).toHaveBeenLastCalledWith(0.7);
  expect(big()).toBe('70 %');
  expect(update).not.toHaveBeenCalled();
  touch('up', 72);
  expect(update).toHaveBeenCalledTimes(1);
  expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ lastPercent: 70 }));
});

it('shows the four quick speeds; a tap takes one; head, song bar and "Clean at" agree', async () => {
  const at = Date.now();
  const section = { id: '1', name: 'Verse', range: loop, bestCleanPercent: 100, exerciseId: null, fromFile: false };
  const { video } = await setup({ bpm: 120, loop, sections: [section] }, {
    kv: memoryKv({ 55: { sec: 90, at }, 65: { sec: 80, at }, 85: { sec: 70, at }, 120: { sec: 60, at } }),
  });
  fireEvent.click(loopBox());
  press(/^Speed/);
  expect(quickLabels()).toEqual(['55 %', '65 %', '85 %', '120 %']);
  press('85 %');
  expect(video.setRate).toHaveBeenLastCalledWith(0.85);
  press('Done');
  expect(percent()).toBe('85 %');
  expect(head()).toBe('102');
  expect(screen.getByRole('button', { name: 'Clean at 85 %' }).getAttribute('aria-disabled')).toBe('true');
});

it('shows what YouTube says it plays, not what was asked', async () => {
  const { video } = await setup({ bpm: 120 });
  press(/^Speed/);
  press('Slower by 5 %');
  video.say(0.75);
  expect(big()).toBe('75 %');
  press('Done');
  expect(percent()).toBe('75 %');
  expect(head()).toBe('90');
});

it('a player that refuses a step of 5 keeps only the marks for this visit', async () => {
  const eight = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
  const { video } = await setup({}, { answer: (asked, now) => (eight.includes(asked) ? asked : now) });
  press(/^Speed/);
  press('Faster by 5 %');
  expect(screen.queryByText(HINT)).toBeNull();
  starts(video);
  await wait(600);
  expect(screen.getByText(HINT)).toBeTruthy();
  press('Faster by 25 %');
  expect(video.setRate).toHaveBeenLastCalledWith(1.25);
  expect(big()).toBe('125 %');
});

it('a player that takes the step keeps the steps of 5', async () => {
  await setup();
  press(/^Speed/);
  press('Faster by 5 %');
  await wait(600);
  expect(screen.queryByText(HINT)).toBeNull();
  expect(big()).toBe('105 %');
});

/** YouTube rounds anything between the steps of 5 down, and says so. */
const roundsDown = (asked: number) => (Math.floor((asked * 100) / 5) * 5) / 100;

it('a stored 72 that plays as 70 is no refusal', async () => {
  const { video, update } = await setup({ lastPercent: 72 }, { answer: roundsDown });
  expect(video.setRate).toHaveBeenLastCalledWith(0.72);
  press(/^Speed/);
  await wait(600);
  expect(screen.queryByText(HINT)).toBeNull();
  expect(big()).toBe('70 %');
  expect(update).not.toHaveBeenCalled();
});

it('with only the marks, a quick speed plays the nearest one, and that is saved, lit and counted', async () => {
  const eight = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
  const at = Date.now();
  const kv = memoryKv({ 60: { sec: 90, at }, 70: { sec: 80, at }, 75: { sec: 70, at }, 80: { sec: 60, at } });
  const { video, update } = await setup({}, { kv, answer: (asked, now) => (eight.includes(asked) ? asked : now) });
  press(/^Speed/);
  press('Faster by 5 %');
  starts(video);
  await wait(600);
  expect(screen.getByText(HINT)).toBeTruthy();
  // The four follow at once: only the marks can be played.
  expect(quickLabels()).toEqual(['50 %', '75 %', '125 %', '150 %']);
  press('75 %');
  expect(video.setRate).toHaveBeenLastCalledWith(0.75);
  expect(big()).toBe('75 %');
  expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ lastPercent: 75 }));
  expect(screen.getByRole('button', { name: '75 %' }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('button', { name: '50 %' }).getAttribute('aria-pressed')).toBe('false');
  press('Done');
  act(() => video.emitPlaying(false));
  vi.useFakeTimers();
  press('Play');
  await act(() => vi.advanceTimersByTimeAsync(11_000));
  const rows = kv.rows.get('speed-use') as Record<string, { sec: number }>;
  expect(rows['75'].sec).toBeGreaterThan(75);
  expect(rows['80'].sec).toBeLessThanOrEqual(60);
});

it.each([25, 60, 175, 200])('a song left at %i %% opens as it is and is not saved', async (lastPercent) => {
  const { video, update } = await setup({ lastPercent });
  expect(video.setRate).toHaveBeenLastCalledWith(lastPercent / 100);
  press(/^Speed/);
  expect(big()).toBe(`${lastPercent} %`);
  await wait(600);
  expect(screen.queryByText(HINT)).toBeNull();
  expect(update).not.toHaveBeenCalled();
});

it('arrows go by 5 and come inside 50 to 150 from outside', async () => {
  const { update } = await setup({ lastPercent: 200 });
  key('ArrowDown');
  expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ lastPercent: 150 }));
  key('ArrowDown');
  expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ lastPercent: 145 }));
});

it('the trainer runs 70, 75, 80 and shows the two brackets', async () => {
  const { video } = await setup({ loop, trainer: { startPercent: 70, targetPercent: 80, stepPercent: 5, everyPasses: 1 } });
  fireEvent.click(loopBox());
  press(/^Speed/);
  expect(screen.getByRole('slider', { name: 'Trainer start' })).toBeTruthy();
  expect(sheet().querySelector('.speed-pad')).toBeNull();
  press('Done');
  expect(percent()).toBe('70 %');
  press('Play');
  for (const speed of ['75 %', '80 %']) {
    for (const t of [20, 21, 22, 23.1]) {
      video.t = t;
      await wait(30);
    }
    expect(percent()).toBe(speed);
  }
});

it('a running count-in takes the new speed', async () => {
  const { video, engine } = await setup({ loop, bpm: 120 });
  press('Song options');
  fireEvent.click(screen.getByRole('checkbox', { name: 'Count-in' }));
  press('Done');
  fireEvent.click(loopBox());
  press('Play');
  for (const t of [20, 21, 22, 23.1]) {
    video.t = t;
    await wait(30);
  }
  expect(engine.start).toHaveBeenLastCalledWith(expect.objectContaining({ bpm: 120 }));
  key('ArrowUp');
  expect(engine.update).toHaveBeenLastCalledWith(expect.objectContaining({ bpm: 126 }));
});

it('counts the speed played for the quick speeds', async () => {
  const kv = memoryKv();
  await setup({ lastPercent: 80 }, { kv });
  vi.useFakeTimers();
  await act(() => vi.advanceTimersByTimeAsync(30_000));
  expect(kv.set).not.toHaveBeenCalled();
  press('Play');
  await act(() => vi.advanceTimersByTimeAsync(11_000));
  expect(kv.rows.get('speed-use')).toHaveProperty('80');
});

it('choosing the stored speed asks for it again when YouTube plays another', async () => {
  const { video, update } = await setup({ lastPercent: 80 });
  video.say(1);
  press(/^Speed/);
  expect(big()).toBe('100 %');
  press('80 %');
  expect(video.setRate).toHaveBeenLastCalledWith(0.8);
  expect(big()).toBe('80 %');
  expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ lastPercent: 80 }));
});

it.each([
  [175, 'ArrowUp'],
  [200, 'ArrowUp'],
  [25, 'ArrowDown'],
])('at %i %% %s does nothing, like the pads', async (lastPercent, arrow) => {
  const { update } = await setup({ lastPercent });
  key(arrow);
  expect(update).not.toHaveBeenCalled();
});

it('without A and B says only that they are needed', async () => {
  await setup({ trainer: { startPercent: 70, targetPercent: 80, stepPercent: 5, everyPasses: 1 } });
  press(/^Speed/);
  expect(screen.getAllByText('Set A and B on the timeline to start the trainer.')).toHaveLength(1);
  expect(screen.queryByText('Turn on Loop to start the trainer.')).toBeNull();
  expect(screen.getByText('Set A and B on the timeline to start the trainer.').closest('.field')?.querySelector('input[type="checkbox"]')).toBeTruthy();
});

/** A player that only has YouTube's listed speeds. */
const listedOnly = (asked: number, now: number) => ([0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].includes(asked) ? asked : now);
const starts = (video: FakeVideoPlayer) => act(() => video.emitPlaying(true));

it('a refused step counts only once the video is playing', async () => {
  const { video } = await setup({}, { answer: listedOnly });
  press(/^Speed/);
  press('Faster by 5 %');
  await wait(600);
  expect(screen.queryByText(HINT)).toBeNull();
  starts(video);
  await wait(600);
  expect(screen.getByText(HINT)).toBeTruthy();
});

it('a speed just chosen and then refused is saved as the one that plays', async () => {
  const { video, update } = await setup({}, { answer: listedOnly });
  press(/^Speed/);
  press('60 %');
  starts(video);
  await wait(600);
  expect(big()).toBe('50 %');
  expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ lastPercent: 50 }));
});

it('a stored speed nobody touched is never rewritten by a refusal', async () => {
  const { video, update } = await setup({ lastPercent: 60 }, { answer: listedOnly });
  starts(video);
  await wait(600);
  press(/^Speed/);
  expect(screen.getByText(HINT)).toBeTruthy();
  expect(update).not.toHaveBeenCalled();
});
