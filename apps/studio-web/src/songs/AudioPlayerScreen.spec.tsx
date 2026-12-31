import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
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
  vi.unstubAllEnvs();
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
  vi.stubEnv('VITE_AUDIO_FILES', '1');
  const audio: AudioRepository = { open: vi.fn().mockResolvedValue({}), cover: vi.fn(), save: vi.fn(), find: vi.fn() };
  repos.audio = audio;
  const onTransport = vi.fn();
  function Practice() {
    const library = useSongs(repos, factories.probeScore);
    return library.loaded && <AudioPlayerScreen song={library.songs[0]} library={library} audio={audio}
      players={{ ...factories, openLocal }} onBack={vi.fn()} exercises={[]} onOpenExercise={vi.fn()}
      onTransport={onTransport} pollMs={10000} />;
  }
  const view = render(<Practice />);
  await screen.findByRole('button', { name: 'Play' });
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
  expect(screen.getByLabelText('Count in').textContent).toBe('4');
  key('ArrowRight', 'Position');
  expect(screen.queryByLabelText('Count in')).toBeNull();
  count(3);
  press('Stop');
  expect(screen.queryByLabelText('Count in')).toBeNull();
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
  press('Faster by 1 %');
  press('Faster by 5 %');
  expect(player.setRate).toHaveBeenLastCalledWith(2);
  press('Slower by 1 %');
  expect(await saved()).toMatchObject({ lastPercent: 199 });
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
  fireEvent.click(screen.getByRole('checkbox', { name: 'Count in' }));
  press('Done');
  expect(player.setGrid).toHaveBeenLastCalledWith([], 110, true);
  expect(screen.queryByRole('button', { name: 'Click' })).toBeNull();
  expect(await saved()).toMatchObject({ lastPercent: 25, bpm: 110, audio: { oneSec: null, countIn: true } });
}, 20000);
