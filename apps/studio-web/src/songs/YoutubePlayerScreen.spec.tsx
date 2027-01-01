import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Song } from '@tempodojo/core-songlab';
import { FakeEngine } from '../metronome/test-utils';
import { fakeFactories, songRow, type FakeVideoPlayer } from './test-utils';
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

const setup = async (patch: Partial<Song> = {}, allowed?: number[]) => {
  const song = songRow('y', { title: 'Rosanna', kind: 'youtube', fileId: null, fileName: null, youtubeId: 'dQw4w9WgXcQ', ...patch });
  const library = fakeLibrary(song);
  const f = fakeFactories();
  if (allowed) f.video.allowed = allowed;
  const engine = new FakeEngine();
  const onTransport = vi.fn();
  const r = render(
    <YoutubePlayerScreen
      song={song}
      library={library}
      players={f.factories}
      engine={engine}
      exercises={[]}
      onBack={vi.fn()}
      onOpenExercise={vi.fn()}
      onTransport={onTransport}
      pollMs={10}
    />,
  );
  // The speeds are known once the video is ready.
  await act(async () => undefined);
  await ready();
  return { ...f, song, library, engine, onTransport, unmount: r.unmount };
};

const openSheet = (name: 'Speed' | 'Song options') =>
  fireEvent.click(screen.getByRole('button', { name: name === 'Speed' ? /^Speed/ : name }));

/** A tap on a bracket, without a drag, puts it at the current time. */
const mark = async (edge: 'A' | 'B') => {
  await looks();
  const bracket = screen.getByRole('slider', { name: edge === 'A' ? 'Loop start A' : 'Loop end B' });
  fireEvent.pointerDown(bracket, { pointerId: 1, clientX: 40 });
  fireEvent.pointerUp(bracket, { pointerId: 1, clientX: 40 });
};
/** Lets the screen look at the video a few times. */
const looks = () => act(() => new Promise<void>((r) => setTimeout(r, 40)));
/** Plays on to `to` in steps, as a video does. */
const playTo = async (video: FakeVideoPlayer, to: number) => {
  while (video.t < to) {
    video.t = Math.min(to, video.t + 1);
    await looks();
  }
};
const ready = () => waitFor(() => expect(screen.getByRole('slider', { name: 'Loop end B' }).getAttribute('aria-valuemax')).toBe('240'));

