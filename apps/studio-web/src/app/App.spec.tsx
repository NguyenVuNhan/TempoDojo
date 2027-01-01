import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { PracticeEvent } from '@tempodojo/core-practice';
import type { KvRepository } from '@tempodojo/storage';
import { memoryLadderRepos } from '../ladder/test-utils';
import { FakeEngine, MemoryRepo } from '../metronome/test-utils';
import { fakeFactories, memorySongRepos, songRow, storedFile } from '../songs/test-utils';
import { App, type AppDeps } from './app';

// Stands in for the download of the players: the loading tests decide when, and whether, it arrives.
const playerCode = vi.hoisted(() => ({ get: (): unknown => undefined }));
vi.mock('../songs/default-players', () => ({
  get defaultPlayers() {
    return playerCode.get();
  },
}));

class MemoryKv implements KvRepository {
  rows = new Map<string, unknown>();
  set = vi.fn(async (key: string, value: unknown) => {
    this.rows.set(key, value);
  });
  async get<T = unknown>(key: string): Promise<T | undefined> {
    return this.rows.get(key) as T | undefined;
  }
}

const setup = (lastTab?: string) => {
  const kv = new MemoryKv();
  const songRepos = memorySongRepos(
    [songRow('a', { title: 'Back in Black', lastOpenedAt: 3 }), songRow('y', { title: 'Rosanna', kind: 'youtube', fileId: null, youtubeId: 'dQw4w9WgXcQ', lastOpenedAt: 2 })],
    [storedFile('f-a')],
  );
  const players = fakeFactories();
  if (lastTab) kv.rows.set('lastTab', lastTab);
  const events: PracticeEvent[] = [];
  const { repos } = memoryLadderRepos();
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
  };
  render(<App deps={deps} />);
  return { deps, kv, events, engine: deps.engine as FakeEngine, players };
};

const tab = (name: string) => screen.getByRole('tab', { name });

