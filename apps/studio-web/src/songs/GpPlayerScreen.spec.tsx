import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { exerciseById } from '@tempodojo/core-ladder';
import type { Song } from '@tempodojo/core-songlab';
import { NotationError } from '@tempodojo/notation';
import { GpPlayerScreen } from './GpPlayerScreen';
import { fakeFactories, songRow, storedFile } from './test-utils';
import type { SongLibrary } from './types';

const fakeLibrary = (song: Song): SongLibrary => ({
  loaded: true,
  songs: [song],
  importFile: vi.fn(),
  addYoutube: vi.fn(),
  rename: vi.fn(async () => undefined),
  update: vi.fn(async () => undefined),
  remove: vi.fn(),
  touch: vi.fn(async () => undefined),
  file: vi.fn(async () => storedFile('f-a', 'bib.gp', [4, 5, 6])),
});

const setup = async (patch: Partial<Song> = {}, { silent = false } = {}) => {
  const song = songRow('a', { title: 'Back in Black', ...patch });
  const library = fakeLibrary(song);
  const f = fakeFactories();
  f.notation.silent = silent;
  const onBack = vi.fn();
  const onTransport = vi.fn();
  const onOpenExercise = vi.fn();
  const r = render(
    <GpPlayerScreen
      song={song}
      library={library}
      players={f.factories}
      exercises={[exerciseById('pas-16')!]}
      onBack={onBack}
      onOpenExercise={onOpenExercise}
      onTransport={onTransport}
    />,
  );
  await waitFor(() => expect(f.notation.load).toHaveBeenCalled());
  await screen.findByText(silent ? 'Loading sounds…' : 'Bar 1 of 40');
  return { ...f, song, library, onBack, onTransport, onOpenExercise, unmount: r.unmount };
};

const openSheet = (name: 'Speed' | 'Song options') => {
  if (screen.queryByRole('dialog', { name })) return;
  const done = screen.queryByRole('button', { name: 'Done' });
  if (done) fireEvent.click(done);
  fireEvent.click(screen.getByRole('button', { name: name === 'Speed' ? /^Speed/ : name }));
};
const percent = () => screen.getByTestId('song-percent').textContent;

