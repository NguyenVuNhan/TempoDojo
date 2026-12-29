import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import { StemError } from '@tempodojo/stem-player';
import { FakeEngine } from '../metronome/test-utils';
import { foundIn } from '../stem/fill-song';
import { StemSongScreen } from '../stem/StemSongScreen';
import { FakeSplitPlayer, fakeStem, fakeStemApi, stemSong } from '../stem/test-utils';
import { useSplits } from '../stem/useSplits';
import { fakeFactories, memorySongRepos, songRow } from './test-utils';
import { useSongs } from './useSongs';

const answer = stemSong({
  artist: 'Band', title: 'Track',
  beats: Array.from({ length: 8 }, (_, i) => [i / 2, 0]),
});
const song = songRow('y', {
  title: 'YouTube video', bpm: null, kind: 'youtube', youtubeId: answer.video,
});
const found = { title: 'Band - Track', bpm: 120 };
const { factories } = fakeFactories();

async function setup() {
  const { repos } = memorySongRepos([song]);
  const put = vi.spyOn(repos.songs, 'put');
  const { result } = renderHook(() => useSongs(repos, factories.probeScore));
  await waitFor(() => expect(result.current.loaded).toBe(true));
  return { library: result.current, put, read: () => repos.songs.get(song.id) };
}

describe('filling a song', () => {
  it('writes both fields once and skips unchanged or missing values', async () => {
    const { library, put, read } = await setup();
    await act(async () => {
      await library.fill(song.id, { bpm: null });
      await library.fill(song.id, found);
      await library.fill(song.id, { title: 'Other', bpm: 99 });
    });
    expect(put).toHaveBeenCalledTimes(1);
    expect(await read()).toMatchObject(found);
  });

  it.each([true, false])('keeps both fields when title arrives first = %s', async (first) => {
    const { library, read } = await setup();
    const title = { title: found.title };
    const tempo = { bpm: found.bpm };
    await act(async () => {
      await Promise.all([
        library.fill(song.id, first ? title : tempo),
        library.fill(song.id, first ? tempo : title),
      ]);
    });
    expect(await read()).toMatchObject(found);
  });

  it('preserves a filled BPM across stale page saves and accepts a manual change', async () => {
    const { library, read } = await setup();
    await act(async () => {
      await library.fill(song.id, found);
      await library.update({ ...song, lastPercent: 80 });
    });
    expect(await read()).toMatchObject({ ...found, lastPercent: 80 });
    await act(async () => {
      await library.rename(song.id, 'YouTube video!');
      await library.update({ ...song, bpm: 89 });
      await library.fill(song.id, found);
    });
    expect(await read()).toMatchObject({ title: 'YouTube video!', bpm: 89 });
  });

  it('ignores a late answer after removal', async () => {
    const { library, put, read } = await setup();
    await act(async () => {
      await library.remove(song.id);
      await library.fill(song.id, found);
    });
    expect(put).not.toHaveBeenCalled();
    expect(await read()).toBeUndefined();
  });

  it('fills from the initial request and the ready poll', async () => {
    const { repos } = memorySongRepos([song]);
    const api = fakeStemApi(answer);
    api.add.mockResolvedValueOnce(stemSong({ status: 'waiting', title: 'Early', artist: '' }));
    const stem = fakeStem({ api });
    const { result } = renderHook(() => {
      const library = useSongs(repos, factories.probeScore);
      return { library, splits: useSplits(library, stem, true, 20) };
    });
    await waitFor(() => expect(result.current.library.loaded).toBe(true));
    await act(() => result.current.splits.ask(song));
    await waitFor(() => expect(result.current.library.songs[0]).toMatchObject({
      title: 'Early', bpm: 120, stem: { ready: true },
    }));
  });

  it('fills from a replacement split when the original is gone', async () => {
    const pending = { ...song, stem: { id: 'old', ready: false, drums: true } };
    const { repos } = memorySongRepos([pending]);
    const api = fakeStemApi(answer);
    api.song.mockRejectedValueOnce(new StemError('gone', 'Song not found'));
    const stem = fakeStem({ api });
    const { result } = renderHook(() => {
      const library = useSongs(repos, factories.probeScore);
      useSplits(library, stem, true);
      return library;
    });
    await waitFor(() => expect(result.current.songs[0]).toMatchObject({
      ...found, stem: { id: answer.id, ready: true, drums: true },
    }));
  });

  it('opens an already ready song with the detected BPM on the first player render', async () => {
    const ready = { ...song, stem: { id: answer.id, ready: true, drums: false } };
    const { repos } = memorySongRepos([ready]);
    const stem = fakeStem({ api: fakeStemApi(answer) });
    const players = { ...factories, split: () => new FakeSplitPlayer() };
    const engine = new FakeEngine();
    function Page() {
      const library = useSongs(repos, factories.probeScore);
      return library.loaded ? (
        <StemSongScreen song={ready} library={library} stem={stem} players={players}
          engine={engine} exercises={[]} onBack={vi.fn()} onOpenExercise={vi.fn()} />
      ) : null;
    }
    render(<Page />);
    expect(await screen.findByText('120')).toBeTruthy();
    expect(await repos.songs.get(song.id)).toMatchObject(found);
  });

  it('replaces the old counted BPM (214 -> 105) but keeps a manually typed BPM', async () => {
    const fastBeats: [number, 0 | 1][] = [];
    let t = 1;
    for (let i = 0; i < 240; i++) {
      fastBeats.push([Math.round(t * 50) / 50, i % 6 === 0 ? 1 : 0]);
      t += 60 / 210;
    }
    const fastFound = foundIn(stemSong({ artist: 'Band', title: 'Fast', beats: fastBeats }));
    expect(fastFound).toMatchObject({ bpm: 105, countedBpm: 214 });

    const oldWrong = songRow('old', {
      title: 'Band - Fast',
      bpm: 214,
      kind: 'youtube',
      youtubeId: answer.video,
    });
    const typed = songRow('typed', {
      title: 'Band - Fast',
      bpm: 132,
      kind: 'youtube',
      youtubeId: answer.video,
    });
    const { repos } = memorySongRepos([oldWrong, typed]);
    const { result } = renderHook(() => useSongs(repos, factories.probeScore));
    await waitFor(() => expect(result.current.loaded).toBe(true));

    await act(async () => {
      await result.current.fill(oldWrong.id, fastFound);
      await result.current.fill(typed.id, fastFound);
    });

    expect((await repos.songs.get(oldWrong.id))?.bpm).toBe(105);
    expect((await repos.songs.get(typed.id))?.bpm).toBe(132);

    // A null detected bpm never wipes an existing bpm, even if it matches countedBpm.
    await act(async () => {
      await result.current.fill(oldWrong.id, { bpm: null, countedBpm: 105 });
    });
    expect((await repos.songs.get(oldWrong.id))?.bpm).toBe(105);
  });
});
