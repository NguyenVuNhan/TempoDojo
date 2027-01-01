import type { ReactNode } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Song } from '@tempodojo/core-songlab';
import { FakeEngine } from '../metronome/test-utils';
import { FakeSplitPlayer } from '../stem/test-utils';
import { fakeFactories, songRow } from './test-utils';
import type { SongLibrary } from './types';
import { YoutubePlayerScreen } from './YoutubePlayerScreen';

const fakeLibrary = (song: Song): SongLibrary => ({
  loaded: true,
  songs: [song],
  importFile: vi.fn(),
  addYoutube: vi.fn(),
  rename: vi.fn(async () => undefined),
  update: vi.fn(async () => undefined),
  remove: vi.fn(),
  touch: vi.fn(async () => undefined),
  file: vi.fn(async () => undefined),
});

interface SetupOptions {
  song?: Partial<Song>;
  drums?: boolean;
  note?: ReactNode;
  player?: FakeSplitPlayer;
  waitReady?: boolean;
}

const setup = async (opts: SetupOptions = {}) => {
  const song = songRow('y', {
    title: 'Rosanna',
    kind: 'youtube',
    fileId: null,
    fileName: null,
    youtubeId: 'dQw4w9WgXcQ',
    ...opts.song,
  });
  const library = fakeLibrary(song);
  const f = fakeFactories();
  const engine = new FakeEngine();
  const player = opts.player ?? new FakeSplitPlayer();
  const split = {
    open: vi.fn(() => player),
    drums: opts.drums ?? false,
    onDrums: vi.fn(),
    onNormal: vi.fn(),
    onLost: vi.fn(),
    onEnterCode: vi.fn(),
  };
  const onBack = vi.fn();
  const onOpenExercise = vi.fn();
  const onTransport = vi.fn();

  const renderProps = (override?: { split?: typeof split; note?: ReactNode }) => (
    <YoutubePlayerScreen
      song={song}
      library={library}
      players={f.factories}
      engine={engine}
      exercises={[]}
      onBack={onBack}
      onOpenExercise={onOpenExercise}
      onTransport={onTransport}
      pollMs={10}
      split={override && 'split' in override ? override.split : split}
      note={override && 'note' in override ? override.note : opts.note}
    />
  );

  const r = render(renderProps());

  if (opts.waitReady !== false) {
    await act(async () => undefined);
    await waitFor(() =>
      expect(screen.getByRole('slider', { name: 'Loop end B' }).getAttribute('aria-valuemax')).toBe('240'),
    );
  }

  return {
    ...f,
    song,
    library,
    engine,
    player,
    split,
    onTransport,
    rerenderWith: (override?: { split?: typeof split; note?: ReactNode }) => r.rerender(renderProps(override)),
    unmount: r.unmount,
  };
};

const openSheet = (name: 'Speed' | 'Song options') =>
  fireEvent.click(screen.getByRole('button', { name: name === 'Speed' ? /^Speed/ : name }));

const mark = async (edge: 'A' | 'B') => {
  await looks();
  const bracket = screen.getByRole('slider', { name: edge === 'A' ? 'Loop start A' : 'Loop end B' });
  fireEvent.pointerDown(bracket, { pointerId: 1, clientX: 40 });
  fireEvent.pointerUp(bracket, { pointerId: 1, clientX: 40 });
};

const looks = () => act(() => new Promise<void>((r) => setTimeout(r, 40)));

const playTo = async (player: FakeSplitPlayer, to: number) => {
  while (player.t < to) {
    player.t = Math.min(to, player.t + 1);
    await looks();
  }
};

