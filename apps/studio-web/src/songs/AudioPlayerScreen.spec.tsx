import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { DEFAULT_MIX, type AudioSong, type Song } from '@tempodojo/core-songlab';
import type { AudioRepository } from '@tempodojo/storage';
import { AudioPlayerScreen } from './AudioPlayerScreen';
import { fakeFactories, memorySongRepos, songRow } from './test-utils';
import { useSongs } from './useSongs';

const recording: AudioSong = {
  ...songRow('audio'), kind: 'audio', fileId: 'local', youtubeId: null,
  audio: { frames: 240 * 44100, format: 'wav', artist: 'Band', size: 123, sha256: 'a'.repeat(64), oneSec: null, countIn: false },
};
const loop = { kind: 'time', startSec: 2, endSec: 3 } as const;
const section = { id: '1', name: 'Verse', range: loop, bestCleanPercent: null, exerciseId: null, fromFile: false };
const beat = { bpm: 120, audio: { ...recording.audio, oneSec: 0, countIn: true } };
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const key = (key: string, label?: string) => fireEvent.keyDown(label ? screen.getByLabelText(label) : window, { key });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
 
});

async function setup(patch: Partial<Song> = {}) {
  const song = { ...recording, ...patch };
  const { repos, songs } = memorySongRepos([song]);
  const { factories, video } = fakeFactories();
  let pass: () => void;
  let count: (digit: number | null) => void;
  const unsubscribe = vi.fn();
  const player = Object.assign(video, {
    setGrid: vi.fn(), setClick: vi.fn(), setLoop: vi.fn(),
    onLoopPass(cb: typeof pass) { pass = cb; return unsubscribe; },
    onCount(cb: typeof count) { count = cb; return unsubscribe; },
  });
  const openLocal = vi.fn(() => player);
  const audio: AudioRepository = { open: vi.fn().mockResolvedValue({}), cover: vi.fn().mockResolvedValue(undefined), save: vi.fn(), find: vi.fn() };
  repos.audio = audio;
  const onTransport = vi.fn();
  function Practice() {
    const library = useSongs(repos, factories.probeScore);
    return library.loaded && <AudioPlayerScreen song={library.songs[0]} library={library} audio={audio}
      players={{ ...factories, openLocal }} onBack={vi.fn()} exercises={[]} onOpenExercise={vi.fn()}
      onTransport={onTransport} pollMs={10000} />;
  }
  const view = render(<Practice />);
  // Play can render before React runs the effects that configure the new player.
  await waitFor(() => expect(player.setLoop).toHaveBeenCalled());
  return { ...view, player, openLocal, factories, unsubscribe, onTransport,
    pass: () => act(() => pass()), count: (n: number) => act(() => count(n)),
    saved: () => songs.get(song.id) };
}

it('tapThenOne', async () => {
  const { player, saved, openLocal } = await setup({ lastPercent: 50 });
  press('Play');
  expect(player.play).toHaveBeenCalledOnce();
  press('Set beat');
  const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
  press('Tap tempo');
  now.mockReturnValue(2000);
  press('Tap tempo');
  now.mockRestore();
  player.t = 2.345;
  press('One');
  expect(player.setGrid).toHaveBeenLastCalledWith(expect.arrayContaining([{ t: 2.345, down: true }]), 120, false);
  expect(player.setClick).toHaveBeenLastCalledWith(DEFAULT_MIX.clickLevel);
  press('Save');
  expect(await saved()).toMatchObject({ bpm: 120, audio: { oneSec: 2.345 } });
  expect(openLocal).toHaveBeenCalledOnce();
  expect(player.play).toHaveBeenCalledOnce();
  expect(player.pause).not.toHaveBeenCalled();
}, 20000);