describe('App shell', () => {
  it('opens on Today with four tabs in order', async () => {
    setup();
    const tabs = await screen.findAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['Today', 'Click', 'Drill', 'Song']);
    expect(tab('Today').getAttribute('aria-selected')).toBe('true');
    expect(tab('Click').getAttribute('aria-selected')).toBe('false');
    expect(screen.getByRole('tablist').getAttribute('aria-label')).toBe('Sections');
    expect(screen.getByRole('tabpanel', { name: 'Today' })).toBeTruthy();
    expect(screen.queryByTestId('bpm-readout')).toBeNull();
  });

  it('shows the metronome on Click and remembers the tab', async () => {
    const { kv } = setup();
    fireEvent.click(await screen.findByRole('tab', { name: 'Click' }));
    expect(tab('Click').getAttribute('aria-selected')).toBe('true');
    expect(tab('Today').getAttribute('aria-selected')).toBe('false');
    expect(screen.getByRole('tabpanel', { name: 'Click' })).toBeTruthy();
    expect(screen.getByTestId('bpm-readout')).toBeTruthy();
    await waitFor(() => expect(kv.set).toHaveBeenCalledWith('lastTab', 'metro'));
  });

  it('restores the last tab', async () => {
    setup('ladder');
    await waitFor(() => expect(tab('Drill').getAttribute('aria-selected')).toBe('true'));
    expect(screen.getByRole('tabpanel', { name: 'Drill' })).toBeTruthy();
  });

  it('ignores an unknown stored tab', async () => {
    setup('drums');
    await new Promise((r) => setTimeout(r, 20));
    expect(tab('Today').getAttribute('aria-selected')).toBe('true');
  });

  it('logs play and stop from the metronome', async () => {
    const { events } = setup('metro');
    const play = await screen.findByRole('button', { name: 'Play' });
    await act(async () => fireEvent.click(play));
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    await waitFor(() => expect(events.map((e) => [e.type, e.source.kind])).toEqual([
      ['play', 'metronome'],
      ['stop', 'metronome'],
    ]));
  });

  it('switching tabs while playing stops the click and logs the stop', async () => {
    const { engine, events } = setup('metro');
    const play = await screen.findByRole('button', { name: 'Play' });
    await act(async () => fireEvent.click(play));
    engine.stop.mockClear();
    fireEvent.click(tab('Today'));
    expect(engine.stop).toHaveBeenCalled();
    await waitFor(() => expect(events.map((e) => e.type)).toEqual(['play', 'stop']));
  });

  it('arrow keys move between tabs', async () => {
    setup();
    const today = await screen.findByRole('tab', { name: 'Today' });
    today.focus();
    fireEvent.keyDown(today, { key: 'ArrowRight' });
    expect(tab('Click').getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(tab('Click'));
    fireEvent.keyDown(tab('Click'), { key: 'ArrowLeft' });
    fireEvent.keyDown(tab('Today'), { key: 'ArrowLeft' });
    expect(tab('Song').getAttribute('aria-selected')).toBe('true');
  });

  it('the status line names the click sound, and only on screens that have one', async () => {
    setup('metro');
    expect(await screen.findByText('Click: Woodblock')).toBeTruthy();
    fireEvent.click(tab('Today'));
    expect(screen.queryByText(/^Click: /)).toBeNull();
  });

  it('opens an exercise from the ladder and returns to the list', async () => {
    setup('ladder');
    fireEvent.click(await screen.findByRole('button', { name: /^Single Paradiddle(?!-)/ }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Single Paradiddle' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByRole('heading', { name: 'Tier 1' })).toBeTruthy();
  });

  it('an exercise play is logged with its source, and switching tabs closes it', async () => {
    const { events } = setup('ladder');
    fireEvent.click(await screen.findByRole('button', { name: /^Single Paradiddle(?!-)/ }));
    const play = await screen.findByRole('button', { name: 'Play' });
    await act(async () => fireEvent.click(play));
    fireEvent.click(tab('Today'));
    await waitFor(() => expect(events.map((e) => [e.type, e.source.kind])).toEqual([['play', 'exercise'], ['stop', 'exercise']]));
    expect(await screen.findByRole('heading', { level: 1, name: 'This week' })).toBeTruthy();
  });

  it('Song lists the library and opens each song in its player', async () => {
    const { players } = setup('songs');
    fireEvent.click(await screen.findByRole('button', { name: /^Back in Black/ }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Back in Black' })).toBeTruthy();
    await waitFor(() => expect(players.notation.load).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Rosanna/ }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Rosanna' })).toBeTruthy();
    expect(players.factories.video).toHaveBeenCalledWith(expect.any(HTMLElement), 'dQw4w9WgXcQ');
  });

  it('song practice is logged with the song as its source', async () => {
    const { events } = setup('songs');
    fireEvent.click(await screen.findByRole('button', { name: /^Back in Black/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Play' }));
    fireEvent.click(tab('Today'));
    await waitFor(() => expect(events.map((e) => [e.type, e.source])).toEqual([
      ['play', { kind: 'song', songId: 'a' }],
      ['stop', { kind: 'song', songId: 'a' }],
    ]));
  });
});

describe('Song tab while it loads', () => {
  const deferred = <T,>() => {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };
  const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  const panel = () => screen.getByRole('tabpanel', { name: 'Song' });
  const reload = vi.fn();
  let gate = deferred<unknown>();
  let asked = deferred<void>();

  beforeEach(() => {
    vi.useFakeTimers();
    gate = deferred();
    asked = deferred();
    playerCode.get = () => {
      asked.resolve();
      return gate.promise;
    };
    reload.mockClear();
    vi.stubGlobal('location', { reload });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const done = () => fakeFactories().factories;
  // The real loader has no deps.players; the last tab puts the app straight on Song.
  const open = async (list?: () => Promise<never>) => {
    const kv = new MemoryKv();
    kv.rows.set('lastTab', 'songs');
    const songRepos = memorySongRepos([songRow('a', { title: 'Back in Black' })]);
    if (list) songRepos.songs.list = list;
    const { repos } = memoryLadderRepos();
    render(
      <App
        deps={{
          engine: new FakeEngine(),
          presets: new MemoryRepo(),
          kv,
          events: { add: async () => undefined, all: async () => [], since: async () => [], replaceAll: async () => undefined },
          progress: repos.progress,
          prefs: repos.prefs,
          songs: songRepos.songs,
          files: songRepos.files,
        }}
      />,
    );
    // Loading the module takes real time, which advancing the fake clock does not give it.
    await asked.promise;
    await advance(0);
    return songRepos;
  };

  it('stays quiet at first, then says it is loading', async () => {
    await open();
    await advance(200);
    expect(panel().textContent).toBe('');
    await advance(200);
    expect(screen.getByRole('status').textContent).toBe('Loading songs…');
    expect(screen.queryByRole('button', { name: 'Reload' })).toBeNull();
  });

  it('offers Reload when loading takes long', async () => {
    await open();
    await advance(5100);
    expect(panel().textContent).toContain('Loading songs…');
    expect(panel().textContent).toContain('Still loading.');
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('shows the songs once the players arrive, without a loading line', async () => {
    await open();
    await act(async () => gate.resolve(done()));
    await advance(6000);
    expect(screen.getByRole('button', { name: /^Back in Black/ })).toBeTruthy();
    expect(panel().textContent).not.toContain('Loading');
    expect(screen.queryByRole('button', { name: 'Reload' })).toBeNull();
  });

  it('says in the panel that loading failed, also after the message is closed', async () => {
    const heard = vi.fn(() => undefined);
    window.addEventListener('tempodojo:load-error', heard);
    await open();
    await act(async () => gate.reject(new Error('404')));
    await advance(0);
    window.removeEventListener('tempodojo:load-error', heard);
    // Closing the message in index.html only hides that message; the panel does not depend on it.
    expect(heard).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('status')).toBeNull();
    expect(panel().textContent).toContain('Part of TempoDojo couldn’t load. Please try again.');
    expect(panel().textContent).not.toContain('Loading songs');
    await advance(6000);
    expect(panel().textContent).not.toContain('Still loading.');
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('announces one player failure across tab changes during the same download', async () => {
    const heard = vi.fn();
    window.addEventListener('tempodojo:load-error', heard);
    await open();
    fireEvent.click(tab('Today'));
    fireEvent.click(tab('Song'));
    await act(async () => gate.reject(new Error('404')));
    await advance(0);
    window.removeEventListener('tempodojo:load-error', heard);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(panel().textContent).toContain('Part of TempoDojo couldn’t load.');
  });

  it('says a failed library read, never as an empty library, and writes nothing', async () => {
    const songRepos = await open(async () => {
      throw new Error('no database');
    });
    await act(async () => gate.resolve(done()));
    await advance(0);
    expect(panel().textContent).toContain('Your songs couldn’t be read. Please try again.');
    expect(screen.queryByRole('button', { name: 'Add song' })).toBeNull();
    expect(panel().textContent).not.toContain('0 songs');
    expect(songRepos.songs.put).not.toHaveBeenCalled();
    expect(songRepos.songs.rows.size).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