describe('YoutubePlayerScreen', () => {
  it('seeks on rail taps and previews each edge before release', async () => {
    const { video } = await setup();
    const a = screen.getByRole('slider', { name: 'Loop start A' });
    const b = screen.getByRole('slider', { name: 'Loop end B' });
    const rail = a.parentElement!;
    vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 0, 240, 52));
    fireEvent.pointerDown(rail, { clientX: 50 });
    fireEvent.pointerUp(rail, { clientX: 50 });
    expect(video.seek).toHaveBeenLastCalledWith(40);
    for (const [edge, x, target] of [[a, 10, 20], [b, 250, 80]] as const) {
      fireEvent.pointerDown(edge, { clientX: x });
      fireEvent.pointerMove(edge, { clientX: target + 10 });
      expect(video.seek).toHaveBeenLastCalledWith(target);
      fireEvent.pointerUp(edge, { clientX: target + 10 });
    }
    expect(screen.getByText('A 0:20 · B 1:20')).toBeTruthy();
  });

  it('shifts a held loop without changing its duration or seeking', async () => {
    const { video } = await setup();
    video.t = 20;
    await mark('A');
    video.t = 80;
    await mark('B');
    const rail = screen.getByRole('slider', { name: 'Loop start A' }).parentElement!;
    vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 240, 52));
    fireEvent.pointerDown(rail, { clientX: 40 });
    await act(() => new Promise<void>((r) => setTimeout(r, 350)));
    expect(rail.dataset.moving).toBe('true');
    fireEvent.pointerMove(rail, { clientX: 230 });
    fireEvent.pointerUp(rail, { clientX: 230 });
    expect(screen.getByText('A 3:00 · B 4:00')).toBeTruthy();
    expect(video.seek).not.toHaveBeenCalled();
  });

  it('a slow swipe scrubs and leaves the loop alone, wherever it starts', async () => {
    const { video } = await setup();
    video.t = 20;
    await mark('A');
    video.t = 80;
    await mark('B');
    const rail = screen.getByRole('slider', { name: 'Loop start A' }).parentElement!;
    vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 240, 52));
    for (const [from, to] of [[40, 60], [200, 180]]) {
      fireEvent.pointerDown(rail, { clientX: from });
      fireEvent.pointerMove(rail, { clientX: (from + to) / 2 });
      await act(() => new Promise<void>((r) => setTimeout(r, 350)));
      fireEvent.pointerMove(rail, { clientX: to });
      fireEvent.pointerUp(rail, { clientX: to });
      expect(video.seek).toHaveBeenLastCalledWith(to);
      expect(screen.getByText('A 0:20 · B 1:20')).toBeTruthy();
    }
  });

  it('a bracket taken off its line moves with the finger instead of jumping to it', async () => {
    await setup();
    const b = screen.getByRole('slider', { name: 'Loop end B' });
    vi.spyOn(b.parentElement!, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 240, 52));
    fireEvent.pointerDown(b, { clientX: 260 });
    fireEvent.pointerMove(b, { clientX: 250 });
    fireEvent.pointerUp(b, { clientX: 250 });
    expect(screen.getByText('A 0:00 · B 3:50')).toBeTruthy();
  });

  it('opens the video and shows the song', async () => {
    const { factories } = await setup();
    expect(factories.video).toHaveBeenCalledWith(expect.any(HTMLElement), 'dQw4w9WgXcQ');
    expect(screen.getByRole('heading', { level: 1, name: 'Rosanna' })).toBeTruthy();
  });

  it('sets A and B from the video time, in order', async () => {
    const { video } = await setup();
    video.t = 92.4;
    await mark('A');
    video.t = 65;
    await mark('B');
    expect(screen.getByText('A 1:05 · B 1:32')).toBeTruthy();
  });

  it('reaching B jumps back to A and counts the pass', async () => {
    const { video } = await setup();
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    video.t = 65;
    await mark('A');
    video.t = 68;
    await mark('B');
    await waitFor(() => expect(video.seek).toHaveBeenLastCalledWith(65));
    await looks();
    // Setting B only starts the loop: nothing has been played through yet.
    expect(screen.getByText('Pass 1')).toBeTruthy();
    video.seek.mockClear();
    await playTo(video, 67.9);
    video.t = 68.1;
    await waitFor(() => expect(video.seek).toHaveBeenLastCalledWith(65));
    expect(screen.getByText('Pass 2')).toBeTruthy();
    await looks();
    expect(screen.getByText('Pass 2')).toBeTruthy();
  });

  it('a late jump back to A is one pass, not one per look', async () => {
    const { video } = await setup();
    video.t = 10;
    await mark('A');
    video.t = 12;
    await mark('B');
    video.t = 10;
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    await looks();
    await playTo(video, 11.9);
    video.seek.mockImplementation(() => undefined);
    video.t = 12.1;
    await looks();
    await looks();
    expect(screen.getByText('Pass 2')).toBeTruthy();
    expect(video.seek).toHaveBeenCalledTimes(1);
  });

  it('jumping past the end of the loop is not a pass, and another loop counts from 1', async () => {
    const { video } = await setup();
    video.t = 10;
    await mark('A');
    video.t = 12;
    await mark('B');
    video.t = 10;
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    await looks();
    video.t = 40;
    await waitFor(() => expect(video.t).toBe(10));
    expect(screen.getByText('Pass 1')).toBeTruthy();
    await playTo(video, 11.9);
    video.t = 12.1;
    await waitFor(() => expect(screen.getByText('Pass 2')).toBeTruthy());
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Loop end B' }), { key: 'ArrowRight' });
    expect(screen.getByText('Pass 1')).toBeTruthy();
  });

  it('a loop to the end of the video repeats, and the log sees one unbroken stretch', async () => {
    const { video, onTransport } = await setup();
    video.t = 238;
    await mark('A');
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Loop start A' }), { key: 'ArrowLeft' });
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    await looks();
    video.t = 239.2;
    await looks();
    // YouTube answers later, after it has said that it stopped.
    video.play.mockClear();
    video.play.mockImplementation(() => undefined);
    act(() => video.emitEnded());
    expect(video.seek).toHaveBeenLastCalledWith(237.5);
    expect(video.play).toHaveBeenCalled();
    act(() => video.emitPlaying(true));
    expect(screen.getByText('Pass 2')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Stop' })).toBeTruthy();
    expect(onTransport.mock.calls.map((c) => c[0])).toEqual(['play']);
  });

  it('offers 50 to 150 % on the track and remembers the choice', async () => {
    const { video, library } = await setup({}, [0.5, 1, 1.5]);
    openSheet('Speed');
    const track = screen.getByRole('slider', { name: 'Speed' });
    expect(['valuemin', 'valuemax', 'valuenow'].map((a) => track.getAttribute(`aria-${a}`))).toEqual(['50', '150', '100']);
    fireEvent.keyDown(track, { key: 'Home' });
    expect(video.setRate).toHaveBeenLastCalledWith(0.5);
    expect(library.update).toHaveBeenLastCalledWith(expect.objectContaining({ lastPercent: 50 }));
  });

  it('count-in needs the song BPM', async () => {
    const { library } = await setup();
    openSheet('Song options');
    expect(screen.getByRole('checkbox', { name: 'Count-in' })).toHaveProperty('disabled', true);
    expect(screen.getByText("Add the song's BPM to count in.")).toBeTruthy();
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Song BPM' }), { target: { value: '86' } });
    fireEvent.blur(screen.getByRole('spinbutton', { name: 'Song BPM' }));
    expect(library.update).toHaveBeenLastCalledWith(expect.objectContaining({ bpm: 86 }));
    expect(screen.getByRole('checkbox', { name: 'Count-in' })).toHaveProperty('disabled', false);
  });

  it('with a BPM, each pass counts in one bar on the click before the video plays', async () => {
    const { video, engine } = await setup({ bpm: 100, lastPercent: 50 });
    video.t = 10;
    await mark('A');
    video.t = 12;
    await mark('B');
    openSheet('Song options');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Count-in' }));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    video.t = 10;
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    await looks();
    await playTo(video, 11.9);
    video.play.mockClear();
    video.t = 12.05;
    await waitFor(() => expect(engine.start).toHaveBeenCalled());
    expect(video.pause).toHaveBeenCalled();
    expect(video.seek).toHaveBeenLastCalledWith(10);
    expect(engine.start.mock.calls[0][0]).toMatchObject({ bpm: 50, subdivision: 1, countInBars: 0, meter: { beatsPerBar: 4 } });
    expect(video.play).not.toHaveBeenCalled();
    // Counting in is playing: Stop is what the button offers.
    expect(screen.getByRole('button', { name: 'Stop' })).toBeTruthy();
    act(() => engine.emit({ bar: 1, pulse: 0, sub: 0 }));
    expect(engine.stop).toHaveBeenCalled();
    expect(video.play).toHaveBeenCalled();
  });

  it('the loop trainer steps the speed per pass, snapped to allowed rates', async () => {
    const { video } = await setup({ trainer: { startPercent: 50, targetPercent: 100, stepPercent: 25, everyPasses: 1 } });
    await waitFor(() => expect(video.setRate).toHaveBeenLastCalledWith(1));
    openSheet('Speed');
    expect(screen.getByText('Set A and B on the timeline to start the trainer.')).toBeTruthy();
    video.t = 1;
    await mark('A');
    video.t = 3;
    await mark('B');
    expect(video.setRate).toHaveBeenLastCalledWith(0.5);
    video.t = 1;
    act(() => video.emitPlaying(true));
    await looks();
    expect(video.setRate).toHaveBeenLastCalledWith(0.5);
    await playTo(video, 2.9);
    video.t = 3.1;
    await waitFor(() => expect(video.setRate).toHaveBeenLastCalledWith(0.75));
  });

  it('play and stop drive the video and the practice log; leaving stops', async () => {
    const { video, onTransport, unmount } = await setup();
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    expect(video.play).toHaveBeenCalled();
    expect(onTransport).toHaveBeenLastCalledWith('play', { kind: 'song', songId: 'y' });
    unmount();
    expect(onTransport).toHaveBeenLastCalledWith('stop', { kind: 'song', songId: 'y' });
    expect(video.destroy).toHaveBeenCalled();
  });
});

