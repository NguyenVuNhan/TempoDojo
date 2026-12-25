// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { PlayerEngine } from '../audio/engine';
import { PARTS, type Beat, type Part, type Range, type SongDetail, type SongState } from '../types';
import type { View } from './view';

type WaveformMockProps = {
  label: string;
  peaks: ArrayLike<number>;
  view: View;
  dim?: boolean;
};

type OverlayMockProps = {
  view: View;
  loop: (Range & { on: boolean }) | null;
  position: () => number;
  onFrame?: (t: number) => void;
};

const mocks = vi.hoisted(() => ({
  useSong: vi.fn(),
  usePlayer: vi.fn(),
  waveforms: new Map<string, WaveformMockProps>(),
  overlay: null as OverlayMockProps | null,
  overlayMounts: 0,
  beatRow: null as { beats: Beat[]; view: View; on: boolean } | null,
  ruler: null as { view: View; onScrub?: unknown } | null,
  overview: null as { peaks: number[]; onView: (view: View) => void } | null,
  gestures: null as Record<string, unknown> | null,
}));

vi.mock('../useSong', () => ({ useSong: mocks.useSong }));
vi.mock('../usePlayer', () => ({ usePlayer: mocks.usePlayer }));
vi.mock('./Waveform', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./Waveform')>();
  return {
    formatTime: actual.formatTime,
    Waveform: (props: WaveformMockProps) => {
      mocks.waveforms.set(props.label, props);
      return <div data-testid={`wave-${props.label}`} data-dim={String(Boolean(props.dim))} />;
    },
    LoopOverlay: (props: OverlayMockProps) => {
      mocks.overlay = props;
      mocks.overlayMounts += 1;
      return <div data-testid="loop-overlay" />;
    },
    BeatRow: (props: { beats: Beat[]; view: View; on: boolean }) => {
      mocks.beatRow = props;
      return <div data-testid="beat-row" data-on={String(props.on)} />;
    },
    Overview: (props: { peaks: number[]; onView: (view: View) => void }) => {
      mocks.overview = props;
      return <div data-testid="overview" />;
    },
    Ruler: (props: { view: View }) => {
      mocks.ruler = props;
      return <div data-testid="ruler" />;
    },
  };
});

vi.mock('./Gestures', () => ({
  Gestures: (props: Record<string, unknown>) => {
    mocks.gestures = props;
    return <div data-testid="gestures" />;
  },
}));

import { PlayerPc } from './PlayerPc';

const BEATS: Beat[] = [
  { t: 0, down: true },
  { t: 1, down: false },
  { t: 2, down: true },
  { t: 3, down: false },
  { t: 4, down: true },
  { t: 5, down: false },
];

function makeState(overrides: Partial<SongState> = {}): SongState {
  const parts = Object.fromEntries(
    PARTS.map((part) => [part, { volume: 0.8, mute: false }]),
  ) as SongState['parts'];
  return {
    speed: 100,
    click: true,
    clickVolume: 0.7,
    loop: { a: 106, b: 119, on: true },
    parts,
    beats: null,
    ...overrides,
  };
}

function makeDetail(overrides: Partial<SongDetail> = {}): SongDetail {
  const peaks = Object.fromEntries(PARTS.map((part) => [part, [10, 50, 90]])) as SongDetail['peaks'];
  return {
    song: {
      id: 'song-1',
      title: 'Welcome to the Black Parade',
      artist: 'My Chemical Romance',
      duration: 314,
      frames: 314 * 44100,
      status: 'ready',
      progress: 100,
      error: null,
      addedAt: '2026-12-23T00:00:00Z',
    },
    beats: BEATS,
    peaks,
    state: makeState(),
    near: true,
    ...overrides,
  };
}

function makeSongHook(overrides: Record<string, unknown> = {}) {
  const state = (overrides.state as SongState | null | undefined) ?? makeState();
  const detail = overrides.detail === undefined ? makeDetail({ state: state ?? makeState() }) : overrides.detail;
  return {
    detail,
    state,
    engine:
      overrides.engine === undefined
        ? ({
            playing: false,
            position: vi.fn(() => 106),
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
          } as unknown as PlayerEngine)
        : overrides.engine,
    solo: null as Part | null,
    error: null as string | null,
    beats: BEATS,
    update: vi.fn(),
    toggleSolo: vi.fn(),
    edit: vi.fn(),
    undo: vi.fn(),
    reset: vi.fn(),
    canUndo: false,
    ...overrides,
  };
}

