// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { PlayerEngine } from '../audio/engine';
import { PARTS, type Part, type Range, type SongDetail, type SongState } from '../types';
import type { View } from './view';

type WaveformProps = {
  label: string;
  peaks: ArrayLike<number>;
  view: View;
  dim?: boolean;
};

type OverlayProps = {
  view: View;
  loop: (Range & { on: boolean }) | null;
  position: () => number;
  onFrame?: (t: number) => void;
};

type OverviewProps = {
  peaks: ArrayLike<number>;
  view: View;
  duration: number;
  loop: Range | null;
  onView: (view: View) => void;
};

const mocks = vi.hoisted(() => ({
  useSong: vi.fn(),
  usePlayer: vi.fn(),
  waveformProps: null as WaveformProps | null,
  overlayProps: null as OverlayProps | null,
  overviewProps: null as OverviewProps | null,
  rulerProps: null as { onScrub?: unknown } | null,
  gestures: null as Record<string, unknown> | null,
}));

vi.mock('../session', () => ({
  useSession: () => ({ me: { name: 'Olive', owner: true }, loading: false, needsSetup: false, error: null, expired: false }),
}));
vi.mock('../useSong', () => ({ useSong: mocks.useSong }));
vi.mock('../usePlayer', () => ({ usePlayer: mocks.usePlayer }));

vi.mock('./Waveform', () => ({
  Waveform: (props: WaveformProps) => {
    mocks.waveformProps = props;
    return <div data-testid="waveform" data-dim={String(Boolean(props.dim))} />;
  },
  LoopOverlay: (props: OverlayProps) => {
    mocks.overlayProps = props;
    return <div data-testid="loop-overlay" />;
  },
  Overview: (props: OverviewProps) => {
    mocks.overviewProps = props;
    return <div data-testid="overview" />;
  },
  Ruler: (props: { onScrub?: unknown }) => {
    mocks.rulerProps = props;
    return <div data-testid="ruler" />;
  },
  formatTime: (seconds: number) => {
    const whole = Math.max(0, Math.floor(seconds));
    return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
  },
}));

vi.mock('./Gestures', () => ({
  Gestures: (props: Record<string, unknown>) => {
    mocks.gestures = props;
    return <div data-testid="gestures" />;
  },
}));

vi.mock('./Library', () => ({
  Library: ({ onOpen }: { onOpen: (id: string) => void }) => (
    <div data-testid="library">
      <button type="button" onClick={() => onOpen('song-1')}>
        Open song-1
      </button>
    </div>
  ),
}));

vi.mock('./PlayerPc', () => ({
  PlayerPc: ({ id, onBack }: { id: string; onBack: () => void }) => (
    <div data-testid="player-pc" data-id={id}>
      <button type="button" onClick={onBack}>
        PC back
      </button>
    </div>
  ),
}));

import { App } from '../App';
import { fit } from './view';
import { PlayerPhone } from './PlayerPhone';

const DURATION = 314.7;

function makePartsState(
  overrides: Partial<Record<Part, { volume: number; mute: boolean }>> = {},
): SongState['parts'] {
  const parts = {} as SongState['parts'];
  for (const part of PARTS) {
    parts[part] = overrides[part] ?? { volume: 1, mute: false };
  }
  return parts;
}

function makeDetail(
  stateOverrides: Partial<SongState> = {},
  peaksOverrides: Partial<Record<Part, number[]>> = {},
): SongDetail {
  const defaultPeaks: Record<Part, number[]> = {
    vocals: [40, 20, 10],
    drums: [80, 30, 0],
    bass: [50, 60, 20],
    guitar: [30, 50, 40],
    piano: [20, 40, 60],
    other: [10, 10, 10],
    ...peaksOverrides,
  };
  return {
    song: {
      id: 'song-1',
      title: 'Black Parade',
      artist: 'My Chemical Romance',
      duration: DURATION,
      frames: Math.round(DURATION * 44100),
      status: 'ready',
      progress: 100,
      error: null,
      addedAt: '2026-12-23T00:00:00Z',
    },
    beats: [{ t: 106, down: true }],
    peaks: defaultPeaks,
    state: {
      speed: 75,
      click: true,
      clickVolume: 0.7,
      loop: { a: 106, b: 119, on: true },
      parts: makePartsState(),
      beats: null,
      ...stateOverrides,
    },
    near: true,
  };
}