describe('YoutubePlayerScreen practice log', () => {
  const types = (f: { mock: { calls: unknown[][] } }) => f.mock.calls.map((c) => c[0]);

  it('counts a video started by tapping it, and ends when the video does', async () => {
    const { video, onTransport, unmount } = await setup();
    act(() => video.emitPlaying(true));
    expect(screen.getByRole('button', { name: 'Stop' })).toBeTruthy();
    act(() => video.emitEnded());
    expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy();
    unmount();
    expect(types(onTransport)).toEqual(['play', 'stop']);
  });

  it('logs nothing for a video that never starts, and says so', async () => {
    const { video, onTransport } = await setup();
    video.play.mockImplementation(() => undefined);
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    act(() => vi.advanceTimersByTime(10_000));
    vi.useRealTimers();
    expect(screen.getByRole('alert').textContent).toContain("The video didn't start");
    expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy();
    expect(onTransport).not.toHaveBeenCalled();
  });
});

describe('YoutubePlayerScreen loading', () => {
  const open = (video: Partial<FakeVideoPlayer>) => {
    const song = songRow('y', { title: 'Rosanna', kind: 'youtube', fileId: null, fileName: null, youtubeId: 'dQw4w9WgXcQ' });
    const f = fakeFactories();
    Object.assign(f.video, video);
    render(<YoutubePlayerScreen song={song} library={fakeLibrary(song)} players={f.factories} engine={new FakeEngine()} exercises={[]} onBack={vi.fn()} onOpenExercise={vi.fn()} pollMs={10} />);
    return f;
  };

  it('Play waits for the video', async () => {
    let resolve = () => undefined as void;
    const { video } = open({ ready: new Promise<void>((r) => (resolve = r)) });
    expect(screen.getByRole('status').textContent).toBe('Loading video…');
    expect(screen.getByRole('button', { name: 'Play' })).toHaveProperty('disabled', true);
    fireEvent.keyDown(window, { key: ' ' });
    expect(video.play).not.toHaveBeenCalled();
    await act(async () => resolve());
    expect(screen.queryByText('Loading video…')).toBeNull();
    expect(screen.getByRole('button', { name: 'Play' })).toHaveProperty('disabled', false);
  });

  it('a video that fails to load can be tried again', async () => {
    const f = open({ ready: Promise.reject(new Error('unavailable')) });
    expect((await screen.findByRole('alert')).textContent).toContain("can't play here");
    f.video.ready = Promise.resolve();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await act(async () => undefined);
    expect(f.factories.video).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: 'Play' })).toHaveProperty('disabled', false);
  });
});