describe('GpPlayerScreen', () => {
  it('loads the stored file and shows the song', async () => {
    const { notation, library } = await setup();
    expect(library.file).toHaveBeenCalledWith('f-a');
    expect([...notation.load.mock.calls[0][0]]).toEqual([4, 5, 6]);
    expect(screen.getByRole('heading', { level: 1, name: 'Back in Black' })).toBeTruthy();
    expect(library.touch).toHaveBeenCalledWith('a');
    expect(notation.setCountIn).toHaveBeenLastCalledWith(true);
    expect(notation.setMetronome).toHaveBeenLastCalledWith(false);
    expect(notation.setPercent).toHaveBeenLastCalledWith(100);
  });

  it('names the file tempo only when the song is not at full speed', async () => {
    await setup();
    expect(screen.queryByText('94 BPM in the file')).toBeNull();
    openSheet('Speed');
    fireEvent.click(screen.getByRole('button', { name: 'Slower by 1 %' }));
    expect(screen.getByText('94 BPM in the file')).toBeTruthy();
  });

  it('switching the trainer on starts the loop it needs; without a loop it leaves the speed alone', async () => {
    const { notation } = await setup();
    openSheet('Speed');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Loop trainer' }));
    expect(notation.setLoop).toHaveBeenLastCalledWith({ startBar: 1, endBar: 4 });
    expect(percent()).toBe('60 %');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Loop' }));
    expect(percent()).toBe('100 %');
    expect(screen.getByText('Turn on Loop to start the trainer.')).toBeTruthy();
  });

  it('the speed pads are off while the loop trainer sets the speed', async () => {
    await setup();
    openSheet('Speed');
    expect(screen.getByRole('button', { name: 'Faster by 1 %' }).getAttribute('aria-disabled')).toBe('false');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Loop trainer' }));
    // Start and target stand where the pads were.
    expect(screen.queryByRole('button', { name: /(Faster|Slower) by/ })).toBeNull();
  });

  it('starts at the last tempo and nudges within 50–150 %', async () => {
    const { notation } = await setup({ lastPercent: 148 });
    expect(percent()).toBe('148 %');
    openSheet('Speed');
    for (let i = 0; i < 3; i++) fireEvent.click(screen.getByRole('button', { name: 'Faster by 1 %' }));
    expect(percent()).toBe('150 %');
    expect(notation.setPercent).toHaveBeenLastCalledWith(150);
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Speed' }), { key: 'Home' });
    fireEvent.click(screen.getByRole('button', { name: 'Slower by 1 %' }));
    expect(percent()).toBe('50 %');
    fireEvent.click(screen.getByRole('button', { name: 'Faster by 1 %' }));
    expect(percent()).toBe('51 %');
  });

  it('loops the typed bars once they are typed, in order and inside the song', async () => {
    const { notation } = await setup();
    openSheet('Song options');
    const field = (name: string) => screen.getByRole('spinbutton', { name });
    const type = (name: string, ...keys: string[]) => {
      keys.forEach((value) => fireEvent.change(field(name), { target: { value } }));
      fireEvent.blur(field(name));
    };
    fireEvent.click(screen.getByRole('checkbox', { name: 'Loop' }));
    notation.setLoop.mockClear();
    type('To bar', '', '1', '16');
    expect(notation.setLoop.mock.calls).toEqual([[{ startBar: 1, endBar: 16 }]]);
    // From past To takes To along: 20 to 24 can be typed in either order.
    type('To bar', '4');
    type('From bar', '2', '20');
    expect(notation.setLoop).toHaveBeenLastCalledWith({ startBar: 20, endBar: 23 });
    type('To bar', '99');
    expect(notation.setLoop).toHaveBeenLastCalledWith({ startBar: 20, endBar: 40 });
    type('To bar', '');
    expect(field('To bar')).toHaveProperty('value', '40');
    fireEvent.change(field('From bar'), { target: { value: '30' } });
    fireEvent.keyDown(field('From bar'), { key: 'Enter' });
    expect(notation.setLoop).toHaveBeenLastCalledWith({ startBar: 30, endBar: 40 });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Loop' }));
    expect(notation.setLoop).toHaveBeenLastCalledWith(null);
  });

  it('the loop trainer speeds up on each pass and is saved with the song', async () => {
    const { notation, library } = await setup();
    openSheet('Speed');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Loop trainer' }));
    expect(library.update).toHaveBeenLastCalledWith(expect.objectContaining({ trainer: { startPercent: 60, targetPercent: 100, stepPercent: 5, everyPasses: 2 } }));
    expect(notation.setPercent).toHaveBeenLastCalledWith(60);
    expect(percent()).toBe('60 %');
    act(() => notation.emitLoopPass());
    act(() => notation.emitLoopPass());
    expect(notation.setPercent).toHaveBeenLastCalledWith(65);
    expect(percent()).toBe('65 %');
    expect(screen.getByText('Pass 3')).toBeTruthy();
  });

  it('follows the cursor bar', async () => {
    const { notation } = await setup();
    act(() => notation.emitBar(17));
    expect(screen.getByText('Bar 17 of 40')).toBeTruthy();
  });

  it('mutes and solos tracks, drums listed first', async () => {
    const { notation } = await setup();
    openSheet('Song options');
    fireEvent.click(screen.getByRole('button', { name: 'Tracks' }));
    const dialog = await screen.findByRole('dialog', { name: 'Tracks' });
    expect(within(dialog).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Drums', 'Guitar', 'Bass']);
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Mute Drums' }));
    expect(notation.setTrackMute).toHaveBeenLastCalledWith(2, true);
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Solo Guitar' }));
    expect(notation.setTrackSolo).toHaveBeenLastCalledWith(0, true);
  });

  it('count-in and click toggles', async () => {
    const { notation } = await setup();
    openSheet('Song options');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Count-in' }));
    expect(notation.setCountIn).toHaveBeenLastCalledWith(false);
    const click = screen.getByRole('checkbox', { name: 'Click' });
    expect(click).toHaveProperty('checked', false);
    fireEvent.click(click);
    expect(notation.setMetronome).toHaveBeenLastCalledWith(true);
    expect(click).toHaveProperty('checked', true);
  });

  it('play and stop drive the player and the practice log', async () => {
    const { notation, onTransport } = await setup();
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    expect(notation.play).toHaveBeenCalled();
    expect(onTransport).toHaveBeenLastCalledWith('play', { kind: 'song', songId: 'a' });
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(notation.stop).toHaveBeenCalled();
    expect(onTransport).toHaveBeenLastCalledWith('stop', { kind: 'song', songId: 'a' });
  });

  it('a section loops its bars and takes a clean pass from the deck', async () => {
    const { notation, library } = await setup({ sections: [{ id: 's', name: 'Fill', range: { kind: 'bars', startBar: 16, endBar: 16 }, bestCleanPercent: null, exerciseId: null, fromFile: false }] });
    openSheet('Song options');
    fireEvent.click(screen.getByRole('button', { name: 'Sections' }));
    const dialog = await screen.findByRole('dialog', { name: 'Sections' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Loop Fill' }));
    expect(notation.setLoop).toHaveBeenLastCalledWith({ startBar: 16, endBar: 16 });
    expect(screen.getByRole('checkbox', { name: 'Loop' })).toHaveProperty('checked', true);
    fireEvent.click(screen.getByRole('button', { name: 'Clean at 100 %' }));
    expect(library.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ sections: [expect.objectContaining({ id: 's', bestCleanPercent: 100 })] }),
    );
    expect(screen.getByRole('button', { name: 'Clean at 100 %' }).getAttribute('aria-disabled')).toBe('true');
  });

  it('leaving stops, saves the tempo and releases the player', async () => {
    const { notation, library, unmount, onBack, onTransport } = await setup();
    openSheet('Speed');
    fireEvent.click(screen.getByRole('button', { name: 'Slower by 1 %' }));
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalled();
    unmount();
    expect(onTransport).toHaveBeenLastCalledWith('stop', { kind: 'song', songId: 'a' });
    expect(library.update).toHaveBeenLastCalledWith(expect.objectContaining({ lastPercent: 99 }));
    expect(notation.destroy).toHaveBeenCalled();
  });

  it('explains a file that will not open', async () => {
    const song = songRow('a');
    const f = fakeFactories();
    f.notation.load.mockRejectedValueOnce(new NotationError('unreadable'));
    render(<GpPlayerScreen song={song} library={fakeLibrary(song)} players={f.factories} exercises={[]} onBack={vi.fn()} onOpenExercise={vi.fn()} />);
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      'This file could not be opened as a Guitar Pro or MusicXML score. Go back and add it again, or try another export of the song.',
    );
  });

  it('brings back the loop of the last visit, switched off, and saves a new one', async () => {
    const { notation, library } = await setup({ loop: { kind: 'bars', startBar: 9, endBar: 12 } });
    expect(notation.setLoop).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Loop' }));
    expect(notation.setLoop).toHaveBeenLastCalledWith({ startBar: 9, endBar: 12 });
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Loop end B' }), { key: 'ArrowRight' });
    expect(library.update).toHaveBeenLastCalledWith(expect.objectContaining({ loop: { kind: 'bars', startBar: 9, endBar: 13 } }));
  });

  it('the first loop is the phrase being played', async () => {
    const { notation } = await setup();
    act(() => notation.emitBar(18));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Loop' }));
    expect(notation.setLoop).toHaveBeenLastCalledWith({ startBar: 17, endBar: 20 });
  });

  it('shows the count before the music', async () => {
    const { notation } = await setup();
    act(() => notation.emitCount(3));
    expect(document.querySelector('.stage-count')?.textContent).toBe('3');
    act(() => notation.emitCount(null));
    expect(document.querySelector('.stage-count')).toBeNull();
  });

  it('Play waits for the drum sounds', async () => {
    const { notation } = await setup({}, { silent: true });
    expect(screen.getByText('Loading sounds…')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Play' })).toHaveProperty('disabled', true);
    act(() => notation.emitReady());
    expect(screen.queryByText('Loading sounds…')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    expect(notation.play).toHaveBeenCalled();
  });
});

describe('GpPlayerScreen loop brackets and tap', () => {
  const rail = () => {
    const el = document.querySelector('.loop-rail') as HTMLElement;
    el.getBoundingClientRect = () => ({ left: 0, width: 400, top: 0, height: 70, right: 400, bottom: 70, x: 0, y: 0, toJSON: () => ({}) });
  };

  it('dragging a bracket snaps to bars and sets the loop once, on release', async () => {
    const { notation } = await setup();
    rail();
    const b = screen.getByRole('slider', { name: 'Loop end B' });
    expect(b.getAttribute('aria-valuetext')).toBe('Bar 4');
    fireEvent.pointerDown(b, { pointerId: 1, clientX: 40 });
    fireEvent.pointerMove(b, { pointerId: 1, clientX: 90 });
    fireEvent.pointerMove(b, { pointerId: 1, clientX: 123 });
    expect(notation.setLoop).not.toHaveBeenCalled();
    fireEvent.pointerUp(b, { pointerId: 1, clientX: 123 });
    expect(notation.setLoop).toHaveBeenCalledTimes(1);
    expect(notation.setLoop).toHaveBeenLastCalledWith({ startBar: 1, endBar: 12 });
    expect(screen.getByRole('checkbox', { name: 'Loop' })).toHaveProperty('checked', true);
    openSheet('Song options');
    expect(screen.getByRole('spinbutton', { name: 'To bar' })).toHaveProperty('value', '12');
  });

  it('keeps a flick whose moves and release land before the next render', async () => {
    const { notation } = await setup();
    rail();
    const b = screen.getByRole('slider', { name: 'Loop end B' });
    const fire = (type: string, clientX: number) => {
      const e = new MouseEvent(type, { bubbles: true, clientX });
      Object.defineProperty(e, 'pointerId', { value: 1 });
      b.dispatchEvent(e);
    };
    act(() => {
      fire('pointerdown', 40);
      fire('pointermove', 200);
      fire('pointerup', 200);
    });
    expect(notation.setLoop).toHaveBeenLastCalledWith({ startBar: 1, endBar: 20 });
  });

  it('a bracket cannot cross the other one', async () => {
    const { notation } = await setup();
    rail();
    const a = screen.getByRole('slider', { name: 'Loop start A' });
    fireEvent.pointerDown(a, { pointerId: 1, clientX: 0 });
    fireEvent.pointerMove(a, { pointerId: 1, clientX: 390 });
    fireEvent.pointerUp(a, { pointerId: 1, clientX: 390 });
    expect(notation.setLoop).toHaveBeenLastCalledWith({ startBar: 4, endBar: 4 });
  });

  it('tap tempo sets the percent of the file tempo', async () => {
    await setup();
    const now = vi.spyOn(performance, 'now');
    now.mockReturnValue(1000);
    fireEvent.keyDown(window, { key: 't' });
    now.mockReturnValue(1000 + 60_000 / 47);
    fireEvent.keyDown(window, { key: 't' });
    now.mockRestore();
    expect(percent()).toBe('50 %');
  });
});

describe('GpPlayerScreen keys', () => {
  it('Space plays and stops; arrows nudge the tempo, Shift for 5 %', async () => {
    const { notation } = await setup();
    fireEvent.keyDown(window, { key: ' ' });
    expect(notation.play).toHaveBeenCalled();
    fireEvent.keyDown(window, { key: 'PageDown' });
    expect(notation.stop).toHaveBeenCalled();
    fireEvent.keyDown(window, { key: 'ArrowUp' });
    expect(percent()).toBe('101 %');
    fireEvent.keyDown(window, { key: 'ArrowUp', shiftKey: true });
    expect(percent()).toBe('106 %');
    fireEvent.keyDown(window, { key: 'ArrowDown', shiftKey: true });
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(percent()).toBe('100 %');
  });

  it('keys ignore inputs', async () => {
    const { notation } = await setup();
    openSheet('Song options');
    const from = screen.getByRole('spinbutton', { name: 'From bar' });
    from.focus();
    fireEvent.keyDown(from, { key: ' ' });
    fireEvent.keyDown(from, { key: 'ArrowUp' });
    expect(notation.play).not.toHaveBeenCalled();
    expect(percent()).toBe('100 %');
  });
});
