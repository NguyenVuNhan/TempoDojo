import { act, fireEvent, render, screen } from '@testing-library/react';
import type { Song } from '@tempodojo/core-songlab';
import type { KvRepository } from '@tempodojo/storage';
import { GpPlayerScreen } from './GpPlayerScreen';
import { big, memoryKv, press, quickLabels, sheet, touch } from './speed-spec/test-utils';
import { fakeFactories, songRow, storedFile } from './test-utils';
import type { SongLibrary } from './types';

const fakeLibrary = (song: Song): SongLibrary => ({
  loaded: true,
  songs: [song],
  importFile: vi.fn(),
  addYoutube: vi.fn(),
  rename: vi.fn(async () => undefined),
  update: vi.fn(async () => undefined),
  remove: vi.fn(),
  touch: vi.fn(async () => undefined),
  file: vi.fn(async () => storedFile('f-a')),
});

afterEach(() => {
  vi.useRealTimers();
});

async function setup(patch: Partial<Song> = {}, kv?: KvRepository) {
  const song = songRow('a', patch);
  const library = fakeLibrary(song);
  const f = fakeFactories();
  const view = render(
    <GpPlayerScreen song={song} library={library} players={f.factories} exercises={[]} onBack={vi.fn()} onOpenExercise={vi.fn()} kv={kv} />,
  );
  await screen.findByText('Bar 1 of 40');
  const update = vi.mocked(library.update);
  update.mockClear();
  return { ...view, ...f, library, update };
}

const percent = () => screen.getByTestId('song-percent').textContent;
const head = () => document.querySelector('.song-bpm-value')?.textContent;
const key = (k: string, shiftKey = false) => act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey })));

it('a slide is heard at every step and saved once on letting go', async () => {
  const { notation, update } = await setup();
  press(/^Speed/);
  touch('down', 100);
  touch('move', 80);
  expect(notation.setPercent).toHaveBeenLastCalledWith(80);
  expect(update).not.toHaveBeenCalled();
  touch('up', 80);
  expect(update).toHaveBeenCalledTimes(1);
  expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ lastPercent: 80 }));
});

it('shows the four quick speeds of the history; a tap takes one; head and song bar agree', async () => {
  const at = Date.now();
  const { notation, update } = await setup({}, memoryKv({ 55: { sec: 90, at }, 65: { sec: 80, at }, 85: { sec: 70, at }, 120: { sec: 60, at } }));
  press(/^Speed/);
  expect(quickLabels()).toEqual(['55 %', '65 %', '85 %', '120 %']);
  press('65 %');
  expect(notation.setPercent).toHaveBeenLastCalledWith(65);
  expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ lastPercent: 65 }));
  press('Done');
  expect(percent()).toBe('65 %');
  expect(head()).toBe('61');
});

it.each([25, 60, 175, 200])('a song left at %i %% opens as it is', async (lastPercent) => {
  const { notation, update } = await setup({ lastPercent });
  expect(notation.setPercent).toHaveBeenLastCalledWith(lastPercent);
  press(/^Speed/);
  expect(big()).toBe(`${lastPercent} %`);
  expect(update).not.toHaveBeenCalled();
});

it('arrows go one step, Shift goes five, and both stay inside 50 to 150', async () => {
  await setup({ lastPercent: 148 });
  key('ArrowUp');
  expect(percent()).toBe('149 %');
  key('ArrowUp', true);
  expect(percent()).toBe('150 %');
  key('ArrowDown', true);
  expect(percent()).toBe('145 %');
});

it('the tapped tempo goes into 50 to 150', async () => {
  const { notation, update } = await setup();
  press(/^Speed/);
  const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
  press('Tap tempo');
  now.mockReturnValue(3000); // 30 BPM of a file at 94
  press('Tap tempo');
  now.mockRestore();
  expect(notation.setPercent).toHaveBeenLastCalledWith(50);
  expect(update).not.toHaveBeenCalledWith(expect.objectContaining({ lastPercent: 32 }));
});

it('the trainer runs 70, 75, 80; the arrows and pads are off', async () => {
  const { notation, update } = await setup({ trainer: { startPercent: 70, targetPercent: 80, stepPercent: 5, everyPasses: 1 } });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Loop' }));
  expect(percent()).toBe('70 %');
  key('ArrowUp');
  press(/^Speed/);
  expect(sheet().querySelector('.speed-pad')).toBeNull();
  act(() => notation.emitLoopPass());
  expect(percent()).toBe('75 %');
  act(() => notation.emitLoopPass());
  expect(percent()).toBe('80 %');
  press('Done');
  fireEvent.click(screen.getByRole('checkbox', { name: 'Loop' }));
  expect(percent()).toBe('100 %');
  expect(update).not.toHaveBeenCalledWith(expect.objectContaining({ lastPercent: 101 }));
});

it('counts the speed played, but not a count-in', async () => {
  const kv = memoryKv();
  const { notation } = await setup({ lastPercent: 80 }, kv);
  vi.useFakeTimers();
  act(() => {
    notation.emitPlaying(true);
    notation.emitCount(4);
  });
  await act(() => vi.advanceTimersByTimeAsync(30_000));
  expect(kv.set).not.toHaveBeenCalled();
  act(() => notation.emitCount(null));
  await act(() => vi.advanceTimersByTimeAsync(11_000));
  expect(kv.rows.get('speed-use')).toHaveProperty('80');
});

it.each([
  [175, 'ArrowUp', false],
  [200, 'ArrowUp', true],
  [25, 'ArrowDown', false],
])('at %i %% %s does nothing, like the pads', async (lastPercent, arrow, shift) => {
  await setup({ lastPercent });
  key(arrow, shift);
  expect(percent()).toBe(`${lastPercent} %`);
});