it('nudgeAndSave', async () => {
  const { player, saved } = await setup();
  press('Set beat');
  fireEvent.change(screen.getByLabelText('Song BPM'), { target: { value: '99.75' } });
  player.t = 1;
  press('One');
  press('Earlier');
  expect(player.setGrid.mock.lastCall?.[0][0].t).toBeCloseTo(0.99);
  press('Later');
  press('Later');
  press('Save');
  expect(await saved()).toMatchObject({ bpm: 99.75, audio: { oneSec: 1.01 } });
  press('Song options');
  press('Set beat');
  player.t = 12;
  press('One');
  press('Cancel');
  expect(player.setGrid.mock.lastCall?.[0][0].t).toBeCloseTo(1.01);
}, 20000);

it('practiceAfterReload', async () => {
  const view = await setup({ ...beat, sections: [section] });
  press('Play');
  key('ArrowDown');
  press('Click');
  view.player.t = 2;
  key('Enter', 'Loop start A');
  view.player.t = 3;
  key('Enter', 'Loop end B');
  press('Clean at 99 %');
  expect(view.openLocal).toHaveBeenCalledOnce();
  expect(view.player.play).toHaveBeenCalledOnce();
  view.unmount();
  const saved = await view.saved();
  expect(saved).toMatchObject({ lastPercent: 99, loop, sections: [{ bestCleanPercent: 99 }] });
  const { player } = await setup(saved);
  expect(player.setRate).toHaveBeenCalledWith(0.99);
  expect(player.setClick).toHaveBeenCalledWith(DEFAULT_MIX.clickLevel);
  expect(player.setLoop).toHaveBeenCalledWith({ a: 2, b: 3 });
  expect(player.setGrid).toHaveBeenCalledWith(expect.any(Array), 120, true);
}, 20000);

it('trainerWrapOnce', async () => {
  const { player, pass } = await setup({ loop, trainer: { startPercent: 71, targetPercent: 90, stepPercent: 2, everyPasses: 1 } });
  press('Play');
  expect(player.setRate).toHaveBeenLastCalledWith(0.71);
  pass();
  expect(player.setRate).toHaveBeenLastCalledWith(0.73);
  key('ArrowUp');
  expect(player.setRate).toHaveBeenLastCalledWith(0.73);
  expect(player.play).toHaveBeenCalledOnce();
});

it('manualNowNext', async () => {
  const chorus = { ...section, id: '2', name: 'Chorus', range: { ...loop, startSec: 4, endSec: 9 } };
  await setup({ sections: [chorus, { ...section, range: { ...loop, startSec: 0 } }] });
  expect(screen.getByLabelText('Now').textContent).toContain('Verse');
  expect(screen.getByLabelText('Next').textContent).toContain('Chorus');
  key('ArrowRight', 'Position');
  expect(screen.getByLabelText('Now').textContent).toContain('Chorus');
  expect(screen.queryByLabelText('Next')).toBeNull();
});

it('noDrumControls', async () => {
  const { factories } = await setup(beat);
  press('Click');
  press('Song options');
  expect(document.body.textContent).not.toMatch(/drums|stem|split|network|youtube/i);
  expect(document.querySelector('iframe')).toBeNull();
  expect(factories.video).not.toHaveBeenCalled();
});

it('leaveDuringCount', async () => {
  const { count, player, unsubscribe, unmount, onTransport } = await setup({ bpm: 120, audio: { ...recording.audio, countIn: true } });
  expect(player.setGrid).toHaveBeenCalledWith([], 120, true);
  press('Play');
  count(4);
  expect(screen.getByLabelText('Count-in').textContent).toBe('4');
  key('ArrowRight', 'Position');
  expect(screen.queryByLabelText('Count-in')).toBeNull();
  count(3);
  press('Stop');
  expect(screen.queryByLabelText('Count-in')).toBeNull();
  press('Play');
  count(2);
  unmount();
  expect(unsubscribe).toHaveBeenCalledTimes(2);
  expect(player.destroy).toHaveBeenCalledOnce();
  expect(onTransport).toHaveBeenLastCalledWith('stop', { kind: 'song', songId: recording.id });
}, 20000);