describe('YoutubePlayerScreen errors', () => {
  it('says so when the video cannot play, and Play does nothing', async () => {
    const { video, onTransport } = await setup();
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    act(() => video.emitError());
    expect(screen.getByRole('alert').textContent).toContain("This video can't play here");
    expect(onTransport).toHaveBeenLastCalledWith('stop', { kind: 'song', songId: 'y' });
    expect(screen.getByRole('button', { name: 'Play' })).toHaveProperty('disabled', true);
  });
});

describe('YoutubePlayerScreen loop brackets and tap', () => {
  it('tapping A then B at the playhead completes the loop, and says what to do next until then', async () => {
    const { video } = await setup();
    expect(screen.getByText('Tap or drag A to loop')).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'Loop' })).toHaveProperty('disabled', true);
    video.t = 10;
    await mark('A');
    expect(screen.getByText('Now tap or drag B')).toBeTruthy();
    video.t = 10.4;
    await mark('B');
    expect(screen.getByText('A 0:10 · B –')).toBeTruthy();
    video.t = 20;
    await mark('B');
    expect(screen.getByRole('checkbox', { name: 'Loop' })).toHaveProperty('checked', true);
    expect(screen.queryByText('Now tap or drag B')).toBeNull();
  });

  it('arrow keys on a bracket move the loop and turn it on', async () => {
    const { video } = await setup();
    const b = screen.getByRole('slider', { name: 'Loop end B' });
    await waitFor(() => expect(b.getAttribute('aria-valuemax')).toBe('240'));
    fireEvent.keyDown(b, { key: 'ArrowLeft' });
    expect(screen.getByText('A 0:00 · B 3:59')).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'Loop' })).toHaveProperty('checked', true);
    expect(video.play).not.toHaveBeenCalled();
  });

  it('tapping sets the BPM of the song at full speed', async () => {
    const { library } = await setup({ lastPercent: 50 });
    const now = vi.spyOn(performance, 'now');
    now.mockReturnValue(1000);
    fireEvent.keyDown(window, { key: 't' });
    now.mockReturnValue(2000);
    fireEvent.keyDown(window, { key: 't' });
    now.mockRestore();
    expect(library.update).toHaveBeenLastCalledWith(expect.objectContaining({ bpm: 120 }));
  });
});

