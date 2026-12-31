import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createStemApi, type ProbedAudio } from '@tempodojo/stem-player';
import { createDexieRepositories } from '@tempodojo/storage';
import { FakeEngine } from '../metronome/test-utils';
import { fakeFactories } from '../songs/test-utils';
import { App } from './app';

const probe: ProbedAudio = {
  title: 'My recording',
  info: { format: 'wav', size: 16, sha256: 'a'.repeat(64), frames: 10 * 44100, artist: '', oneSec: null, countIn: false },
  index: { version: 1, rate: 44100, delay: 0, padding: 0, points: [] },
};

let repos: ReturnType<typeof createDexieRepositories>;
const network = vi.fn(async (..._args: unknown[]) => { throw new TypeError('offline'); });
beforeEach(() => {
  vi.stubEnv('VITE_AUDIO_FILES', '1');
  vi.stubGlobal('fetch', network);
  repos = createDexieRepositories(crypto.randomUUID());
});
afterEach(async () => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await repos.db.delete();
});

it('freshOfflinePractice and noStemRequests: a new player adds, plays and returns to a file without any request', async () => {
  const { factories, video } = fakeFactories();
  const openLocal = vi.fn(() => Object.assign(video, {
    setGrid: vi.fn(), setClick: vi.fn(), setLoop: vi.fn(), onCount: () => vi.fn(), onLoopPass: () => vi.fn(),
  }));
  const deps = { ...repos, engine: new FakeEngine(), stemApi: createStemApi(),
    players: { ...factories, inspectAudio: vi.fn(async () => probe), openLocal },
    usage: async () => ({ usedBytes: 0, quotaBytes: 10000 }) };
  const mount = async () => {
    const view = render(<App deps={deps} />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Song' }));
    return view;
  };
  const view = await mount();
  fireEvent.click(await screen.findByText('Add song'));
  fireEvent.change(screen.getByLabelText('Choose a file'), { target: { files: [new File(['RIFF....WAVEfmt '], 'a.wav')] } });
  fireEvent.click(await screen.findByText('My recording'));
  fireEvent.click(await screen.findByRole('button', { name: 'Play' }));
  expect(video.play).toHaveBeenCalled();
  await waitFor(async () => expect((await repos.songs.list())[0].lastOpenedAt).not.toBeNull());
  view.unmount();
  await mount();
  fireEvent.click(await screen.findByText('My recording'));
  expect(await screen.findByRole('button', { name: 'Play' })).toBeTruthy();
  expect(network).not.toHaveBeenCalled();
});
