import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { AudioSong } from '@tempodojo/core-songlab';
import type { AudioRepository } from '@tempodojo/storage';
import { AudioPlayerScreen } from './AudioPlayerScreen';
import { fakeFactories, FakeVideoPlayer, memorySongRepos, songRow } from './test-utils';
import { useSongs } from './useSongs';

const loop = { kind: 'time', startSec: 2, endSec: 5 } as const;
const file: AudioSong = {
  ...songRow('audio'), kind: 'audio', fileId: 'local', youtubeId: null, loop,
  audio: { frames: 240 * 44100, format: 'wav', artist: '', size: 123, sha256: 'a'.repeat(64), oneSec: null, countIn: false },
};
const source = songRow('video', { kind: 'youtube', youtubeId: 'vid', lastPercent: 85,
  loop: { kind: 'time', startSec: 12, endSec: 112 } });
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

afterEach(() => { cleanup(); });

async function setup(speed = 85, from = source) {
  const { repos, songs } = memorySongRepos([file, { ...from, lastPercent: speed }]);
  const { factories, video } = fakeFactories();
  video.length = 200;
  const local = () => Object.assign(new FakeVideoPlayer(), {
    setGrid: vi.fn(), setClick: vi.fn(), setLoop: vi.fn(),
    onLoopPass: () => vi.fn(), onCount: () => vi.fn(),
  });
  const openLocal = vi.fn(local);
  const audio: AudioRepository = { open: vi.fn().mockResolvedValue({}), cover: vi.fn().mockResolvedValue(undefined), save: vi.fn(), find: vi.fn() };

  repos.audio = audio;
  function Practice() {
    const library = useSongs(repos, factories.probeScore);
    return library.loaded && <AudioPlayerScreen song={file} library={library} audio={audio}
      players={{ ...factories, openLocal }} onBack={vi.fn()} exercises={[]} onOpenExercise={vi.fn()} />;
  }
  render(<Practice />);
  await screen.findByRole('button', { name: 'Song options' });
  const opened = await songs.get(file.id);
  songs.put.mockClear();
  press('Play');
  press('Song options');
  press('Copy practice from YouTube');
  fireEvent.click(await screen.findByRole('button', { name: source.title }));
  await screen.findByRole('button', { name: 'Mark this beat' });
  return { video, openLocal, songs, factories, opened };
}

async function mark(player: FakeVideoPlayer, a: number, b: number) {
  await waitFor(() => expect(screen.getByRole('button', { name: 'Mark this beat' })).toHaveProperty('disabled', false));
  player.t = a;
  press('Mark this beat');
  player.t = b;
  press('Mark this beat');
}

// Clicks outside act and answers at the first sight of the button: before any effect that still waits.
async function atFirstSight(click: () => void, name: string) {
  const flags = globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean };
  flags.IS_REACT_ACT_ENVIRONMENT = false;
  const shown = new Promise<void>((done) => {
    new MutationObserver((_, observer) => {
      if (!screen.queryByRole('button', { name })) return;
      observer.disconnect();
      done();
    }).observe(document.body, { childList: true, subtree: true });
  });
  click();
  await shown;
  flags.IS_REACT_ACT_ENVIRONMENT = true;
}

it('skipKeepsBoth', async () => {
  const { songs, video, openLocal, opened } = await setup();
  await mark(video, 12, 112);
  await waitFor(() => expect(openLocal).toHaveBeenCalledTimes(2));
  await mark(openLocal.mock.results[1].value, 9, 109);
  expect(screen.getByText(/Replace loop/)).toBeTruthy();
  press('Cancel');
  await screen.findByRole('button', { name: 'Song options' });
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Song options' }));
  expect(songs.put).not.toHaveBeenCalled();
  expect(await songs.get(file.id)).toEqual(opened);
  expect(await songs.get(source.id)).toEqual(source);
});

it('neverTwoPlayers', async () => {
  const { songs, video, openLocal, factories } = await setup();
  expect(openLocal.mock.results[0].value.destroy.mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(factories.video).mock.invocationCallOrder[0]);
  await mark(video, 12, 112);
  await waitFor(() => expect(openLocal).toHaveBeenCalledTimes(2));
  expect(video.destroy.mock.invocationCallOrder[0]).toBeLessThan(openLocal.mock.invocationCallOrder[1]);
  await mark(openLocal.mock.results[1].value, 9, 109);
  expect(songs.put).not.toHaveBeenCalled();
  press('Copy practice');
  await waitFor(() => expect(songs.put).toHaveBeenCalledOnce());
  expect(await songs.get(file.id)).toMatchObject({ lastPercent: 85, loop: { startSec: 9, endSec: 109 } });
  expect(await songs.get(source.id)).toEqual(source);
});