it('keeps speed changes in one-percent steps within the audio limits', async () => {
  const { player, saved } = await setup({ lastPercent: 199 });
  press('Play');
  press(/^Speed/);
  // Above the track the first change comes inside 50 to 150.
  press('Slower by 1 %');
  press('Faster by 1 %');
  expect(player.setRate).toHaveBeenLastCalledWith(1.5);
  press('Slower by 1 %');
  expect(await saved()).toMatchObject({ lastPercent: 149 });
  expect(player.play).toHaveBeenCalledOnce();
  expect(player.pause).not.toHaveBeenCalled();
}, 20000);

it('saves count in without an anchor and keeps click unavailable', async () => {
  const { player, saved } = await setup({ lastPercent: 25 });
  key('ArrowDown');
  press('Set beat');
  fireEvent.change(screen.getByLabelText('Song BPM'), { target: { value: '110' } });
  press('Save');
  press('Song options');
  fireEvent.click(screen.getByRole('checkbox', { name: 'Count-in' }));
  press('Done');
  expect(player.setGrid).toHaveBeenLastCalledWith([], 110, true);
  expect(screen.queryByRole('button', { name: 'Click' })).toBeNull();
  expect(await saved()).toMatchObject({ lastPercent: 25, bpm: 110, audio: { oneSec: null, countIn: true } });
}, 20000);

const chorus = { ...section, id: '2', name: 'Chorus', range: { kind: 'time' as const, startSec: 4, endSec: 9 } };
const first = { ...section, range: { ...loop, startSec: 0 } };
const filled = () => screen.getByRole('main').getAttribute('data-fill');
const middle = () => document.querySelector('.recording-body') as HTMLElement;

it('fills the screen without drums or a sheet and leaves with the same player', async () => {
  const { openLocal, player } = await setup();
  expect(filled()).toBeNull();
  press('Fill screen');
  expect(filled()).toBe('true');
  for (const name of ['All settings', 'Loop', 'Play', 'Exit fill screen']) screen.getByRole('button', { name });
  for (const name of ['Drums', 'Click', 'Song options', /sheet/i])
    expect(screen.queryByRole('button', { name })).toBeNull();
  expect(screen.queryByRole('button', { name: 'All sections' })).toBeNull();
  press('Play');
  expect(player.play).toHaveBeenCalledOnce();
  expect(document.querySelector('.loop-track')?.getAttribute('data-slim')).toBe('true');
  press('Exit fill screen');
  expect(filled()).toBeNull();
  expect(document.querySelector('.loop-track')?.getAttribute('data-slim')).toBeNull();
  expect(openLocal).toHaveBeenCalledOnce();
  expect(player.destroy).not.toHaveBeenCalled();
});

it('switches the click from the fullscreen bar once a beat is set', async () => {
  const { player, saved } = await setup(beat);
  press('Fill screen');
  const click = screen.getByRole('switch', { name: 'Click' });
  expect(click.getAttribute('aria-checked')).toBe('false');
  fireEvent.click(click);
  expect(click.getAttribute('aria-checked')).toBe('true');
  expect(player.setClick).toHaveBeenLastCalledWith(DEFAULT_MIX.clickLevel);
  expect((await saved())?.mix?.click).toBe(true);
});

it('keeps the number and the present and next section in the middle of fullscreen', async () => {
  const { player, count } = await setup({ bpm: 120, sections: [chorus, first] });
  press('Fill screen');
  expect(screen.getByLabelText('Elapsed time').textContent).toBe('0:00');
  expect(screen.getByLabelText('Now').textContent).toContain('Verse');
  expect(screen.getByLabelText('Next').textContent).toContain('Chorus');
  expect(screen.queryByRole('button', { name: 'Set beat' })).toBeNull();
  expect(middle().querySelector('.audio-pass')).toBeNull();
  press('Play');
  count(3);
  expect(screen.getByLabelText('Count-in').textContent).toBe('3');
  expect(document.querySelector('.fill-count')).toBeNull();
  expect(player.play).toHaveBeenCalledOnce();
});