function makePlayerHook(overrides: Record<string, unknown> = {}) {
  return {
    playing: false,
    buffering: false,
    loop: { a: 106, b: 119, on: true } as SongState['loop'],
    tapping: false,
    position: vi.fn(() => 106),
    togglePlay: vi.fn(),
    seek: vi.fn(),
    back: vi.fn(),
    select: vi.fn(),
    toggleLoop: vi.fn(),
    tap: vi.fn(),
    dragging: false,
    message: null,
    snap: true,
    toggleSnap: vi.fn(),
    dragEdge: vi.fn(),
    extendTo: vi.fn(),
    stepEdge: vi.fn(),
    typeTime: vi.fn(),
    here: vi.fn(),
    scrub: vi.fn(),
    home: vi.fn(),
    undo: vi.fn(),
    cancelSelect: vi.fn(),
    ...overrides,
  };
}

describe('PlayerPc', () => {
  test('keeps the screen awake while playing', async () => {
    const release = vi.fn(async () => {});
    const request = vi.fn(async () => ({ release }));
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request } });
    mocks.useSong.mockReturnValue(makeSongHook());
    mocks.usePlayer.mockReturnValue(makePlayerHook({ playing: true }));
    const { rerender } = render(<PlayerPc id="song-1" onBack={vi.fn()} person="Olive" attempt={0} />);
    await act(async () => {});
    expect(request).toHaveBeenCalledWith('screen');
    mocks.usePlayer.mockReturnValue(makePlayerHook({ playing: false }));
    rerender(<PlayerPc id="song-1" onBack={vi.fn()} person="Olive" attempt={0} />);
    await act(async () => {});
    expect(release).toHaveBeenCalled();
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: undefined });
  });

  test('shows the tempo being heard beside Click and evens out the selected range', async () => {
    const edit = vi.fn((fn: (b: Beat[], r: Range) => { beats: Beat[] }) => fn(BEATS, { a: 0, b: 4 }));
    mocks.useSong.mockReturnValue(
      makeSongHook({ state: makeState({ speed: 50, loop: { a: 0, b: 4, on: true } }), edit }),
    );
    mocks.usePlayer.mockReturnValue(makePlayerHook({ position: vi.fn(() => 2) }));
    const { container } = render(<PlayerPc id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);

    expect(container.querySelector('.pc-click-row .tempo')?.textContent).toBe('30 BPM');

    await userEvent.click(screen.getByRole('button', { name: 'More beats' }));
    await userEvent.click(screen.getByRole('button', { name: 'Even out' }));
    expect(edit.mock.results.at(-1)?.value.beats.map((b: Beat) => b.t)).toEqual([0, 0.8, 1.6, 2.4, 3.2, 4, 5].map((t) => expect.closeTo(t, 5)));
  });

  test('passes person and attempt to useSong', () => {
    mocks.useSong.mockReturnValue(makeSongHook());
    mocks.usePlayer.mockReturnValue(makePlayerHook());
    render(<PlayerPc id="song-1" onBack={vi.fn()} person="Bob" attempt={3} />);
    expect(mocks.useSong).toHaveBeenCalledWith('song-1', 'Bob', undefined, 3);
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.waveforms.clear();
    mocks.overlay = null;
    mocks.overlayMounts = 0;
    mocks.beatRow = null;
    mocks.ruler = null;
  });

  afterEach(() => {
    cleanup();
  });

  test('shows Opening the song until detail and engine exist, and shows errors in an alert', () => {
    mocks.useSong.mockReturnValue(makeSongHook({ detail: null, state: null, engine: null }));
    mocks.usePlayer.mockReturnValue(makePlayerHook());
    const { rerender } = render(<PlayerPc id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);
    expect(screen.getByText('Opening the song')).toBeTruthy();

    mocks.useSong.mockReturnValue(makeSongHook({ engine: null, error: 'Failed to load audio.' }));
    rerender(<PlayerPc id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);
    expect(screen.getByText('Opening the song')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe('Failed to load audio.');
  });

  test('renders six part rows in order plus Click, required labels, words, and one LoopOverlay', () => {
    const song = makeSongHook();
    const player = makePlayerHook();
    mocks.useSong.mockReturnValue(song);
    mocks.usePlayer.mockReturnValue(player);

    const { container } = render(<PlayerPc id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);

    expect(screen.getByText('Welcome to the Black Parade')).toBeTruthy();
    expect(screen.getByText('My Chemical Romance')).toBeTruthy();

    const partNames = [...container.querySelectorAll('.pc-part-row .pc-part-name')].map((el) => el.textContent);
    expect(partNames).toEqual(['Vocals', 'Drums', 'Bass', 'Guitar', 'Piano', 'Other']);
    expect(container.querySelector('.pc-click-row .pc-part-name')?.textContent).toBe('Click');
    expect(screen.getAllByTestId('loop-overlay')).toHaveLength(1);

    for (const label of [
      'Back to library',
      'Zoom in (=)',
      'Zoom out (-)',
      'Whole song',
      'Mute vocals',
      'Solo vocals',
      'Loop',
      'Metronome click',
      'Back 5 seconds',
      'Play or pause',
      'Undo (Ctrl+Z)',
    ]) {
      expect(screen.getByRole('button', { name: label })).toBeTruthy();
    }

    for (const word of ['Half', 'Double', 'Earlier', 'Later', 'Tap along', 'Reset']) {
      expect(screen.getByRole('button', { name: word }).textContent).toBe(word);
    }
    expect(screen.getAllByRole('button', { name: /undo/i })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Whole song' }).textContent).toBe('Song');

    expect((screen.getByLabelText('Start') as HTMLInputElement).value).toBe('1:46.00');
    expect((screen.getByLabelText('End') as HTMLInputElement).value).toBe('1:59.00');
    expect((screen.getByLabelText('Length') as HTMLInputElement).value).toBe('0:13.00');
    expect(container.querySelector('.pc-time')?.textContent).toBe('1:46 / 5:14');
    expect(screen.getByText('100%')).toBeTruthy();
  });

  test('handles back, buffering Loading text, mute/solo classes, aria-pressed, dim, and volumes', async () => {
    const user = userEvent.setup();
    const onBack = vi.fn();
    const state = makeState();
    state.parts.drums = { volume: 0.6, mute: true };
    const song = makeSongHook({ state, solo: null });
    const player = makePlayerHook({ buffering: true });
    mocks.useSong.mockReturnValue(song);
    mocks.usePlayer.mockReturnValue(player);

    const { rerender } = render(<PlayerPc id="song-1" onBack={onBack} person="Alice" attempt={0} />);

    expect(screen.getByText('Loading')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Back to library' }));
    expect(onBack).toHaveBeenCalledTimes(1);

    const muteVocals = screen.getByRole('button', { name: 'Mute vocals' });
    expect(muteVocals.classList.contains('mute')).toBe(true);
    expect(muteVocals.classList.contains('on')).toBe(false);
    expect(muteVocals.getAttribute('aria-pressed')).toBe('false');

    const muteDrums = screen.getByRole('button', { name: 'Mute drums' });
    expect(muteDrums.classList.contains('mute')).toBe(true);
    expect(muteDrums.classList.contains('on')).toBe(true);
    expect(muteDrums.getAttribute('aria-pressed')).toBe('true');

    expect(mocks.waveforms.get('Vocals waveform')?.dim).toBe(false);
    expect(mocks.waveforms.get('Drums waveform')?.dim).toBe(true);

    await user.click(muteDrums);
    expect(song.update).toHaveBeenCalledWith({
      parts: { ...state.parts, drums: { volume: 0.6, mute: false } },
    });

    await user.click(screen.getByRole('button', { name: 'Solo vocals' }));
    expect(song.toggleSolo).toHaveBeenCalledWith('vocals');

    fireEvent.change(screen.getByRole('slider', { name: 'Bass volume' }), { target: { value: '35' } });
    expect(song.update).toHaveBeenLastCalledWith({
      parts: { ...state.parts, bass: { volume: 0.35, mute: false } },
    });

    fireEvent.change(screen.getByRole('slider', { name: 'Click volume' }), { target: { value: '45' } });
    expect(song.update).toHaveBeenLastCalledWith({ clickVolume: 0.45 });

    // With drums soloed, only drums is undimmed even though drums.mute is true.
    mocks.useSong.mockReturnValue(makeSongHook({ state, solo: 'drums' }));
    mocks.usePlayer.mockReturnValue(makePlayerHook({ buffering: false }));
    rerender(<PlayerPc id="song-1" onBack={onBack} person="Alice" attempt={0} />);

    expect(screen.queryByText('Loading')).toBeNull();
    expect(screen.getByRole('button', { name: 'Solo drums' }).classList.contains('on')).toBe(true);
    expect(screen.getByRole('button', { name: 'Solo drums' }).getAttribute('aria-pressed')).toBe('true');
    expect(mocks.waveforms.get('Drums waveform')?.dim).toBe(false);
    expect(mocks.waveforms.get('Vocals waveform')?.dim).toBe(true);
  });

  test('delegates gestures, the ruler, transport buttons, and speed slider', async () => {
    const user = userEvent.setup();
    const song = makeSongHook();
    const player = makePlayerHook();
    mocks.useSong.mockReturnValue(song);
    mocks.usePlayer.mockReturnValue(player);

    render(<PlayerPc id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);

    expect(mocks.gestures).toMatchObject({
      loop: player.loop,
      onSelect: player.select,
      onSeek: player.seek,
      onEdge: player.dragEdge,
      onExtend: player.extendTo,
      onCancel: player.cancelSelect,
    });
    expect(mocks.ruler!.onScrub).toBe(player.scrub);

    await user.click(screen.getByRole('button', { name: 'Back 5 seconds' }));
    expect(player.back).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Loop' }));
    expect(player.toggleLoop).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Loop' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Loop' }).classList.contains('on')).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Metronome click' }));
    expect(song.update).toHaveBeenCalledWith({ click: false });

    await user.click(screen.getByRole('button', { name: 'Play or pause' }));
    expect(player.togglePlay).toHaveBeenCalledTimes(1);

    const speed = screen.getByRole('slider', { name: 'Speed' }) as HTMLInputElement;
    expect(speed.min).toBe('50');
    expect(speed.max).toBe('100');
    expect(speed.step).toBe('5');
    fireEvent.change(speed, { target: { value: '70' } });
    expect(song.update).toHaveBeenLastCalledWith({ speed: 70 });
  });

  test('disables fix buttons with no loop range and runs beat fixes, undo, and reset', async () => {
    const user = userEvent.setup();
    const edit = vi.fn((fn: (b: Beat[], r: Range) => { beats: Beat[]; range?: Range }) => fn(BEATS, { a: 0, b: 4 }));
    const reset = vi.fn();

    mocks.useSong.mockReturnValue(
      makeSongHook({ state: makeState({ loop: null, beats: null }), canUndo: false, edit, reset }),
    );
    mocks.usePlayer.mockReturnValue(makePlayerHook({ loop: null }));

    const { rerender } = render(<PlayerPc id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);

    for (const label of ['Half', 'Double', 'Earlier', 'Later', 'Tap along', 'Undo (Ctrl+Z)', 'Reset']) {
      expect((screen.getByRole('button', { name: label }) as HTMLButtonElement).disabled).toBe(true);
    }
    expect((screen.getByRole('button', { name: 'Loop' }) as HTMLButtonElement).disabled).toBe(true);

    mocks.useSong.mockReturnValue(
      makeSongHook({
        state: makeState({ loop: { a: 0, b: 4, on: true }, beats: BEATS }),
        canUndo: true,
        edit,
        reset,
      }),
    );
    const undo = vi.fn();
    mocks.usePlayer.mockReturnValue(makePlayerHook({ loop: { a: 0, b: 4, on: true }, undo }));
    rerender(<PlayerPc id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);

    await user.click(screen.getByRole('button', { name: 'Half' }));
    expect(edit.mock.results.at(-1)?.value.beats.map((b: Beat) => b.t)).toEqual([0, 2, 4, 5]);

    await user.click(screen.getByRole('button', { name: 'Double' }));
    expect(edit.mock.results.at(-1)?.value.beats.map((b: Beat) => b.t)).toEqual([0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 5]);

    await user.click(screen.getByRole('button', { name: 'Earlier' }));
    const earlierResult = edit.mock.results.at(-1)?.value;
    expect(earlierResult.range).toEqual({ a: 0, b: 3.98 });
    expect(earlierResult.beats[1].t).toBeCloseTo(0.98, 5);

    await user.click(screen.getByRole('button', { name: 'Later' }));
    const laterResult = edit.mock.results.at(-1)?.value;
    expect(laterResult.range).toEqual({ a: 0.02, b: 4 });
    expect(laterResult.beats[1].t).toBeCloseTo(1.02, 5);

    await user.click(screen.getByRole('button', { name: 'Undo (Ctrl+Z)' }));
    expect(undo).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Reset' }));
    expect(reset).toHaveBeenCalledTimes(1);
  });

  test('handles Tap along label and T key only while tapping', async () => {
    const user = userEvent.setup();
    const player = makePlayerHook({ tapping: false });
    mocks.useSong.mockReturnValue(makeSongHook());
    mocks.usePlayer.mockReturnValue(player);

    const { rerender } = render(<PlayerPc id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);

    fireEvent.keyDown(window, { key: 't' });
    expect(player.tap).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Tap along' }));
    expect(player.tap).toHaveBeenCalledTimes(1);

    const tappingPlayer = makePlayerHook({ tapping: true, tap: player.tap });
    mocks.usePlayer.mockReturnValue(tappingPlayer);
    rerender(<PlayerPc id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);

    const tapBtn = screen.getByRole('button', { name: 'Tap each beat (or press T)' });
    expect(tapBtn.classList.contains('on')).toBe(true);
    expect(tapBtn.getAttribute('aria-pressed')).toBe('true');

    fireEvent.keyDown(window, { key: 't' });
    fireEvent.keyDown(window, { key: 'T', shiftKey: true });
    expect(player.tap).toHaveBeenCalledTimes(3);

    fireEvent.keyDown(window, { key: 't', ctrlKey: true });
    expect(player.tap).toHaveBeenCalledTimes(3);
  });

  test('Space toggles play except in text fields or with modifiers', async () => {
    const user = userEvent.setup();
    const player = makePlayerHook();
    mocks.useSong.mockReturnValue(makeSongHook());
    mocks.usePlayer.mockReturnValue(player);

    render(
      <div>
        <input type="text" aria-label="Search" />
        <PlayerPc id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />
      </div>,
    );

    fireEvent.keyDown(window, { key: ' ', code: 'Space' });
    expect(player.togglePlay).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: ' ', code: 'Space', ctrlKey: true });
    expect(player.togglePlay).toHaveBeenCalledTimes(1);

    const input = screen.getByLabelText('Search');
    fireEvent.keyDown(input, { key: ' ', code: 'Space' });
    expect(player.togglePlay).toHaveBeenCalledTimes(1);

    const playBtn = screen.getByRole('button', { name: 'Play or pause' });
    playBtn.focus();
    await user.keyboard(' ');
    expect(player.togglePlay).toHaveBeenCalledTimes(2);

    // The button you last clicked must not steal the space bar.
    await user.click(screen.getByRole('button', { name: 'Loop' }));
    expect(player.toggleLoop).toHaveBeenCalledTimes(1);
    await user.keyboard(' ');
    expect(player.toggleLoop).toHaveBeenCalledTimes(1);
    expect(player.togglePlay).toHaveBeenCalledTimes(3);
  });

  test('zooms on loop if present else playhead, and follows playhead only while playing', async () => {
    const user = userEvent.setup();
    mocks.useSong.mockReturnValue(makeSongHook());
    const stoppedPlayer = makePlayerHook({ playing: false, loop: { a: 100, b: 140, on: true }, position: vi.fn(() => 20) });
    mocks.usePlayer.mockReturnValue(stoppedPlayer);

    const { container, rerender } = render(<PlayerPc id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);

    await user.click(screen.getByRole('button', { name: 'Zoom in (=)' }));
    const zoomedOnLoop = mocks.ruler!.view;
    expect((zoomedOnLoop.a + zoomedOnLoop.b) / 2).toBeCloseTo(120, 3);
    expect(zoomedOnLoop.b - zoomedOnLoop.a).toBeCloseTo(157, 3);

    // While stopped, onFrame updates the time text but does not move the view.
    act(() => mocks.overlay!.onFrame?.(250.4));
    expect(container.querySelector('.pc-time')?.textContent).toBe('4:10 / 5:14');
    expect(mocks.ruler!.view).toEqual(zoomedOnLoop);

    // While playing, onFrame follows the playhead when it leaves the view.
    const playingPlayer = makePlayerHook({ playing: true, loop: { a: 100, b: 140, on: true }, position: vi.fn(() => 250.4) });
    mocks.usePlayer.mockReturnValue(playingPlayer);
    rerender(<PlayerPc id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);

    act(() => mocks.overlay!.onFrame?.(120));
    act(() => mocks.overlay!.onFrame?.(250.8));
    expect(container.querySelector('.pc-time')?.textContent).toBe('4:10 / 5:14');
    expect(mocks.ruler!.view.a).toBeLessThanOrEqual(250.8);
    expect(mocks.ruler!.view.b).toBeGreaterThanOrEqual(250.8);

    // Whole song resets view; without a loop, zooming centres on the playhead.
    await user.click(screen.getByRole('button', { name: 'Whole song' }));
    expect(mocks.ruler!.view).toEqual({ a: 0, b: 314 });

    const noLoopPlayer = makePlayerHook({ playing: false, loop: null, position: vi.fn(() => 220) });
    mocks.usePlayer.mockReturnValue(noLoopPlayer);
    rerender(<PlayerPc id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);

    await user.click(screen.getByRole('button', { name: 'Zoom in (=)' }));
    expect((mocks.ruler!.view.a + mocks.ruler!.view.b) / 2).toBeCloseTo(220, 3);

    await user.click(screen.getByRole('button', { name: 'Zoom out (-)' }));
    expect(mocks.ruler!.view).toEqual({ a: 0, b: 314 });
  });

  test('the view keeps still while something is dragged', () => {
    mocks.useSong.mockReturnValue(makeSongHook());
    mocks.usePlayer.mockReturnValue(makePlayerHook({ playing: true, dragging: true }));
    render(<PlayerPc id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);
    act(() => mocks.overview!.onView({ a: 100, b: 130 }));
    act(() => mocks.overlay!.onFrame?.(129));
    act(() => mocks.overlay!.onFrame?.(131));
    expect(mocks.ruler!.view).toEqual({ a: 100, b: 130 });
  });

  test('the strip shows the loudest of the parts heard', () => {
    const state = makeState();
    state.parts.vocals = { volume: 1, mute: false };
    const detail = makeDetail({ state });
    detail.peaks.drums = [99, 99, 99];
    state.parts.drums = { volume: 1, mute: true };
    mocks.useSong.mockReturnValue(makeSongHook({ detail, state }));
    mocks.usePlayer.mockReturnValue(makePlayerHook());
    render(<PlayerPc id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);
    expect(mocks.overview!.peaks).toEqual([10, 50, 90]);
  });

  test('keys set the ends, turn the loop on or off, zoom, go home and undo', () => {
    const player = makePlayerHook({ loop: { a: 100, b: 140, on: true }, position: vi.fn(() => 157) });
    mocks.useSong.mockReturnValue(makeSongHook({ canUndo: true }));
    mocks.usePlayer.mockReturnValue(player);
    render(<PlayerPc id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);
    fireEvent.keyDown(window, { key: 'i' });
    fireEvent.keyDown(window, { key: 'o' });
    expect(player.here.mock.calls).toEqual([['a'], ['b']]);
    fireEvent.keyDown(window, { key: 'l' });
    expect(player.toggleLoop).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: 'Home' });
    expect(player.home).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    expect(player.undo).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: '=' });
    expect(mocks.ruler!.view).toEqual({ a: 78.5, b: 235.5 });
    expect(screen.getByRole('button', { name: 'Loop' }).title).toBe('Loop (L)');
    expect(screen.getByRole('button', { name: 'Play or pause' }).title).toBe('Play or pause (Space)');
  });

  test('zoom keys do nothing while the song is still opening', () => {
    mocks.usePlayer.mockReturnValue(makePlayerHook());
    mocks.useSong.mockReturnValue(makeSongHook({ detail: null, engine: null }));
    const { rerender } = render(<PlayerPc id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);
    fireEvent.keyDown(window, { key: '=' });
    mocks.useSong.mockReturnValue(makeSongHook());
    rerender(<PlayerPc id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);
    expect(mocks.ruler!.view).toEqual({ a: 0, b: 314 });
  });

  test('after a drag, the view follows the playhead again', () => {
    mocks.useSong.mockReturnValue(makeSongHook());
    mocks.usePlayer.mockReturnValue(makePlayerHook({ playing: true }));
    const { rerender } = render(<PlayerPc id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);
    act(() => mocks.overview!.onView({ a: 100, b: 130 }));
    act(() => mocks.overlay!.onFrame?.(129));
    mocks.usePlayer.mockReturnValue(makePlayerHook({ playing: true, dragging: true }));
    rerender(<PlayerPc id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);
    act(() => mocks.overlay!.onFrame?.(133));
    mocks.usePlayer.mockReturnValue(makePlayerHook({ playing: true }));
    rerender(<PlayerPc id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);
    act(() => mocks.overlay!.onFrame?.(134));
    expect(mocks.ruler!.view.a).toBeGreaterThan(100);
  });

  test('does not rewrite the time text node when onFrame stays in the same second', () => {
    mocks.useSong.mockReturnValue(makeSongHook());
    mocks.usePlayer.mockReturnValue(makePlayerHook({ playing: false, position: vi.fn(() => 106) }));

    const { container } = render(<PlayerPc id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);
    const timeEl = container.querySelector('.pc-time')!;
    const setSpy = vi.spyOn(timeEl, 'textContent', 'set');

    act(() => mocks.overlay!.onFrame?.(106.2));
    act(() => mocks.overlay!.onFrame?.(106.9));
    expect(setSpy).not.toHaveBeenCalled();

    act(() => mocks.overlay!.onFrame?.(107.1));
    expect(setSpy).toHaveBeenCalledTimes(1);
    expect(timeEl.textContent).toBe('1:47 / 5:14');
  });

  test('renders error alert alongside player controls when loaded', () => {
    mocks.useSong.mockReturnValue(makeSongHook({ error: "Your last change isn't saved yet." }));
    mocks.usePlayer.mockReturnValue(makePlayerHook());

    render(<PlayerPc id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);
    expect(within(screen.getByRole('alert')).getByText("Your last change isn't saved yet.")).toBeTruthy();
  });

  test('marks a beat when the button goes down, once per press, and mentions the T key', () => {
    const player = makePlayerHook({ tapping: true, loop: { a: 100, b: 140, on: true } });
    mocks.useSong.mockReturnValue(makeSongHook());
    mocks.usePlayer.mockReturnValue(player);
    render(<PlayerPc id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);

    const tap = screen.getByRole('button', { name: 'Tap each beat (or press T)' });
    fireEvent.pointerDown(tap);
    expect(player.tap).toHaveBeenCalledTimes(1);
    fireEvent.click(tap, { detail: 1 });
    expect(player.tap).toHaveBeenCalledTimes(1);
  });

  test('does not render video preview or expand button for audio-only songs', () => {
    mocks.useSong.mockReturnValue(makeSongHook());
    mocks.usePlayer.mockReturnValue(makePlayerHook());
    const { container, rerender } = render(<PlayerPc id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);

    expect(container.querySelector('.pc-transport video')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Expand video' })).toBeNull();

    const detailFalse = makeDetail();
    detailFalse.song.hasVideo = false;
    mocks.useSong.mockReturnValue(makeSongHook({ detail: detailFalse }));
    rerender(<PlayerPc id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);

    expect(container.querySelector('.pc-transport video')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Expand video' })).toBeNull();
  });

  test('renders compact muted preview in transport, expands to VideoOverlay, and closes on Escape', async () => {
    const user = userEvent.setup();
    const detail = makeDetail();
    detail.song.hasVideo = true;
    mocks.useSong.mockReturnValue(makeSongHook({ detail }));
    mocks.usePlayer.mockReturnValue(makePlayerHook());

    const { container } = render(<PlayerPc id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);

    const previewVideo = container.querySelector('.pc-transport video') as HTMLVideoElement;
    expect(previewVideo).toBeTruthy();
    expect(previewVideo.getAttribute('src')).toBe('/api/songs/song-1/video');
    expect(previewVideo.muted).toBe(true);
    expect(previewVideo.hasAttribute('playsinline')).toBe(true);

    const expandBtn = screen.getByRole('button', { name: 'Expand video' });
    await user.click(expandBtn);

    // Mini preview unmounts while expanded, and VideoOverlay opens.
    expect(container.querySelector('.pc-transport video')).toBeNull();
    const dialog = screen.getByRole('dialog', { name: 'Video player' });
    const overlayVideo = dialog.querySelector('video') as HTMLVideoElement;
    expect(overlayVideo).toBeTruthy();
    expect(overlayVideo.getAttribute('src')).toBe('/api/songs/song-1/video');

    // Escape closes the overlay and restores the mini preview.
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Video player' })).toBeNull();
    expect(container.querySelector('.pc-transport video')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Expand video' })).toBeTruthy();
  });
});