it('offers speed alone if the video cannot play', async () => {
  const { songs, video, opened } = await setup();
  act(() => video.emitError());
  expect(screen.queryByText('Mark this beat')).toBeNull();
  press('Copy speed only');
  await screen.findByRole('button', { name: 'Song options' });
  expect(await songs.get(file.id)).toEqual({ ...opened, lastPercent: 85 });
});

it('marks at original speed without the old loop or count-in, then previews at the copied speed', async () => {
  const { video, openLocal } = await setup();
  await mark(video, 12, 112);
  await waitFor(() => expect(openLocal).toHaveBeenCalledTimes(2));
  const local = openLocal.mock.results[1].value;
  expect(local.setLoop).toHaveBeenCalledWith(null);
  expect(local.setClick).toHaveBeenCalledWith(0);
  expect(local.setGrid).toHaveBeenCalledWith([], null, false);
  expect(local.setRate).toHaveBeenCalledWith(1);
  await mark(local, 9, 109);
  fireEvent.click(screen.getByRole('button', { name: /Preview ending/ }));
  expect(local.setRate).toHaveBeenLastCalledWith(0.85);
  expect(local.seek).toHaveBeenCalledWith(107.3);
  expect(local.play).toHaveBeenCalledOnce();
});

it('starts at a saved loop when reopening the recording', async () => {
  const { openLocal } = await setup();
  expect(openLocal.mock.results[0].value.seek).toHaveBeenCalledWith(loop.startSec);
});

it('shows the beat to match, rejects close marks and clears the warning after seeking', async () => {
  const { video, openLocal } = await setup();
  expect(screen.getByText(/Beat 1 of 2.*Play the video/)).toBeTruthy();
  await mark(video, 12, 13);
  expect(screen.getByText('Choose a beat nearer the end.')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Position'), { target: { value: '112' } });
  expect(screen.queryByText('Choose a beat nearer the end.')).toBeNull();
  press('Mark this beat');
  await screen.findByText(/Now find the same beat in your file.*0:12/);
  await waitFor(() => expect(openLocal).toHaveBeenCalledTimes(2));
  await mark(openLocal.mock.results[1].value, 9, 108.89);
  expect(screen.getByText('Choose a beat nearer the end.')).toBeTruthy();
});

it('repairs one video mark after drift and one file mark in preview without losing the others', async () => {
  const { video, openLocal, songs } = await setup();
  await mark(video, 12, 112);
  await waitFor(() => expect(openLocal).toHaveBeenCalledTimes(2));
  await mark(openLocal.mock.results[1].value, 9, 110);
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: /stay together/ }));
  expect(screen.getByText('One of the beats may be marked wrong.')).toBeTruthy();
  const again = () => screen.getAllByRole('button', { name: /Mark again/ });
  expect(again()).toHaveLength(4);
  fireEvent.click(again()[1]);
  await screen.findByRole('button', { name: 'Mark this beat' });
  fireEvent.change(screen.getByLabelText('Position'), { target: { value: '113' } });
  press('Mark this beat');
  expect(await screen.findByRole('heading', { name: /Preview/ })).toBe(document.activeElement);
  expect(screen.getByText(/hear your second beat after 2 seconds/)).toBeTruthy();
  fireEvent.click(again()[2]);
  press('Earlier');
  press('Later');
  press('Later');
  press('Mark this beat');
  expect(again()).toHaveLength(4);
  press('Copy practice');
  expect(await screen.findByRole('button', { name: 'Song options' })).toBe(document.activeElement);
  expect((await songs.get(file.id))?.loop).toMatchObject({ startSec: 9.01 });
});

it('omits the speed question and action for an unchanged speed', async () => {
  const { video, openLocal } = await setup(file.lastPercent);
  expect(screen.queryByText('Copy speed only')).toBeNull();
  await mark(video, 12, 112);
  await waitFor(() => expect(openLocal).toHaveBeenCalledTimes(2));
  await mark(openLocal.mock.results[1].value, 9, 109);
  expect(screen.queryByText(/Speed .*→/)).toBeNull();
});