it('lists all sections in fullscreen, loops the chosen one, keeps it looping on a second tap, and Loop turns it off', async () => {
  const { player, saved } = await setup({ sections: [chorus, first] });
  press('Fill screen');
  press('All sections');
  press(/^Chorus/);
  expect(player.setLoop).toHaveBeenLastCalledWith({ a: 4, b: 9 });
  expect(player.seek).toHaveBeenLastCalledWith(4);
  expect(screen.getByRole('button', { name: 'All sections' }).textContent).toBe('Chorus');
  expect(screen.getByRole('button', { name: 'Loop' }).getAttribute('aria-pressed')).toBe('true');
  // Tapping the already-looping section again keeps it looping; the Loop button turns it off.
  press(/^Chorus/);
  expect(screen.getByRole('button', { name: 'Loop' }).getAttribute('aria-pressed')).toBe('true');
  press('Loop');
  expect(player.setLoop).toHaveBeenLastCalledWith(null);
  expect((await saved())?.loop).toEqual({ kind: 'time', startSec: 4, endSec: 9 });
});

it('reaches speed, sections and song options through All settings in fullscreen', async () => {
  await setup();
  press('Fill screen');
  press('All settings');
  press('Speed and trainer');
  screen.getByRole('dialog', { name: 'Speed' });
  press('Done');
  press('All settings');
  press('Song options');
  screen.getByRole('dialog', { name: 'Song options' });
  press('Done');
  press('All settings');
  press(/^Sections/);
  expect(screen.getByRole('main').getAttribute('data-docked')).toBe('true');
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(screen.getByRole('main').getAttribute('data-docked')).toBeNull();
  expect(filled()).toBe('true');
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'All settings' }));
  // Pressed inside the column it closes the column only, and so does Done.
  press('All settings');
  press(/^Sections/);
  // Marked as used before it reaches the window: a browser would otherwise hand the key on to fullscreen.
  let used = false;
  const see = (e: KeyboardEvent) => { used = e.defaultPrevented; };
  document.body.addEventListener('keydown', see);
  fireEvent.keyDown(screen.getByRole('dialog', { name: 'Sections' }), { key: 'Escape' });
  document.body.removeEventListener('keydown', see);
  expect(used).toBe(true);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(filled()).toBe('true');
  press('All settings');
  press(/^Sections/);
  press('Done');
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'All settings' }));
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(filled()).toBeNull();
});

it('turns the track with the page on an upright phone', async () => {
  vi.stubGlobal('innerWidth', 390);
  vi.stubGlobal('innerHeight', 844);
  try {
    const { saved } = await setup({ loop: { kind: 'time', startSec: 29, endSec: 40 } });
    press('Fill screen');
    expect(screen.getByRole('main').getAttribute('data-turned')).toBe('true');
    const b = screen.getByRole('slider', { name: 'Loop end B' });
    vi.spyOn(b.parentElement!, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 30, 240));
    fireEvent.pointerDown(b, { pointerId: 1, clientX: 20, clientY: 140 });
    fireEvent.pointerMove(b, { pointerId: 1, clientX: 20, clientY: 148 });
    fireEvent.pointerUp(b, { pointerId: 1, clientX: 20, clientY: 148 });
    expect((await saved())?.loop).toEqual({ kind: 'time', startSec: 29, endSec: 48 });
  } finally {
    vi.unstubAllGlobals();
  }
});

it('suspends a saved loop in Set beat, then restores it on the audio page', async () => {
  const { player } = await setup({ loop });
  press('Set beat');
  expect(player.setLoop).toHaveBeenLastCalledWith(null);
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Play' }));
  expect(player.seek).not.toHaveBeenCalled();
  press('Cancel');
  expect(player.setLoop).toHaveBeenLastCalledWith({ a: 2, b: 3 });
});
