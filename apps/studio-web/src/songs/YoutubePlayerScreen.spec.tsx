import { act, createEvent, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Song } from '@tempodojo/core-songlab';
import { FakeEngine } from '../metronome/test-utils';
import { fakeFactories, songRow } from './test-utils';
import type { SongLibrary } from './types';
import { YoutubePlayerScreen } from './YoutubePlayerScreen';

const fakeLibrary = (song: Song): SongLibrary => ({
  loaded: true,
  songs: [song],
  importFile: vi.fn(),
  addYoutube: vi.fn(),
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
const mark = (edge: 'A' | 'B') => {
  const bracket = screen.getByRole('slider', { name: edge === 'A' ? 'Loop start A' : 'Loop end B' });
  fireEvent.pointerDown(bracket, { pointerId: 1, clientX: 40 });
  fireEvent.pointerUp(bracket, { pointerId: 1, clientX: 40 });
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
    mark('A');
    video.t = 80;
    mark('B');
    const rail = screen.getByRole('slider', { name: 'Loop start A' }).parentElement!;
    vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 240, 52));
    fireEvent.pointerDown(rail, { clientX: 40 });
    const move = createEvent.pointerMove(rail, { clientX: 230 });
    Object.defineProperty(move, 'timeStamp', { value: move.timeStamp + 350 });
    fireEvent(rail, move);
    fireEvent.pointerUp(rail, { clientX: 230 });
    expect(screen.getByText('A 3:00 · B 4:00')).toBeTruthy();
    expect(video.seek).not.toHaveBeenCalled();
  });

  it('opens the video and shows the song', async () => {
    const { factories } = await setup();
    expect(factories.video).toHaveBeenCalledWith(expect.any(HTMLElement), 'dQw4w9WgXcQ');
    expect(screen.getByRole('heading', { level: 1, name: 'Rosanna' })).toBeTruthy();
  });

  it('sets A and B from the video time, in order', async () => {
    const { video } = await setup();
    video.t = 92.4;
    mark('A');
    video.t = 65;
    mark('B');
    expect(screen.getByText('A 1:05 · B 1:32')).toBeTruthy();
  });

  it('reaching B jumps back to A and counts the pass', async () => {
    const { video } = await setup();
    video.t = 65;
    mark('A');
    video.t = 92;
    mark('B');
    video.t = 92.1;
    await waitFor(() => expect(video.seek).toHaveBeenLastCalledWith(65));
    expect(screen.getByText('Pass 2')).toBeTruthy();
  });

  it('offers only the speeds the video allows and remembers the choice', async () => {
    const { video, library } = await setup({}, [0.5, 1, 1.5]);
    openSheet('Speed');
    expect(screen.getAllByRole('radio').map((r) => r.closest('label')?.textContent)).toEqual(['50%', '100%', '150%']);
    expect(screen.getByRole('radio', { name: '100%' })).toHaveProperty('checked', true);
    fireEvent.click(screen.getByRole('radio', { name: '50%' }));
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
    mark('A');
    video.t = 20;
    mark('B');
    openSheet('Song options');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Count-in' }));
    video.play.mockClear();
    video.t = 20.05;
    await waitFor(() => expect(engine.start).toHaveBeenCalled());
    expect(video.pause).toHaveBeenCalled();
    expect(video.seek).toHaveBeenLastCalledWith(10);
    expect(engine.start.mock.calls[0][0]).toMatchObject({ bpm: 50, subdivision: 1, countInBars: 0, meter: { beatsPerBar: 4 } });
    expect(video.play).not.toHaveBeenCalled();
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
    mark('A');
    video.t = 5;
    mark('B');
    expect(video.setRate).toHaveBeenLastCalledWith(0.5);
    video.t = 5.5;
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
    mark('A');
    expect(screen.getByText('Now tap or drag B')).toBeTruthy();
    video.t = 10.4;
    mark('B');
    expect(screen.getByText('A 0:10 · B –')).toBeTruthy();
    video.t = 20;
    mark('B');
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
  it('Space plays; arrows step through the allowed speeds', async () => {
    const { video } = await setup({}, [0.5, 1, 1.5]);
    fireEvent.keyDown(window, { key: ' ' });
    expect(video.play).toHaveBeenCalled();
    fireEvent.keyDown(window, { key: 'ArrowUp' });
    expect(video.setRate).toHaveBeenLastCalledWith(1.5);
    fireEvent.keyDown(window, { key: 'ArrowUp' });
    expect(video.setRate).toHaveBeenLastCalledWith(1.5);
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(video.setRate).toHaveBeenLastCalledWith(0.5);
    expect(screen.getByTestId('song-percent').textContent).toBe('50 %');
  });
});
