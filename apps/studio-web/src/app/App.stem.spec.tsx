import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { PracticeEvent } from '@tempodojo/core-practice';
import type { Song } from '@tempodojo/core-songlab';
import { StemError, type StemApi } from '@tempodojo/stem-player';
import { type ArchivePort, type KvRepository } from '@tempodojo/storage';
import { memoryLadderRepos } from '../ladder/test-utils';
import { FakeEngine, MemoryRepo } from '../metronome/test-utils';
import { fakeFactories, memorySongRepos, songRow, storedFile } from '../songs/test-utils';
import { FakeSplitPlayer, fakeStemApi, stemSong } from '../stem/test-utils';
import { App, type AppDeps } from './app';

vi.mock('../songs/video-title', () => ({ videoTitle: async () => 'Africa' }));

class MemoryKv implements KvRepository {
  rows = new Map<string, unknown>();
  set = vi.fn(async (key: string, value: unknown) => {
    this.rows.set(key, value);
  });
  async get<T = unknown>(key: string): Promise<T | undefined> {
    return this.rows.get(key) as T | undefined;
  }
}

interface SetupOptions {
  empty?: boolean;
  lastTab?: string;
  storedStem?: { name: string } | { signedOut: true };
  stemApi?: ReturnType<typeof fakeStemApi>;
  youtubeStem?: Song['stem'];
  archive?: ArchivePort;
  usage?: AppDeps['usage'];
}

const setup = (opts: SetupOptions = {}) => {
  const kv = new MemoryKv();
  if (opts.lastTab) kv.rows.set('lastTab', opts.lastTab);
  if (opts.storedStem) kv.rows.set('stem', opts.storedStem);

  const songRepos = memorySongRepos(
    [
      songRow('a', { title: 'Back in Black', lastOpenedAt: 3 }),
      songRow('y', {
        title: 'Rosanna',
        kind: 'youtube',
        fileId: null,
        fileName: null,
        youtubeId: 'dQw4w9WgXcQ',
        lastOpenedAt: 2,
        stem: opts.youtubeStem,
      }),
    ],
    [storedFile('f-a')],
  );
  if (opts.empty) songRepos.songs.rows.clear();
  const players = fakeFactories();
  const splitPlayer = new FakeSplitPlayer();
  const splitFactory = vi.fn(() => splitPlayer);
  players.factories.split = splitFactory;

  const events: PracticeEvent[] = [];
  const { repos } = memoryLadderRepos();
  const stemApi = opts.stemApi ?? fakeStemApi();

  const deps: AppDeps = {
    engine: new FakeEngine(),
    presets: new MemoryRepo(),
    kv,
    events: {
      add: vi.fn(async (e: PracticeEvent) => void events.push(e)),
      all: async () => [...events],
      since: async (at: number) => events.filter((e) => e.at >= at),
      replaceAll: async () => undefined,
    },
    progress: repos.progress,
    prefs: repos.prefs,
    songs: songRepos.songs,
    files: songRepos.files,
    players: players.factories,
    stemApi,
    archive: opts.archive,
    usage: opts.usage,
  };
  render(<App deps={deps} />);
  return { deps, kv, events, players, splitFactory, splitPlayer, stemApi, songRepos };
};

const tab = (name: string) => screen.getByRole('tab', { name });

const expectNoStemRequests = (api: { [K in keyof StemApi]: ReturnType<typeof vi.fn> }) => {
  expect(api.activate).not.toHaveBeenCalled();
  expect(api.me).not.toHaveBeenCalled();
  expect(api.deactivate).not.toHaveBeenCalled();
  expect(api.add).not.toHaveBeenCalled();
  expect(api.song).not.toHaveBeenCalled();
  expect(api.remove).not.toHaveBeenCalled();
  expect(api.used).not.toHaveBeenCalled();
};

