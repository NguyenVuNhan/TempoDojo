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

afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

async function setup() {
  vi.stubEnv('VITE_AUDIO_FILES', '1');
  const { repos, songs } = memorySongRepos([file, source]);
  const { factories, video } = fakeFactories();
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

it('skipKeepsBoth', async () => {
  const { songs, video, openLocal, opened } = await setup();
  await mark(video, 12, 112);
  await waitFor(() => expect(openLocal).toHaveBeenCalledTimes(2));
  await mark(openLocal.mock.results[1].value, 9, 109);
  expect(screen.getByText(/Replace loop/)).toBeTruthy();
  press('Cancel');
  await screen.findByRole('button', { name: 'Song options' });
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
  expect(local.seek).toHaveBeenCalledWith(107);
  expect(local.play).toHaveBeenCalledOnce();
});

it('starts at a saved loop when reopening the recording', async () => {
  const { openLocal } = await setup();
  expect(openLocal.mock.results[0].value.seek).toHaveBeenCalledWith(loop.startSec);
});