it('reports a blocked start after ten seconds and lets the user retry', async () => {
  const { video } = await setup();
  vi.useFakeTimers();
  try {
    video.play.mockImplementationOnce(() => undefined);
    press('Play');
    act(() => vi.advanceTimersByTime(10000));
    expect(screen.getByText(/video didn't start/)).toBeTruthy();
    press('Play');
    expect(screen.queryByText(/video didn't start/)).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

it('uses the chosen position even when the paused video still reports its old time', async () => {
  const { video } = await setup();
  video.seek.mockImplementation(() => undefined);
  fireEvent.change(screen.getByLabelText('Position'), { target: { value: '12' } });
  press('Later');
  press('Mark this beat');
  expect(screen.getByText(/Video 1 · 0:12.01/)).toBeTruthy();
});

it('marks the paused beat after playing past a seek', async () => {
  const { video } = await setup();
  press('Play');
  fireEvent.change(screen.getByLabelText('Position'), { target: { value: '12' } });
  video.t = 14;
  press('Pause');
  press('Mark this beat');
  expect(screen.getByText(/Video 1 · 0:14.00/)).toBeTruthy();
});

it('refuses a first beat too late in the video or in the file', async () => {
  const { video, openLocal } = await setup();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Mark this beat' })).toHaveProperty('disabled', false));
  video.t = 130;
  press('Mark this beat');
  expect(screen.getByText('Choose a beat nearer the start.')).toBeTruthy();
  expect(screen.queryByText(/Video 1 ·/)).toBeNull();
  await mark(video, 12, 112);
  await waitFor(() => expect(openLocal).toHaveBeenCalledTimes(2));
  const local = openLocal.mock.results[1].value;
  await waitFor(() => expect(screen.getByRole('button', { name: 'Mark this beat' })).toHaveProperty('disabled', false));
  local.t = 141;
  press('Mark this beat');
  expect(screen.getByText('Choose a beat nearer the start.')).toBeTruthy();
  expect(screen.queryByText(/File 1 ·/)).toBeNull();
});

it('accepts file beats a few hundredths closer than the video beats', async () => {
  const { video, openLocal } = await setup();
  await mark(video, 12, 112.02);
  await waitFor(() => expect(openLocal).toHaveBeenCalledTimes(2));
  await mark(openLocal.mock.results[1].value, 9, 108.97);
  expect(screen.getByRole('heading', { name: /Preview/ })).toBeTruthy();
});

it('opens the video again on Mark again after it broke off', async () => {
  const { video, factories } = await setup();
  video.t = 12;
  press('Mark this beat');
  act(() => video.emitError());
  press('Mark again · Video 1');
  await screen.findByRole('button', { name: 'Mark this beat' });
  expect(screen.queryByRole('heading', { name: /can’t play/ })).toBeNull();
  expect(factories.video).toHaveBeenCalledTimes(2);
});

it('says when there is nothing new to copy', async () => {
  const same = { ...source, loop: { kind: 'time' as const, startSec: 5, endSec: 8 } };
  const { video, openLocal } = await setup(file.lastPercent, same);
  await mark(video, 12, 112);
  await waitFor(() => expect(openLocal).toHaveBeenCalledTimes(2));
  await mark(openLocal.mock.results[1].value, 9, 109);
  expect(screen.getByText('Nothing new to copy.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Copy practice' })).toBeNull();
});

it('keeps a position chosen as soon as the reopened video shows its controls', async () => {
  const { video, openLocal } = await setup();
  await mark(video, 12, 112);
  await waitFor(() => expect(openLocal).toHaveBeenCalledTimes(2));
  await mark(openLocal.mock.results[1].value, 9, 110);
  await atFirstSight(() => screen.getAllByRole('button', { name: /Mark again/ })[1].click(), 'Mark this beat');
  fireEvent.change(screen.getByLabelText('Position'), { target: { value: '113' } });
  expect(video.t).toBe(113);
  press('Mark this beat');
  expect(await screen.findByRole('heading', { name: /Preview/ })).toBeTruthy();
});

it('has the focus on Song options as soon as that button is back', async () => {
  await setup();
  await atFirstSight(() => screen.getByRole('button', { name: 'Cancel' }).click(), 'Song options');
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Song options' }));
});