describe('YoutubePlayerScreen keys', () => {
  it('Space plays; arrows step by 5 % and stop at the end of the track', async () => {
    const { video } = await setup({ lastPercent: 145 }, [0.5, 1, 1.5]);
    fireEvent.keyDown(window, { key: ' ' });
    expect(video.play).toHaveBeenCalled();
    fireEvent.keyDown(window, { key: 'ArrowUp' });
    expect(video.setRate).toHaveBeenLastCalledWith(1.5);
    fireEvent.keyDown(window, { key: 'ArrowUp' });
    expect(video.setRate).toHaveBeenLastCalledWith(1.5);
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(video.setRate).toHaveBeenLastCalledWith(1.4);
    expect(screen.getByTestId('song-percent').textContent).toBe('140 %');
  });
});

describe('YoutubePlayerScreen: loop and trainer', () => {
  const loop = { kind: 'time', startSec: 20, endSec: 80 } as const;
  const trainer = { startPercent: 60, targetPercent: 100, stepPercent: 5, everyPasses: 1 };
  const loopBox = () => screen.getByRole('checkbox', { name: 'Loop' });

  it('brings back the loop of the last visit; switched on from outside, it goes to A', async () => {
    const { video, library } = await setup({ loop });
    expect(screen.getByText('A 0:20 · B 1:20')).toBeTruthy();
    expect(loopBox()).toHaveProperty('checked', false);
    video.t = 100;
    fireEvent.click(loopBox());
    expect(video.seek).toHaveBeenLastCalledWith(20);
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Loop end B' }), { key: 'ArrowRight' });
    expect(library.update).toHaveBeenLastCalledWith(expect.objectContaining({ loop: { ...loop, endSec: 80.5 } }));
  });

  it('switched on from inside, the loop leaves the video where it is', async () => {
    const { video } = await setup({ loop });
    video.t = 30;
    fireEvent.click(loopBox());
    expect(video.seek).not.toHaveBeenCalled();
  });

  it('Clear loop forgets it', async () => {
    const { library } = await setup({ loop });
    openSheet('Song options');
    fireEvent.click(screen.getByRole('button', { name: 'Clear loop' }));
    expect(library.update).toHaveBeenLastCalledWith(expect.objectContaining({ loop: null }));
    expect(loopBox()).toHaveProperty('disabled', true);
    expect(screen.queryByRole('button', { name: 'Clear loop' })).toBeNull();
  });

  it('the trainer only names speeds the video has: steps of 5', async () => {
    await setup({ loop, trainer });
    openSheet('Speed');
    expect(screen.queryByRole('spinbutton', { name: 'Step %' })).toBeNull();
    const step = screen.getByRole('combobox', { name: /Step %/ });
    expect([...step.querySelectorAll('option')].map((o) => o.value)).toEqual(['5', '10', '15', '20', '25']);
    fireEvent.click(loopBox());
    expect(screen.getByText('Up from 60 % to 100 %, 5 % every pass. Pass 1 now.')).toBeTruthy();
    expect(screen.getByTestId('song-percent').textContent).toBe('60 %');
  });

  it('the speed keys are off while the trainer sets the speed', async () => {
    const { library } = await setup({ loop, trainer });
    fireEvent.click(loopBox());
    vi.mocked(library.update).mockClear();
    fireEvent.keyDown(document.body, { key: 'ArrowUp' });
    expect(library.update).not.toHaveBeenCalled();
  });

  it('shows the count before the next pass', async () => {
    const { video, engine } = await setup({ loop: { kind: 'time', startSec: 20, endSec: 23 }, bpm: 120 });
    openSheet('Song options');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Count-in' }));
    fireEvent.click(loopBox());
    act(() => video.emitPlaying(true));
    await looks();
    await playTo(video, 23);
    await looks();
    act(() => engine.emit({ bar: 0, pulse: 2, sub: 0 }));
    expect(document.querySelector('.stage-count')?.textContent).toBe('3');
    act(() => engine.emit({ bar: 1, pulse: 0, sub: 0 }));
    expect(document.querySelector('.stage-count')).toBeNull();
  });

  it('the keyboard reaches the position, and Ctrl moves the whole loop', async () => {
    const { video } = await setup({ loop });
    video.t = 40;
    await looks();
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Position' }), { key: 'ArrowRight' });
    expect(video.seek).toHaveBeenLastCalledWith(45);
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Loop start A' }), { key: 'ArrowRight', ctrlKey: true, shiftKey: true });
    expect(screen.getByText('A 0:22 · B 1:22')).toBeTruthy();
  });
});