const fakeArchive = () => {
  const apply = vi.fn(async () => undefined);
  const archive: ArchivePort = {
    estimate: vi.fn(async () => 1000),
    write: vi.fn(async () => ({ missing: 0 })),
    stage: vi.fn(async () => ({ exportedAt: new Date(2026, 10, 2).getTime(), missing: 0, withoutMusic: 0,
      apply, discard: vi.fn(async () => undefined) })),
  };
  return { archive, apply };
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('App with STEM', () => {
  it('without a stored code, opening the app, list and a YouTube song sends no request and uses players.video', async () => {
    const { stemApi, players, splitFactory } = setup({
      youtubeStem: { id: 'stem-1', drums: false, ready: true },
    });

    await screen.findByRole('heading', { level: 1, name: 'This week' });
    fireEvent.click(tab('Song'));
    fireEvent.click(await screen.findByRole('button', { name: /^Rosanna/ }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Rosanna' })).toBeTruthy();
    expect(players.factories.video).toHaveBeenCalledWith(expect.any(HTMLElement), 'dQw4w9WgXcQ');
    expect(splitFactory).not.toHaveBeenCalled();
    expectNoStemRequests(stemApi);
  });

  it('with a stored code, a YouTube song with a stem opens the split player', async () => {
    const readySong = stemSong({ id: 'stem-1', video: 'dQw4w9WgXcQ', status: 'ready' });
    const stemApi = fakeStemApi(readySong);
    const { players, splitFactory } = setup({
      lastTab: 'songs',
      storedStem: { name: 'Max' },
      stemApi,
      youtubeStem: { id: 'stem-1', drums: false, ready: true },
    });

    fireEvent.click(await screen.findByRole('button', { name: /^Rosanna/ }));

    await waitFor(() =>
      expect(splitFactory).toHaveBeenCalledWith(expect.any(HTMLElement), readySong, false, stemApi),
    );
    expect(players.factories.video).not.toHaveBeenCalled();
    expect(screen.getByRole('checkbox', { name: 'Drums' })).toBeTruthy();
  });

  it('shows Activation code in settings between Backup and StorageLine', async () => {
    const { archive } = fakeArchive();
    const usage = vi.fn(async () => ({ usedBytes: 2048, quotaBytes: 1024 * 1024 }));
    setup({ storedStem: { name: 'Max' }, archive, usage });

    fireEvent.click(await screen.findByRole('button', { name: 'Weekly target' }));
    const dialog = await screen.findByRole('dialog', { name: 'Settings' });

    const backupHeading = await within(dialog).findByRole('heading', { name: 'Backup' });
    const codeHeading = within(dialog).getByRole('heading', { name: 'Activation code' });
    const storageLine = await within(dialog).findByText('Using 2 KB of 1 MB on this device.');

    expect(backupHeading.compareDocumentPosition(codeHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(codeHeading.compareDocumentPosition(storageLine) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(dialog).getByText('Active for Max.')).toBeTruthy();
  });

  it('a song added with a code shows its state in the list and opens as a normal video meanwhile', async () => {
    const splittingSong = stemSong({
      id: 'stem-new',
      video: 'abc123XYZ90',
      status: 'splitting',
      progress: 35,
      frames: 0,
    });
    const stemApi = fakeStemApi(splittingSong);
    const { players, splitFactory } = setup({
      lastTab: 'songs',
      storedStem: { name: 'Max' },
      stemApi,
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Add song' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a song' });
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'YouTube link' }), {
      target: { value: 'https://youtu.be/abc123XYZ90' },
    });

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText('Splitting 35 %')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /^Africa/ }));

    await waitFor(() =>
      expect(players.factories.video).toHaveBeenCalledWith(expect.any(HTMLElement), 'abc123XYZ90'),
    );
    expect(splitFactory).not.toHaveBeenCalled();
    expect(screen.getByText('The drums are still being taken out. This is the normal video.')).toBeTruthy();
  });

  it.each(['populated', 'empty', 'failed'])('waits for the restored library (%s)', async (start) => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { archive, apply } = fakeArchive();
    const { songRepos: { songs }, stemApi } = setup({
      archive, empty: start === 'empty', storedStem: { name: 'Max' },
      youtubeStem: { id: 'old', drums: false, ready: false },
    });
    const restored = songRow('a', { title: 'Restored practice', bpm: 140 });
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    apply.mockImplementation(async () => {
      await songs.replaceAll([restored]);
      vi.spyOn(songs, 'list').mockImplementationOnce(async () => {
        await held;
        if (start === 'failed') throw new Error('read failed');
        return [restored];
      });
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Weekly target' }));
    const file = new File(['backup'], 'backup.zip', { type: 'application/zip' });
    fireEvent.change(await screen.findByLabelText('Import backup'), { target: { files: [file] } });
    const result = await screen.findByRole('dialog', { name: 'Backup restored.' });
    fireEvent.click(within(result).getByRole('button', { name: 'Done' }));
    fireEvent.click(tab('Song'));
    expect(screen.queryByText('Back in Black')).toBeNull();
    expect(screen.queryByText('Add song')).toBeNull();
    expect(await screen.findByText('Loading songs…')).toBeTruthy();
    expect(stemApi.song).not.toHaveBeenCalled();
    await act(async () => release());
    if (start === 'failed') {
      expect(await screen.findByText('Your songs couldn’t be read. Please try again.')).toBeTruthy();
      expect(screen.queryByText('Add song')).toBeNull();
      expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy();
    } else {
      fireEvent.click(await screen.findByRole('button', { name: /^Restored practice/ }));
      await waitFor(() => expect(songs.put).toHaveBeenCalled());
    }
    expect(await songs.get('a')).toMatchObject({ title: restored.title, bpm: 140 });
  });

  it('after a backup is restored the device is still active', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const readySong = stemSong({ id: 'stem-1', video: 'dQw4w9WgXcQ', status: 'ready' });
    const stemApi = fakeStemApi(readySong);
    const { archive, apply } = fakeArchive();
    const { kv, splitFactory } = setup({
      storedStem: { name: 'Max' },
      stemApi,
      youtubeStem: { id: 'stem-1', drums: false, ready: true },
      archive,
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Weekly target' }));
    const dialog = await screen.findByRole('dialog', { name: 'Settings' });
    expect(within(dialog).getByText('Active for Max.')).toBeTruthy();

    const file = new File([new Uint8Array([9])], 'tempodojo-backup.zip', { type: 'application/zip' });
    fireEvent.change(await within(dialog).findByLabelText('Import backup'), { target: { files: [file] } });

    await waitFor(() => expect(apply).toHaveBeenCalled());
    const restored = await screen.findByRole('dialog', { name: 'Backup restored.' });
    fireEvent.click(within(restored).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull());

    fireEvent.click(await screen.findByRole('button', { name: 'Weekly target' }));
    const reopened = await screen.findByRole('dialog', { name: 'Settings' });
    expect(within(reopened).getByText('Active for Max.')).toBeTruthy();
    expect(kv.rows.get('stem')).toEqual({ name: 'Max' });
    expect(stemApi.deactivate).not.toHaveBeenCalled();

    fireEvent.click(within(reopened).getByRole('button', { name: 'Done' }));
    fireEvent.click(tab('Song'));
    fireEvent.click(await screen.findByRole('button', { name: /^Rosanna/ }));
    await waitFor(() => expect(splitFactory).toHaveBeenCalledTimes(1));
  });

  it('with every STEM call failing, metronome, ladder and a Guitar Pro song still open', async () => {
    const stemApi = fakeStemApi();
    const fail = () => Promise.reject(new StemError('away', 'Offline'));
    stemApi.activate.mockImplementation(fail);
    stemApi.me.mockImplementation(fail);
    stemApi.deactivate.mockImplementation(fail);
    stemApi.add.mockImplementation(fail);
    stemApi.song.mockImplementation(fail);
    stemApi.remove.mockImplementation(fail);
    stemApi.used.mockImplementation(fail);

    const { players } = setup({
      storedStem: { name: 'Max' },
      stemApi,
      youtubeStem: { id: 'stem-1', drums: false, ready: true },
    });

    fireEvent.click(await screen.findByRole('tab', { name: 'Click' }));
    expect(await screen.findByTestId('bpm-readout')).toBeTruthy();

    fireEvent.click(tab('Drill'));
    fireEvent.click(await screen.findByRole('button', { name: /^Single Paradiddle(?!-)/ }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Single Paradiddle' })).toBeTruthy();

    fireEvent.click(tab('Song'));
    fireEvent.click(await screen.findByRole('button', { name: /^Back in Black/ }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Back in Black' })).toBeTruthy();
    await waitFor(() => expect(players.notation.load).toHaveBeenCalled());
  });
});