function setupMocks(
  options: {
    detail?: SongDetail | null;
    state?: SongState | null;
    engine?: Partial<PlayerEngine> | null;
    solo?: Part | null;
    error?: string | null;
    playing?: boolean;
    buffering?: boolean;
    position?: number;
    loop?: SongState['loop'] | undefined;
    dragging?: boolean;
  } = {},
) {
  const detail = options.detail === undefined ? makeDetail() : options.detail;
  const state = options.state === undefined ? (detail?.state ?? null) : options.state;
  const engine =
    options.engine === undefined
      ? ({
          playing: options.playing ?? false,
          buffering: options.buffering ?? false,
          position: () => options.position ?? 106.4,
          pause: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        } as unknown as PlayerEngine)
      : (options.engine as PlayerEngine | null);
  const update = vi.fn();
  const player = {
    playing: options.playing ?? false,
    buffering: options.buffering ?? false,
    loop: options.loop === undefined ? (state?.loop ?? null) : options.loop,
    tapping: false,
    position: vi.fn(() => options.position ?? 106.4),
    togglePlay: vi.fn(),
    seek: vi.fn(),
    back: vi.fn(),
    select: vi.fn(),
    toggleLoop: vi.fn(),
    tap: vi.fn(),
    dragging: options.dragging ?? false,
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
  };

  mocks.useSong.mockReturnValue({
    detail,
    state,
    engine,
    solo: options.solo ?? null,
    error: options.error ?? null,
    beats: detail?.beats ?? [],
    update,
    toggleSolo: vi.fn(),
    edit: vi.fn(),
    undo: vi.fn(),
    reset: vi.fn(),
    canUndo: false,
  });
  mocks.usePlayer.mockReturnValue(player);

  return { detail, state, engine, update, player };
}

function installMatchMedia(initialMatches: boolean) {
  let matches = initialMatches;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();

  const mql = {
    get matches() {
      return matches;
    },
    media: '(max-width: 800px)',
    onchange: null,
    addEventListener: vi.fn((type: string, listener: EventListenerOrEventListenerObject) => {
      if (type === 'change' && typeof listener === 'function') {
        listeners.add(listener as (event: MediaQueryListEvent) => void);
      }
    }),
    removeEventListener: vi.fn((type: string, listener: EventListenerOrEventListenerObject) => {
      if (type === 'change' && typeof listener === 'function') {
        listeners.delete(listener as (event: MediaQueryListEvent) => void);
      }
    }),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  };

  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: vi.fn((query: string) => (query === '(pointer: coarse)' ? { matches: false } : mql)),
  });

  return {
    mql,
    setMatches(next: boolean) {
      matches = next;
      const event = { matches: next, media: mql.media } as MediaQueryListEvent;
      for (const listener of listeners) listener(event);
    },
  };
}

function setVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: state,
  });
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('PlayerPhone', () => {
  test('shows the tempo being heard beside the click button', () => {
    const detail = { ...makeDetail({ speed: 50 }), beats: [0, 1, 2, 3].map((t) => ({ t, down: t === 0 })) };
    setupMocks({ detail, position: 2 });
    const { container } = render(<PlayerPhone id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);
    expect(container.querySelector('.phone-toggles .tempo')?.textContent).toBe('30 BPM');
  });

  test('passes person and attempt to useSong', () => {
    setupMocks();
    render(<PlayerPhone id="song-1" onBack={vi.fn()} person="Bob" attempt={2} />);
    expect(mocks.useSong).toHaveBeenCalledWith('song-1', 'Bob', undefined, 2);
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.waveformProps = null;
    mocks.overlayProps = null;
    mocks.overviewProps = null;
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: undefined,
    });
  });

  afterEach(() => {
    cleanup();
  });

  test('shows Opening the song until detail and engine exist, and shows errors in alert role', () => {
    setupMocks({ detail: null, state: null, engine: null, error: null });
    const { rerender } = render(<PlayerPhone id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);
    expect(screen.getByText('Opening the song')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();

    const detail = makeDetail();
    setupMocks({ detail, state: detail.state, engine: null, error: null });
    rerender(<PlayerPhone id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);
    expect(screen.getByText('Opening the song')).toBeTruthy();

    setupMocks({ detail: null, state: null, engine: null, error: 'Could not open song.' });
    rerender(<PlayerPhone id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);
    expect(screen.getByRole('alert').textContent).toBe('Could not open song.');
  });

  test('shows header, bottom bar controls, buffering text, and has no solo or click-fixing controls', async () => {
    const user = userEvent.setup();
    const onBack = vi.fn();
    const { update, player } = setupMocks({ buffering: true, position: 106.4 });
    render(<PlayerPhone id="song-1" onBack={onBack} person="Alice" attempt={0} />);

    expect(screen.getByText('Black Parade')).toBeTruthy();
    expect(screen.getByText('My Chemical Romance')).toBeTruthy();
    expect(screen.getByText('Loading')).toBeTruthy();
    expect(screen.getByText('1:46 / 5:14')).toBeTruthy();

    // No solo or click-fixing controls on the phone.
    expect(screen.queryByRole('button', { name: /solo/i })).toBeNull();
    for (const word of ['Half', 'Double', 'Earlier', 'Later', 'Tap along', 'Reset']) {
      expect(screen.queryByRole('button', { name: word })).toBeNull();
    }

    await user.click(screen.getByRole('button', { name: 'Back to library' }));
    expect(onBack).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Play or pause' }));
    expect(player.togglePlay).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Back 5 seconds' }));
    expect(player.back).toHaveBeenCalledTimes(1);

    const loopBtn = screen.getByRole('button', { name: 'Loop' });
    expect(loopBtn.classList.contains('on')).toBe(true);
    expect(loopBtn.getAttribute('aria-pressed')).toBe('true');
    await user.click(loopBtn);
    expect(player.toggleLoop).toHaveBeenCalledTimes(1);

    const clickBtn = screen.getByRole('button', { name: 'Metronome click' });
    expect(clickBtn.classList.contains('on')).toBe(true);
    expect(clickBtn.getAttribute('aria-pressed')).toBe('true');
    await user.click(clickBtn);
    expect(update).toHaveBeenCalledWith({ click: false });

    expect(screen.getByText('75%')).toBeTruthy();
    const speedSlider = screen.getByRole('slider', { name: 'Speed' }) as HTMLInputElement;
    expect(speedSlider.min).toBe('50');
    expect(speedSlider.max).toBe('100');
    expect(speedSlider.step).toBe('5');
    fireEvent.change(speedSlider, { target: { value: '60' } });
    expect(update).toHaveBeenCalledWith({ speed: 60 });
  });

  test('provides volume and mute per part in order without losing volume', async () => {
    const user = userEvent.setup();
    const detail = makeDetail({
      parts: makePartsState({
        drums: { volume: 0.6, mute: true },
        vocals: { volume: 0.8, mute: false },
      }),
    });
    const { update } = setupMocks({ detail });
    const { container } = render(<PlayerPhone id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);

    const names = [...container.querySelectorAll('.phone-part-name')].map((el) => el.textContent);
    expect(names).toEqual(['Vocals', 'Drums', 'Bass', 'Guitar', 'Piano', 'Other']);

    const drumsMute = screen.getByRole('button', { name: 'Mute drums' });
    expect(drumsMute.classList.contains('mute')).toBe(true);
    expect(drumsMute.classList.contains('on')).toBe(true);
    expect(drumsMute.getAttribute('aria-pressed')).toBe('true');

    const vocalsMute = screen.getByRole('button', { name: 'Mute vocals' });
    expect(vocalsMute.classList.contains('mute')).toBe(true);
    expect(vocalsMute.classList.contains('on')).toBe(false);
    expect(vocalsMute.getAttribute('aria-pressed')).toBe('false');

    await user.click(drumsMute);
    expect(update).toHaveBeenLastCalledWith({
      parts: expect.objectContaining({
        drums: { volume: 0.6, mute: false },
      }),
    });

    const vocalsSlider = screen.getByRole('slider', { name: 'Vocals volume' }) as HTMLInputElement;
    expect(vocalsSlider.value).toBe('80');
    fireEvent.change(vocalsSlider, { target: { value: '45' } });
    expect(update).toHaveBeenLastCalledWith({
      parts: expect.objectContaining({
        vocals: { volume: 0.45, mute: false },
      }),
    });
  });

  test('combined waveform reflects only heard parts scaled by volume and dims when none are heard', () => {
    const detail = makeDetail({
      parts: makePartsState({
        vocals: { volume: 0.5, mute: false }, // [20, 10, 5]
        drums: { volume: 1, mute: true }, // muted: ignored
        bass: { volume: 1, mute: false }, // [50, 60, 20]
        guitar: { volume: 0.5, mute: false }, // [15, 25, 20]
        piano: { volume: 1, mute: false }, // [20, 40, 60]
        other: { volume: 1, mute: false }, // [10, 10, 10]
      }),
    });
    setupMocks({ detail });
    const { rerender } = render(<PlayerPhone id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);

    expect(Array.from(mocks.waveformProps?.peaks ?? [])).toEqual([50, 60, 60]);
    expect(mocks.waveformProps?.dim).toBe(false);

    // Muting all parts zeroes peaks and sets dim.
    const mutedAll = makeDetail({
      parts: makePartsState({
        vocals: { volume: 1, mute: true },
        drums: { volume: 1, mute: true },
        bass: { volume: 1, mute: true },
        guitar: { volume: 1, mute: true },
        piano: { volume: 1, mute: true },
        other: { volume: 1, mute: true },
      }),
    });
    setupMocks({ detail: mutedAll });
    rerender(<PlayerPhone id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);

    expect(Array.from(mocks.waveformProps?.peaks ?? [])).toEqual([0, 0, 0]);
    expect(mocks.waveformProps?.dim).toBe(true);

    // If a part is soloed by useSong, only that part contributes.
    setupMocks({ detail, solo: 'vocals' });
    rerender(<PlayerPhone id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);
    expect(Array.from(mocks.waveformProps?.peaks ?? [])).toEqual([20, 10, 5]);
    expect(mocks.waveformProps?.dim).toBe(false);
  });

  test('starts zoomed to loop when present, else whole song, and supports zoom buttons', async () => {
    const user = userEvent.setup();
    const { player } = setupMocks();
    const { rerender } = render(<PlayerPhone id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);

    expect(mocks.waveformProps?.view).toEqual(fit({ a: 106, b: 119 }, DURATION));

    await user.click(screen.getByRole('button', { name: 'Whole song' }));
    expect(mocks.waveformProps?.view).toEqual({ a: 0, b: DURATION });

    await user.click(screen.getByRole('button', { name: 'Zoom to loop' }));
    expect(mocks.waveformProps?.view).toEqual(fit({ a: 106, b: 119 }, DURATION));

    const beforeIn = mocks.waveformProps!.view.b - mocks.waveformProps!.view.a;
    await user.click(screen.getByRole('button', { name: 'Zoom in (=)' }));
    const afterIn = mocks.waveformProps!.view.b - mocks.waveformProps!.view.a;
    expect(afterIn).toBeLessThan(beforeIn);

    await user.click(screen.getByRole('button', { name: 'Zoom out (-)' }));
    const afterOut = mocks.waveformProps!.view.b - mocks.waveformProps!.view.a;
    expect(afterOut).toBeGreaterThan(afterIn);

    // Gestures go straight to usePlayer.
    expect(mocks.gestures).toMatchObject({
      onSeek: player.seek,
      onSelect: player.select,
      onEdge: player.dragEdge,
      onExtend: player.extendTo,
      onCancel: player.cancelSelect,
    });
    expect(mocks.rulerProps?.onScrub).toBe(player.scrub);

    // Overview can move the view.
    act(() => mocks.overviewProps?.onView({ a: 50, b: 90 }));
    expect(mocks.waveformProps?.view).toEqual({ a: 50, b: 90 });

    // A song with no loop starts at the whole song and disables Zoom to loop.
    const noLoopDetail = makeDetail({ loop: null });
    noLoopDetail.song.id = 'song-2';
    setupMocks({ detail: noLoopDetail, loop: null });
    rerender(<PlayerPhone id="song-2" onBack={vi.fn()} person="Alice" attempt={0} />);

    expect(mocks.waveformProps?.view).toEqual({ a: 0, b: DURATION });
    expect((screen.getByRole('button', { name: 'Zoom to loop' }) as HTMLButtonElement).disabled).toBe(true);
  });

  test('view follows the playhead only while playing', async () => {
    const user = userEvent.setup();
    setupMocks({ playing: false });
    const { rerender } = render(<PlayerPhone id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);

    // Zoom to a narrow window around the loop.
    const initial = mocks.waveformProps!.view;
    expect(initial.b).toBeLessThan(200);

    // Paused: jumping far outside the view must not move the view.
    act(() => mocks.overlayProps?.onFrame?.(250));
    expect(mocks.waveformProps?.view).toEqual(initial);
    expect(screen.getByText('4:10 / 5:14')).toBeTruthy();

    // Playing: moving outside the view calls follow() to bring the playhead in.
    setupMocks({ playing: true });
    rerender(<PlayerPhone id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);
    await user.click(screen.getByRole('button', { name: 'Zoom to loop' }));
    act(() => mocks.overlayProps?.onFrame?.((initial.a + initial.b) / 2));
    act(() => mocks.overlayProps?.onFrame?.(250));
    const followed = mocks.waveformProps!.view;
    expect(followed.a).toBeLessThanOrEqual(250);
    expect(followed.b).toBeGreaterThanOrEqual(250);
  });

  test('the view keeps still when a new loop is chosen, and while something is dragged', () => {
    const { detail } = setupMocks();
    const { rerender } = render(<PlayerPhone id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);
    const opened = mocks.waveformProps!.view;

    const loop = { a: 10, b: 20, on: true };
    setupMocks({ detail, state: { ...detail!.state, loop }, loop, playing: true, dragging: true });
    rerender(<PlayerPhone id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);
    expect(mocks.waveformProps?.view).toEqual(opened);

    act(() => mocks.overlayProps?.onFrame?.(opened.b - 1));
    act(() => mocks.overlayProps?.onFrame?.(opened.b + 1));
    expect(mocks.waveformProps?.view).toEqual(opened);
  });

  test('requests wake lock on play, re-requests on visible, and releases on pause', async () => {
    const releaseFirst = vi.fn().mockResolvedValue(undefined);
    const releaseSecond = vi.fn().mockResolvedValue(undefined);
    const request = vi
      .fn()
      .mockResolvedValueOnce({ release: releaseFirst })
      .mockResolvedValueOnce({ release: releaseSecond });

    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request },
    });

    setupMocks({ playing: false });
    const { rerender } = render(<PlayerPhone id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);
    expect(request).not.toHaveBeenCalled();

    // Start playing -> request wake lock.
    setupMocks({ playing: true });
    rerender(<PlayerPhone id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith('screen');

    // Page hides and becomes visible again while playing -> request again.
    act(() => {
      setVisibility('hidden');
      setVisibility('visible');
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(request).toHaveBeenCalledTimes(2);

    // Pause -> release the active sentinel.
    setupMocks({ playing: false });
    rerender(<PlayerPhone id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);
    expect(releaseSecond).toHaveBeenCalledTimes(1);
  });

  test('still plays when the phone has no wake lock support', async () => {
    const user = userEvent.setup();
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: undefined,
    });

    const { player } = setupMocks({ playing: true });
    render(<PlayerPhone id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);

    await user.click(screen.getByRole('button', { name: 'Play or pause' }));
    expect(player.togglePlay).toHaveBeenCalledTimes(1);
  });

  test('does not render video fullscreen button for audio-only songs', () => {
    setupMocks({ detail: makeDetail() });
    const { rerender } = render(<PlayerPhone id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);
    expect(screen.queryByRole('button', { name: 'Open video fullscreen' })).toBeNull();

    const detailFalse = makeDetail();
    detailFalse.song.hasVideo = false;
    setupMocks({ detail: detailFalse });
    rerender(<PlayerPhone id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);
    expect(screen.queryByRole('button', { name: 'Open video fullscreen' })).toBeNull();
  });

  test('opens VideoOverlay for video songs and toggles Mute drums inside overlay controls', async () => {
    const user = userEvent.setup();
    const detail = makeDetail({
      parts: makePartsState({
        drums: { volume: 0.9, mute: false },
      }),
    });
    detail.song.hasVideo = true;
    const { update } = setupMocks({ detail });

    render(<PlayerPhone id="song-1" onBack={vi.fn()} person="Alice" attempt={0} />);

    const openBtn = screen.getByRole('button', { name: 'Open video fullscreen' });
    await user.click(openBtn);

    const dialog = screen.getByRole('dialog', { name: 'Video player' });
    const video = dialog.querySelector('video') as HTMLVideoElement;
    expect(video).toBeTruthy();
    expect(video.getAttribute('src')).toBe('/api/songs/song-1/video');
    expect(video.muted).toBe(true);
    expect(video.hasAttribute('playsinline')).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Show controls' }));
    const overlayMuteButtons = dialog.querySelectorAll('button[aria-label="Mute drums"]');
    expect(overlayMuteButtons).toHaveLength(1);
    await user.click(overlayMuteButtons[0] as HTMLButtonElement);

    expect(update).toHaveBeenCalledWith({
      parts: expect.objectContaining({
        drums: { volume: 0.9, mute: true },
      }),
    });

    await user.click(screen.getByRole('button', { name: 'Exit fullscreen' }));
    expect(screen.queryByRole('dialog', { name: 'Video player' })).toBeNull();
  });
});

