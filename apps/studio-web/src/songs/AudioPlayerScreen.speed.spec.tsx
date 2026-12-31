import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { AudioSong, Song } from '@tempodojo/core-songlab';
import type { AudioRepository, KvRepository } from '@tempodojo/storage';
import { AudioPlayerScreen } from './AudioPlayerScreen';
import { big, memoryKv, press, quickLabels, sheet, touch } from './speed-spec/test-utils';
import { fakeFactories, memorySongRepos, songRow } from './test-utils';
import { useSongs } from './useSongs';

const recording: AudioSong = {
  ...songRow('audio'), kind: 'audio', fileId: 'local', youtubeId: null,
  audio: { frames: 240 * 44100, format: 'wav', artist: 'Band', size: 123, sha256: 'a'.repeat(64), oneSec: null, countIn: false },
};
const loop = { kind: 'time', startSec: 2, endSec: 3 } as const;

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

async function setup(patch: Partial<Song> = {}, kv?: KvRepository) {
  const song = { ...recording, ...patch };
  const { repos, songs } = memorySongRepos([song]);
  const { factories, video } = fakeFactories();
  let count: (digit: number | null) => void;
  let pass: () => void;
  const player = Object.assign(video, {
    setGrid: vi.fn(), setClick: vi.fn(), setLoop: vi.fn(),
    onLoopPass(cb: typeof pass) { pass = cb; return () => undefined; },
    onCount(cb: typeof count) { count = cb; return () => undefined; },
  });
  vi.stubEnv('VITE_AUDIO_FILES', '1');
  const audio: AudioRepository = { open: vi.fn().mockResolvedValue({}), cover: vi.fn().mockResolvedValue(undefined), save: vi.fn(), find: vi.fn() };
  repos.audio = audio;
  function Practice() {
    const library = useSongs(repos, factories.probeScore);
    return library.loaded && <AudioPlayerScreen song={library.songs[0]} library={library} audio={audio} kv={kv}
      players={{ ...factories, openLocal: () => player }} onBack={vi.fn()} exercises={[]} onOpenExercise={vi.fn()}
      pollMs={10000} />;
  }
  const view = render(<Practice />);
  await waitFor(() => expect(player.setLoop).toHaveBeenCalled());
  songs.put.mockClear();
  return { ...view, player, songs, pass: () => act(() => pass()), count: (n: number | null) => act(() => count(n)), saved: () => songs.get(song.id) };
}

it('a slide is heard at every step and saved once on letting go', async () => {
  const { player, songs, saved } = await setup();
  press(/^Speed/);
  touch('down', 100);
  touch('move', 80);
  expect(player.setRate).toHaveBeenLastCalledWith(0.8);
  touch('move', 70);
  expect(player.setRate).toHaveBeenLastCalledWith(0.7);
  expect(big()).toBe('70 %');
  expect(songs.put).not.toHaveBeenCalled();
  touch('up', 70);
  expect(songs.put).toHaveBeenCalledTimes(1);
  expect(await saved()).toMatchObject({ lastPercent: 70 });
});

it('a touch the phone breaks off brings the old speed back', async () => {
  const { player, songs } = await setup({ lastPercent: 90 });
  press(/^Speed/);
  touch('down', 90);
  touch('move', 60);
  touch('cancel', 60);
  expect(player.setRate).toHaveBeenLastCalledWith(0.9);
  expect(big()).toBe('90 %');
  expect(songs.put).not.toHaveBeenCalled();
});

it('shows the four quick speeds of the history, and a tap takes one', async () => {
  const at = Date.now();
  const { player, saved } = await setup({}, memoryKv({ 55: { sec: 90, at }, 65: { sec: 80, at }, 85: { sec: 70, at }, 120: { sec: 60, at } }));
  await act(async () => undefined);
  press(/^Speed/);
  expect(quickLabels()).toEqual(['55 %', '65 %', '85 %', '120 %']);
  press('65 %');
  expect(player.setRate).toHaveBeenLastCalledWith(0.65);
  expect(await saved()).toMatchObject({ lastPercent: 65 });
});

it('the head, the song bar and "Clean at" show the same speed', async () => {
  const section = { id: '1', name: 'Verse', range: loop, bestCleanPercent: 100, exerciseId: null, fromFile: false };
  const { saved } = await setup({ bpm: 120, loop, sections: [section] });
  press(/^Speed/);
  press('Slower by 1 %');
  press('Done');
  expect(document.querySelector('.song-bpm-value')?.textContent).toBe('119');
  expect(screen.getByTestId('song-percent').textContent).toBe('99 %');
  // A best of 100 stays 100.
  expect(screen.getByRole('button', { name: 'Clean at 99 %' }).getAttribute('aria-disabled')).toBe('true');
  expect(await saved()).toMatchObject({ sections: [{ bestCleanPercent: 100 }] });
});