describe('YoutubePlayerScreen with split', () => {
  it('shows the split loading text and does not reload on a new split object', async () => {
    let resolve = () => undefined as void;
    const player = new FakeSplitPlayer();
    player.ready = new Promise<void>((r) => {
      resolve = r;
    });
    const { split, factories, rerenderWith } = await setup({ player, waitReady: false });

    expect(split.open).toHaveBeenCalledTimes(1);
    expect(factories.video).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toBe('Getting the song without drums…');

    await act(async () => resolve());
    expect(screen.queryByText('Getting the song without drums…')).toBeNull();

    rerenderWith({ split: { ...split } });
    expect(split.open).toHaveBeenCalledTimes(1);
  });

  it('shows each split state notice and wires its buttons', async () => {
    const { player, split } = await setup({
      note: (
        <div className="stem-note" role="status">
          <p>Extra note</p>
          <div />
        </div>
      ),
    });

    // blocked
    act(() => player.emitState({ blocked: true, waiting: 'picture', long: true, soundOnly: true }));
    const blockedNotes = screen.getAllByRole('status');
    expect(blockedNotes.map((el) => el.textContent)).toEqual([
      'Extra note',
      'Your browser held back the sound. Press Play again.',
    ]);
    expect(blockedNotes[1].className).toBe('stem-note');
    expect(blockedNotes[1].querySelector('div')?.childElementCount).toBe(0);

    // waiting: picture (short)
    act(() => player.emitState({ blocked: false, waiting: 'picture', long: false, soundOnly: false }));
    expect(screen.getByText('Waiting for the video…')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Start without the video' })).toBeNull();

    // waiting: picture (long)
    act(() => player.emitState({ waiting: 'picture', long: true }));
    const withoutVideo = screen.getByRole('button', { name: 'Start without the video' });
    expect(withoutVideo.className).toBe('text-button');
    fireEvent.click(withoutVideo);
    expect(player.playWithoutPicture).toHaveBeenCalledTimes(1);

    // waiting: sound (short)
    act(() => player.emitState({ waiting: 'sound', long: false }));
    expect(screen.getByText('Loading the sound…')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Play the normal video' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Enter a code' })).toBeNull();

    // waiting: sound (long)
    act(() => player.emitState({ waiting: 'sound', long: true }));
    expect(
      screen.getByText("The sound isn't coming through. The song goes on by itself when it does."),
    ).toBeTruthy();
    const normalBtn = screen.getByRole('button', { name: 'Play the normal video' });
    const codeBtn = screen.getByRole('button', { name: 'Enter a code' });
    expect(normalBtn.className).toBe('text-button');
    expect(codeBtn.className).toBe('text-button');
    fireEvent.click(normalBtn);
    fireEvent.click(codeBtn);
    expect(split.onNormal).toHaveBeenCalledTimes(1);
    expect(split.onEnterCode).toHaveBeenCalledTimes(1);

    // soundOnly
    act(() => player.emitState({ waiting: null, long: false, soundOnly: true }));
    expect(screen.getByText("This video can't play here, so you only hear the song.")).toBeTruthy();
    const soundOnlyNote = screen.getByText("This video can't play here, so you only hear the song.").closest('.stem-note');
    expect(soundOnlyNote?.getAttribute('role')).toBe('status');
    expect(soundOnlyNote?.querySelector('div')?.childElementCount).toBe(0);
  });

  it('Drums is off at first, toggles immediately, and reports', async () => {
    const { player, split } = await setup();
    const drums = screen.getByRole('checkbox', { name: 'Drums' });
    expect(drums).toHaveProperty('checked', false);
    expect(drums.closest('label')?.className).toBe('check song-dock-drums');

    fireEvent.click(drums);
    expect(drums).toHaveProperty('checked', true);
    expect(player.setDrums).toHaveBeenLastCalledWith(true);
    expect(split.onDrums).toHaveBeenLastCalledWith(true);

    fireEvent.click(drums);
    expect(drums).toHaveProperty('checked', false);
    expect(player.setDrums).toHaveBeenLastCalledWith(false);
    expect(split.onDrums).toHaveBeenLastCalledWith(false);
  });

  it('hands A and B to the player, updates when B moves, and clears to null when switched off', async () => {
    const { player } = await setup();
    player.t = 20;
    await mark('A');
    player.t = 80;
    await mark('B');
    expect(player.setLoop).toHaveBeenLastCalledWith({ a: 20, b: 80 });

    fireEvent.keyDown(screen.getByRole('slider', { name: 'Loop end B' }), { key: 'ArrowRight' });
    expect(player.setLoop).toHaveBeenLastCalledWith({ a: 20, b: 80.5 });

    fireEvent.click(screen.getByRole('checkbox', { name: 'Loop' }));
    expect(player.setLoop).toHaveBeenLastCalledWith(null);
  });

  it('sets the loop again after a reload of the player', async () => {
    const first = new FakeSplitPlayer();
    first.ready = Promise.reject(new Error('unavailable'));
    const second = new FakeSplitPlayer();
    const { split } = await setup({
      player: first,
      song: { loop: { kind: 'time', startSec: 15, endSec: 45 } },
      waitReady: false,
    });
    await act(async () => undefined);
    expect(screen.getByRole('alert').textContent).toContain("can't play here");
    fireEvent.click(screen.getByRole('checkbox', { name: 'Loop' }));
    split.open.mockReturnValue(second);

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await act(async () => undefined);
    await waitFor(() =>
      expect(screen.getByRole('slider', { name: 'Loop end B' }).getAttribute('aria-valuemax')).toBe('240'),
    );
    expect(second.setLoop).toHaveBeenLastCalledWith({ a: 15, b: 45 });
  });

  it('raises Pass and steps trainer speed on a pass from the player, and seeks back without counting when past B', async () => {
    const { player } = await setup({
      song: {
        loop: { kind: 'time', startSec: 10, endSec: 14 },
        trainer: { startPercent: 50, targetPercent: 100, stepPercent: 25, everyPasses: 1 },
      },
    });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Loop' }));
    expect(player.setRate).toHaveBeenLastCalledWith(0.5);
    expect(screen.getByText('Pass 1')).toBeTruthy();

    act(() => player.emitLoopPass());
    expect(screen.getByText('Pass 2')).toBeTruthy();
    expect(player.setRate).toHaveBeenLastCalledWith(0.75);

    // While player owns the loop, reaching/passing B during poll seeks back to A without counting a pass, waiting SEEK_WAIT_MS.
    player.t = 10;
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    await looks();
    player.seek.mockClear();
    player.seek.mockImplementation(() => undefined);
    player.t = 14.2;
    await looks();
    await looks();
    expect(player.seek).toHaveBeenCalledTimes(1);
    expect(player.seek).toHaveBeenCalledWith(10);
    expect(screen.getByText('Pass 2')).toBeTruthy();
  });

  it('passes null to setLoop with Count-in and a BPM, and runs the count before the next pass', async () => {
    const { player, engine } = await setup({
      song: { bpm: 100, lastPercent: 50, loop: { kind: 'time', startSec: 10, endSec: 12 } },
    });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Loop' }));
    expect(player.setLoop).toHaveBeenLastCalledWith({ a: 10, b: 12 });

    openSheet('Song options');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Count-in' }));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(player.setLoop).toHaveBeenLastCalledWith(null);

    player.t = 10;
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    await looks();
    await playTo(player, 11.9);
    player.play.mockClear();
    player.t = 12.1;
    await waitFor(() => expect(engine.start).toHaveBeenCalled());
    expect(player.pause).toHaveBeenCalled();
    expect(player.seek).toHaveBeenLastCalledWith(10);
    expect(player.play).not.toHaveBeenCalled();
    act(() => engine.emit({ bar: 0, pulse: 2, sub: 0 }));
    expect(document.querySelector('.stage-count')?.textContent).toBe('3');
    act(() => engine.emit({ bar: 1, pulse: 0, sub: 0 }));
    expect(engine.stop).toHaveBeenCalled();
    expect(player.play).toHaveBeenCalled();
  });

  it('does not show "The video didn\'t start" after 10 s', async () => {
    const { player } = await setup();
    player.play.mockImplementation(() => undefined);
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    act(() => vi.advanceTimersByTime(10_000));
    vi.useRealTimers();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText(/The video didn't start/)).toBeNull();
    expect(player.pause).not.toHaveBeenCalled();
  });

  it('reports lost once', async () => {
    const { player, split } = await setup();
    act(() => player.emitState({ lost: 'signed-out' }));
    act(() => player.emitState({ lost: 'signed-out', waiting: null }));
    act(() => player.emitState({ lost: 'broken' }));
    expect(split.onLost).toHaveBeenCalledTimes(1);
    expect(split.onLost).toHaveBeenCalledWith('signed-out');
  });

  it('destroys the player when leaving during waiting', async () => {
    const { player, unmount } = await setup();
    player.play.mockImplementation(() => undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    act(() => player.emitState({ waiting: 'sound', long: false }));
    expect(screen.getByText('Loading the sound…')).toBeTruthy();
    unmount();
    expect(player.destroy).toHaveBeenCalledTimes(1);
  });

  it('without split there is no Drums switch and players.video is called', async () => {
    const song = songRow('y', {
      title: 'Rosanna',
      kind: 'youtube',
      fileId: null,
      fileName: null,
      youtubeId: 'dQw4w9WgXcQ',
    });
    const f = fakeFactories();
    render(
      <YoutubePlayerScreen
        song={song}
        library={fakeLibrary(song)}
        players={f.factories}
        engine={new FakeEngine()}
        exercises={[]}
        onBack={vi.fn()}
        onOpenExercise={vi.fn()}
        pollMs={10}
      />,
    );
    await act(async () => undefined);
    expect(f.factories.video).toHaveBeenCalledWith(expect.any(HTMLElement), 'dQw4w9WgXcQ');
    expect(screen.queryByRole('checkbox', { name: 'Drums' })).toBeNull();
  });
});