describe('App', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.location.hash = '';
    mocks.waveformProps = null;
    mocks.overlayProps = null;
    mocks.overviewProps = null;
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: undefined,
    });
  });

  afterEach(() => {
    cleanup();
    window.location.hash = '';
  });

  test('switches between library, PlayerPhone and PlayerPc by hash and viewport width', async () => {
    const user = userEvent.setup();
    const media = installMatchMedia(true);
    setupMocks();

    render(<App />);
    expect(screen.getByTestId('library')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Open song-1' }));
    expect(window.location.hash).toBe('#/song/song-1');
    expect(screen.getByText('Black Parade')).toBeTruthy();
    expect(screen.queryByTestId('player-pc')).toBeNull();

    // A phone held sideways is wider than 800 px but short, and keeps the phone player.
    expect(vi.mocked(window.matchMedia)).toHaveBeenCalledWith('(max-width: 800px), (pointer: coarse) and (max-height: 500px)');

    // Growing above 800 px switches to the PC player.
    act(() => media.setMatches(false));
    expect(screen.getByTestId('player-pc').getAttribute('data-id')).toBe('song-1');
    expect(screen.queryByText('Black Parade')).toBeNull();

    // Shrinking back below 800 px returns to the phone player.
    act(() => media.setMatches(true));
    expect(screen.getByText('Black Parade')).toBeTruthy();
  });

  test('Back button returns to the library and stops playback', async () => {
    const user = userEvent.setup();
    installMatchMedia(true);
    const { engine } = setupMocks({ playing: true });
    const backSpy = vi.spyOn(window.history, 'back').mockImplementation(() => {});

    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Open song-1' }));
    expect(screen.getByText('Black Parade')).toBeTruthy();

    // In-app Back button uses history.
    await user.click(screen.getByRole('button', { name: 'Back to library' }));
    expect(backSpy).toHaveBeenCalledTimes(1);
    backSpy.mockRestore();

    // Browser Back triggers hashchange back to the library and stops playback.
    act(() => {
      window.location.hash = '';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });

    expect(screen.getByTestId('library')).toBeTruthy();
    expect(engine!.pause).toHaveBeenCalledTimes(1);
  });
});