it.each([25, 60, 175, 200])('a song left at %i %% opens as it is and is not saved', async (lastPercent) => {
  const { player, songs } = await setup({ lastPercent });
  expect(player.setRate).toHaveBeenLastCalledWith(lastPercent / 100);
  press(/^Speed/);
  expect(big()).toBe(`${lastPercent} %`);
  expect(songs.put.mock.calls.filter(([s]) => s.lastPercent !== lastPercent)).toEqual([]);
});

it('arrows go one pad step and come inside 50 to 150 from outside', async () => {
  const { saved } = await setup({ lastPercent: 200 });
  act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' })));
  expect(await saved()).toMatchObject({ lastPercent: 150 });
});

it('the trainer runs 70, 75, 80 and switches the pads off', async () => {
  const { player, pass } = await setup({ loop, trainer: { startPercent: 70, targetPercent: 80, stepPercent: 5, everyPasses: 1 } });
  expect(player.setRate).toHaveBeenLastCalledWith(0.7);
  press(/^Speed/);
  expect(screen.getByRole('slider', { name: 'Trainer start' })).toBeTruthy();
  expect(sheet().querySelector('.speed-pad')).toBeNull();
  pass();
  expect(player.setRate).toHaveBeenLastCalledWith(0.75);
  pass();
  expect(player.setRate).toHaveBeenLastCalledWith(0.8);
  expect(big()).toBe('80 %');
});

it('counts the speed played for the quick speeds, but not a count-in', async () => {
  const kv = memoryKv();
  const { player, count } = await setup({ lastPercent: 80, bpm: 120 }, kv);
  vi.useFakeTimers();
  act(() => player.play());
  count(4);
  await act(() => vi.advanceTimersByTimeAsync(30_000));
  expect(kv.set).not.toHaveBeenCalled();
  count(null);
  await act(() => vi.advanceTimersByTimeAsync(11_000));
  expect(kv.rows.get('speed-use')).toHaveProperty('80');
});

it.each([
  [175, 'ArrowUp'],
  [200, 'ArrowUp'],
  [25, 'ArrowDown'],
])('at %i %% %s does nothing, like the pads', async (lastPercent, key) => {
  const { songs, saved } = await setup({ lastPercent });
  act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key })));
  expect(songs.put.mock.calls.filter(([s]) => s.lastPercent !== lastPercent)).toEqual([]);
  expect(await saved()).toMatchObject({ lastPercent });
});

it('switching the trainer on also turns Loop on when a loop exists', async () => {
  const { player } = await setup({ loop });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Loop' }));
  press(/^Speed/);
  fireEvent.click(screen.getByRole('checkbox', { name: 'Loop trainer' }));
  await waitFor(() => expect(player.setLoop).toHaveBeenLastCalledWith({ a: 2, b: 3 }));
  expect(screen.getByRole('slider', { name: 'Trainer start' })).toBeTruthy();
});

it('without A and B says only that they are needed', async () => {
  await setup({ trainer: { startPercent: 70, targetPercent: 80, stepPercent: 5, everyPasses: 1 } });
  press(/^Speed/);
  expect(screen.getByText('Set A and B on the timeline to start the trainer.')).toBeTruthy();
  expect(screen.queryByText('Turn on Loop to start the trainer.')).toBeNull();
});

/** A drag down the screen, on a track the page has turned. */
function dragDown(from: number, to: number) {
  const rail = document.querySelector('.speed-rail') as HTMLElement;
  rail.getBoundingClientRect = () => new DOMRect(0, 0, 48, 100);
  for (const [type, speed] of [['down', from], ['move', to], ['up', to]] as const) {
    const event = new MouseEvent(`pointer${type}`, { bubbles: true, cancelable: true, clientX: 20, clientY: speed - 50, button: 0 });
    Object.defineProperties(event, { pointerId: { value: 1 }, pointerType: { value: 'touch' } });
    fireEvent(rail.parentElement as HTMLElement, event);
  }
}

it('in the turned fill screen the speed track is dragged down the screen', async () => {
  vi.stubGlobal('innerWidth', 390);
  vi.stubGlobal('innerHeight', 844);
  try {
    const { saved } = await setup();
    press('Fill screen');
    press('All settings');
    press('Speed and trainer');
    dragDown(100, 75);
    expect(big()).toBe('75 %');
    expect(await saved()).toMatchObject({ lastPercent: 75 });
  } finally {
    vi.unstubAllGlobals();
  }
});
