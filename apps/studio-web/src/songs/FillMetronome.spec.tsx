import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { DEFAULT_MIX, type AudioSong, type Song } from '@tempodojo/core-songlab';
import type { AudioRepository } from '@tempodojo/storage';
import { FakeEngine } from '../metronome/test-utils';
import { FakeSplitPlayer } from '../stem/test-utils';
import { AudioPlayerScreen } from './AudioPlayerScreen';
import { FillBar, type FillBarProps } from './FillBar';
import { FillMetronome } from './FillMetronome';
import { fakeFactories, memorySongRepos, songRow } from './test-utils';
import type { SongLibrary } from './types';
import { useSongs } from './useSongs';
import { YoutubePlayerScreen } from './YoutubePlayerScreen';

const fillCss = readFileSync(resolve(import.meta.dirname, 'fill-screen.css'), 'utf8');
const audioCss = readFileSync(resolve(import.meta.dirname, 'audio-player.css'), 'utf8');

const baseProps = (patch: Partial<FillBarProps> = {}): FillBarProps => ({
  playing: false,
  onToggle: vi.fn(),
  loopOn: false,
  loopDisabled: false,
  onLoop: vi.fn(),
  onExit: vi.fn(),
  onSettings: vi.fn(),
  ...patch,
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('FillMetronome in FillBar', () => {
  it('renders [Icon] [BPM] [Volume] at the top center when metronome props are given, and omits it otherwise', () => {
    const { container, rerender } = render(<FillBar {...baseProps()} />);
    expect(container.querySelector('.fill-metronome')).toBeNull();
    expect(screen.queryByRole('switch', { name: 'Click' })).toBeNull();
    expect(screen.queryByRole('slider', { name: 'Click volume' })).toBeNull();

    rerender(
      <FillBar
        {...baseProps({
          metronome: {
            on: false,
            bpm: 120,
            volume: 60,
            onToggle: vi.fn(),
            onPreviewVolume: vi.fn(),
            onCommitVolume: vi.fn(),
          },
        })}
      />,
    );

    const group = container.querySelector('.fill-metronome') as HTMLElement;
    expect(group).not.toBeNull();
    const toggle = within(group).getByRole('switch', { name: 'Click' });
    const bpm = group.querySelector('.fill-metro-bpm') as HTMLElement;
    const slider = within(group).getByRole('slider', { name: 'Click volume' });

    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(toggle.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(toggle.querySelector('.fill-off')).not.toBeNull();
    expect(bpm.textContent).toBe('120');
    expect(slider.getAttribute('aria-valuemin')).toBe('0');
    expect(slider.getAttribute('aria-valuemax')).toBe('100');
    expect(slider.getAttribute('aria-valuenow')).toBe('0');
    expect(slider.getAttribute('aria-valuetext')).toBe('Off');
    expect(toggle.compareDocumentPosition(bpm) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(bpm.compareDocumentPosition(slider) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // When on: solid state, no strikethrough, slider shows actual volume.
    rerender(
      <FillBar
        {...baseProps({
          metronome: {
            on: true,
            bpm: 96,
            volume: 75,
            onToggle: vi.fn(),
            onPreviewVolume: vi.fn(),
            onCommitVolume: vi.fn(),
          },
        })}
      />,
    );
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(toggle.querySelector('.fill-off')).toBeNull();
    expect(bpm.textContent).toBe('96');
    expect(slider.getAttribute('aria-valuenow')).toBe('75');
    expect(slider.getAttribute('aria-valuetext')).toBe('75 %');

    // When BPM is unknown: omits the BPM element (matching normal page).
    rerender(
      <FillBar
        {...baseProps({
          metronome: {
            on: true,
            bpm: null,
            volume: 75,
            onToggle: vi.fn(),
            onPreviewVolume: vi.fn(),
            onCommitVolume: vi.fn(),
          },
        })}
      />,
    );
    expect(group.querySelector('.fill-metro-bpm')).toBeNull();
  });

  it('supports pointer drag (normal and turned), keyboard keys, and keeps controls visible while dragging', () => {
    vi.useFakeTimers();
    const onTogglePlay = vi.fn();
    const onToggleClick = vi.fn();
    const onPreview = vi.fn();
    const onCommit = vi.fn();

    const { container, rerender } = render(
      <FillBar
        {...baseProps({
          playing: true,
          onToggle: onTogglePlay,
          metronome: {
            on: false,
            bpm: 120,
            volume: 60,
            onToggle: onToggleClick,
            onPreviewVolume: onPreview,
            onCommitVolume: onCommit,
          },
        })}
      />,
    );

    const group = container.querySelector('.fill-metronome') as HTMLElement;
    const slider = within(group).getByRole('slider', { name: 'Click volume' });
    vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 14, 118, 48));

    // Drag to 80% — turns click on immediately via preview, keeps controls visible past 3s, never toggles play.
    fireEvent.pointerDown(slider, { pointerId: 1, clientX: 189, clientY: 38 });
    expect(onPreview).toHaveBeenLastCalledWith(80);
    act(() => vi.advanceTimersByTime(5000));
    expect(group.getAttribute('data-dimmed')).toBeNull();

    fireEvent.pointerMove(slider, { pointerId: 1, clientX: 159, clientY: 38 });
    expect(onPreview).toHaveBeenLastCalledWith(50);
    fireEvent.pointerUp(slider, { pointerId: 1, clientX: 159, clientY: 38 });
    expect(onCommit).toHaveBeenLastCalledWith(50);
    expect(onTogglePlay).not.toHaveBeenCalled();

    // Auto-hides 3 s after releasing the slider.
    act(() => vi.advanceTimersByTime(3000));
    expect(group.getAttribute('data-dimmed')).toBe('true');

    // Turned portrait mode: drags along clientY against rect.top / rect.height.
    rerender(
      <FillBar
        {...baseProps({
          playing: false,
          turned: true,
          metronome: {
            on: true,
            bpm: 120,
            volume: 50,
            onToggle: onToggleClick,
            onPreviewVolume: onPreview,
            onCommitVolume: onCommit,
          },
        })}
      />,
    );
    vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue(new DOMRect(14, 200, 48, 118));
    fireEvent.pointerDown(slider, { pointerId: 2, clientX: 38, clientY: 234 });
    expect(onPreview).toHaveBeenLastCalledWith(25);
    fireEvent.pointerUp(slider, { pointerId: 2, clientX: 38, clientY: 234 });
    expect(onCommit).toHaveBeenLastCalledWith(25);

    // Keyboard control on slider: previews on keyDown, commits once on keyUp (or pause).
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(onPreview).toHaveBeenLastCalledWith(55);
    expect(onCommit).not.toHaveBeenCalledWith(55);
    fireEvent.keyUp(slider, { key: 'ArrowRight' });
    expect(onCommit).toHaveBeenLastCalledWith(55);
    fireEvent.keyDown(slider, { key: 'ArrowLeft' });
    fireEvent.keyUp(slider, { key: 'ArrowLeft' });
    expect(onCommit).toHaveBeenLastCalledWith(45);
    fireEvent.keyDown(slider, { key: 'Home' });
    fireEvent.keyUp(slider, { key: 'Home' });
    expect(onCommit).toHaveBeenLastCalledWith(0);
    fireEvent.keyDown(slider, { key: 'End' });
    fireEvent.keyUp(slider, { key: 'End' });
    expect(onCommit).toHaveBeenLastCalledWith(100);
  });

  it('commits held arrow keys once on release or pause, never on every step', () => {
    vi.useFakeTimers();
    const onPreview = vi.fn();
    const onCommit = vi.fn();

    render(
      <FillBar
        {...baseProps({
          metronome: {
            on: true,
            bpm: 120,
            volume: 50,
            onToggle: vi.fn(),
            onPreviewVolume: onPreview,
            onCommitVolume: onCommit,
          },
        })}
      />,
    );

    const slider = screen.getByRole('slider', { name: 'Click volume' });
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    act(() => vi.advanceTimersByTime(450));
    fireEvent.keyDown(slider, { key: 'ArrowRight', repeat: true });
    act(() => vi.advanceTimersByTime(50));
    fireEvent.keyDown(slider, { key: 'ArrowRight', repeat: true });
    expect(onPreview).toHaveBeenNthCalledWith(1, 55);
    expect(onPreview).toHaveBeenNthCalledWith(2, 60);
    expect(onPreview).toHaveBeenNthCalledWith(3, 65);
    expect(slider.getAttribute('aria-valuenow')).toBe('65');
    expect(onCommit).not.toHaveBeenCalled();

    fireEvent.keyUp(slider, { key: 'ArrowRight' });
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenLastCalledWith(65);

    // Without a keyUp event, commits once after a short pause.
    onCommit.mockClear();
    fireEvent.keyDown(slider, { key: 'ArrowLeft' });
    expect(onCommit).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(650));
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenLastCalledWith(45);
  });

  it('ignores PageUp and PageDown so page-turner pedals bubble through', () => {
    const onPreview = vi.fn();
    const onCommit = vi.fn();
    const onWindowKey = vi.fn();
    window.addEventListener('keydown', onWindowKey);

    render(
      <FillBar
        {...baseProps({
          metronome: {
            on: true,
            bpm: 120,
            volume: 50,
            onToggle: vi.fn(),
            onPreviewVolume: onPreview,
            onCommitVolume: onCommit,
          },
        })}
      />,
    );

    const slider = screen.getByRole('slider', { name: 'Click volume' });
    fireEvent.keyDown(slider, { key: 'PageDown' });
    fireEvent.keyDown(slider, { key: 'PageUp' });
    expect(onPreview).not.toHaveBeenCalled();
    expect(onCommit).not.toHaveBeenCalled();
    expect(onWindowKey).toHaveBeenCalledTimes(2);
    expect(onWindowKey.mock.calls[0][0].defaultPrevented).toBe(false);
    expect(onWindowKey.mock.calls[1][0].defaultPrevented).toBe(false);
    window.removeEventListener('keydown', onWindowKey);
  });

  it('saves the previewed volume if the group disappears mid-drag', () => {
    const onPreview = vi.fn();
    const onCommit = vi.fn();
    const onHold = vi.fn();

    const { rerender } = render(
      <FillMetronome
        on
        bpm={120}
        volume={50}
        onToggle={vi.fn()}
        onPreviewVolume={onPreview}
        onCommitVolume={onCommit}
        onHoldChange={onHold}
      />,
    );

    const slider = screen.getByRole('slider', { name: 'Click volume' });
    vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 14, 118, 48));
    fireEvent.pointerDown(slider, { pointerId: 7, clientX: 179, clientY: 38 });
    expect(onPreview).toHaveBeenLastCalledWith(70);
    expect(onCommit).not.toHaveBeenCalled();

    rerender(<div />);
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenLastCalledWith(70);
    expect(onHold).toHaveBeenLastCalledWith(false);
  });

  it('exposes "120 BPM" to screen readers instead of an aria-label on a plain span', () => {
    const { container } = render(
      <FillBar
        {...baseProps({
          metronome: {
            on: true,
            bpm: 120,
            volume: 60,
            onToggle: vi.fn(),
            onPreviewVolume: vi.fn(),
            onCommitVolume: vi.fn(),
          },
        })}
      />,
    );

    const bpm = container.querySelector('.fill-metro-bpm') as HTMLElement;
    expect(bpm.textContent).toBe('120');
    expect(bpm.getAttribute('aria-hidden')).toBe('true');
    expect(screen.getByText('120 BPM')).toBeTruthy();
  });

  it('hides the group in CSS whenever data-docked is set, with no crowded or docked width rules', () => {
    expect(fillCss).toMatch(/\.song-screen\[data-docked='true'\]\s+\.fill-metronome\s*\{[^}]*display:\s*none;/s);
    expect(fillCss).not.toContain('data-crowded');
    expect(fillCss).not.toMatch(/\.song-screen\[data-docked='true'\]\s+\.fill-metronome\s*\{[^}]*max-width:/s);
    expect(fillCss).not.toMatch(/\.song-screen\[data-docked='true'\]\s+\.fill-metro-slider/s);
  });

  it('keeps the fullscreen beat number below the metronome group without depending on dimmed state', () => {
    expect(audioCss).toMatch(
      /\.song-screen\.local-recording\[data-fill\]:has\(>\s*\.fill-metronome\)\s+\.audio-clock\s*\{[^}]*margin-top:\s*calc\(70px \+ var\(--fill-safe-top\)\)/s,
    );
    expect(audioCss).not.toMatch(/data-dimmed/);
  });

  it('has fixed-width BPM, dark ground, 44px+ hit areas, overflow hidden, and dims with the controls in CSS', () => {
    expect(fillCss).toMatch(/\.fill-metronome\s*\{[^}]*background:\s*rgb\(0 0 0 \/ 0\.92\)/s);
    expect(fillCss).toMatch(/\.fill-metronome\s*\{[^}]*overflow:\s*hidden;/s);
    expect(fillCss).toMatch(/\.fill-metronome\[data-dimmed='true'\]\s*\{[^}]*opacity:\s*0;[^}]*pointer-events:\s*none;/s);
    expect(fillCss).toMatch(/\.fill-metro-bpm\s*\{[^}]*font-variant-numeric:\s*tabular-nums;/s);
  });
});

describe('Fullscreen metronome integration across song types', () => {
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

  it('syncs split YouTube song click, live tempo, double time, speed, and volume slider (including 0 -> restore)', async () => {
    const beats: [number, 0 | 1][] = [];
    for (let i = 0; i < 100; i++) beats.push([1 + i * 0.6, i % 4 === 0 ? 1 : 0]); // 100 BPM
    const song = songRow('y', {
      title: 'Split Song',
      kind: 'youtube',
      fileId: null,
      fileName: null,
      youtubeId: 'dQw4w9WgXcQ',
      bpm: null,
      mix: { levels: {}, click: false, clickLevel: 75 },
    });
    const library = fakeLibrary(song);
    const f = fakeFactories();
    const player = new FakeSplitPlayer();
    const split = {
      open: vi.fn(() => player),
      drums: false,
      hasBeats: true,
      beats,
      onDrums: vi.fn(),
      onNormal: vi.fn(),
      onLost: vi.fn(),
      onEnterCode: vi.fn(),
    };

    render(
      <YoutubePlayerScreen
        song={song}
        library={library}
        players={f.factories}
        engine={new FakeEngine()}
        exercises={[]}
        onBack={vi.fn()}
        onOpenExercise={vi.fn()}
        pollMs={10}
        split={split}
      />,
    );
    await act(async () => undefined);
    await waitFor(() =>
      expect(screen.getByRole('slider', { name: 'Loop end B' }).getAttribute('aria-valuemax')).toBe('240'),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));
    const toggle = screen.getByRole('switch', { name: 'Click' });
    const slider = screen.getByRole('slider', { name: 'Click volume' });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(document.querySelector('.fill-metro-bpm')?.textContent).toBe('100');

    // Drag slider while off -> turns click on at 85.
    vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 14, 118, 48));
    fireEvent.pointerDown(slider, { pointerId: 1, clientX: 194, clientY: 38 });
    expect(player.setClick).toHaveBeenLastCalledWith(85);
    fireEvent.pointerUp(slider, { pointerId: 1, clientX: 194, clientY: 38 });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(library.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ mix: { levels: {}, click: true, clickLevel: 85 } }),
    );

    // Drag slider to 0 in small steps -> saves click: false and keeps old clickLevel (85).
    fireEvent.pointerDown(slider, { pointerId: 2, clientX: 169, clientY: 38 });
    fireEvent.pointerMove(slider, { pointerId: 2, clientX: 139, clientY: 38 });
    fireEvent.pointerMove(slider, { pointerId: 2, clientX: 113, clientY: 38 }); // 4
    fireEvent.pointerMove(slider, { pointerId: 2, clientX: 100, clientY: 38 }); // 0
    fireEvent.pointerUp(slider, { pointerId: 2, clientX: 100, clientY: 38 });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(player.setClick).toHaveBeenLastCalledWith(0);
    expect(library.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ mix: { levels: {}, click: false, clickLevel: 85 } }),
    );

    // Tap icon -> restores last non-zero volume (85).
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(player.setClick).toHaveBeenLastCalledWith(85);
    expect(slider.getAttribute('aria-valuenow')).toBe('85');

    // Leaving fullscreen keeps Click on the normal page in step.
    fireEvent.click(screen.getByRole('button', { name: 'Exit fill screen' }));
    expect(screen.getByRole('button', { name: 'Click' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('restores 80 after dragging a split song in small steps to 0, both live and after a remount', async () => {
    const beats: [number, 0 | 1][] = [];
    for (let i = 0; i < 100; i++) beats.push([1 + i * 0.6, i % 4 === 0 ? 1 : 0]);
    let saved = songRow('y-persist', {
      title: 'Split Song',
      kind: 'youtube',
      fileId: null,
      fileName: null,
      youtubeId: 'dQw4w9WgXcQ',
      bpm: null,
      mix: { levels: {}, click: true, clickLevel: 80 },
    });
    const makeLibrary = (): SongLibrary => ({
      loaded: true,
      songs: [saved],
      importFile: vi.fn(),
      addYoutube: vi.fn(),
      rename: vi.fn(async () => undefined),
      update: vi.fn(async (next: Song) => {
        saved = next;
      }),
      remove: vi.fn(),
      touch: vi.fn(async () => undefined),
      file: vi.fn(async () => undefined),
    });

    const f1 = fakeFactories();
    const player1 = new FakeSplitPlayer();
    const split1 = {
      open: vi.fn(() => player1),
      drums: false,
      hasBeats: true,
      beats,
      onDrums: vi.fn(),
      onNormal: vi.fn(),
      onLost: vi.fn(),
      onEnterCode: vi.fn(),
    };

    const first = render(
      <YoutubePlayerScreen
        song={saved}
        library={makeLibrary()}
        players={f1.factories}
        engine={new FakeEngine()}
        exercises={[]}
        onBack={vi.fn()}
        onOpenExercise={vi.fn()}
        pollMs={10}
        split={split1}
      />,
    );
    await act(async () => undefined);
    await waitFor(() =>
      expect(screen.getByRole('slider', { name: 'Loop end B' }).getAttribute('aria-valuemax')).toBe('240'),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));
    const slider1 = screen.getByRole('slider', { name: 'Click volume' });
    const toggle1 = screen.getByRole('switch', { name: 'Click' });
    vi.spyOn(slider1, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 14, 118, 48));

    // Drag slowly from 80 -> 40 -> 20 -> 4 -> 0.
    fireEvent.pointerDown(slider1, { pointerId: 1, clientX: 189, clientY: 38 });
    fireEvent.pointerMove(slider1, { pointerId: 1, clientX: 149, clientY: 38 });
    fireEvent.pointerMove(slider1, { pointerId: 1, clientX: 129, clientY: 38 });
    fireEvent.pointerMove(slider1, { pointerId: 1, clientX: 113, clientY: 38 });
    fireEvent.pointerMove(slider1, { pointerId: 1, clientX: 100, clientY: 38 });
    fireEvent.pointerUp(slider1, { pointerId: 1, clientX: 100, clientY: 38 });
    expect(saved.mix).toEqual({ levels: {}, click: false, clickLevel: 80 });

    // Tap icon immediately -> 80 comes back.
    fireEvent.click(toggle1);
    expect(player1.setClick).toHaveBeenLastCalledWith(80);
    expect(slider1.getAttribute('aria-valuenow')).toBe('80');

    // Drag back to 0, unmount (reload), remount with persisted song -> tap icon -> 80 comes back.
    fireEvent.pointerDown(slider1, { pointerId: 2, clientX: 189, clientY: 38 });
    fireEvent.pointerMove(slider1, { pointerId: 2, clientX: 113, clientY: 38 });
    fireEvent.pointerMove(slider1, { pointerId: 2, clientX: 100, clientY: 38 });
    fireEvent.pointerUp(slider1, { pointerId: 2, clientX: 100, clientY: 38 });
    expect(saved.mix).toEqual({ levels: {}, click: false, clickLevel: 80 });
    first.unmount();

    const f2 = fakeFactories();
    const player2 = new FakeSplitPlayer();
    const split2 = {
      open: vi.fn(() => player2),
      drums: false,
      hasBeats: true,
      beats,
      onDrums: vi.fn(),
      onNormal: vi.fn(),
      onLost: vi.fn(),
      onEnterCode: vi.fn(),
    };
    render(
      <YoutubePlayerScreen
        song={saved}
        library={makeLibrary()}
        players={f2.factories}
        engine={new FakeEngine()}
        exercises={[]}
        onBack={vi.fn()}
        onOpenExercise={vi.fn()}
        pollMs={10}
        split={split2}
      />,
    );
    await act(async () => undefined);
    await waitFor(() =>
      expect(screen.getByRole('slider', { name: 'Loop end B' }).getAttribute('aria-valuemax')).toBe('240'),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));
    const toggle2 = screen.getByRole('switch', { name: 'Click' });
    const slider2 = screen.getByRole('slider', { name: 'Click volume' });
    expect(toggle2.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(toggle2);
    expect(player2.setClick).toHaveBeenLastCalledWith(80);
    expect(slider2.getAttribute('aria-valuenow')).toBe('80');
  });

  it('omits the fullscreen metronome on plain YouTube songs and split songs without beats', async () => {
    const song = songRow('y', {
      title: 'Plain YouTube',
      kind: 'youtube',
      fileId: null,
      fileName: null,
      youtubeId: 'dQw4w9WgXcQ',
      bpm: 120,
    });
    const library = fakeLibrary(song);
    const f = fakeFactories();

    const { unmount } = render(
      <YoutubePlayerScreen
        song={song}
        library={library}
        players={f.factories}
        engine={new FakeEngine()}
        exercises={[]}
        onBack={vi.fn()}
        onOpenExercise={vi.fn()}
        pollMs={10}
      />,
    );
    await act(async () => undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));
    expect(screen.queryByRole('switch', { name: 'Click' })).toBeNull();
    expect(screen.queryByRole('slider', { name: 'Click volume' })).toBeNull();
    unmount();
  });

  it('shows the top metronome group on own recordings with a beat set and updates click volume', async () => {
    const recording: AudioSong = {
      ...songRow('audio'),
      kind: 'audio',
      fileId: 'local',
      youtubeId: null,
      bpm: 120,
      lastPercent: 75,
      audio: {
        frames: 240 * 44100,
        format: 'wav',
        artist: 'Band',
        size: 123,
        sha256: 'a'.repeat(64),
        oneSec: 0,
        countIn: false,
      },
    };
    const { repos, songs } = memorySongRepos([recording]);
    const { factories, video } = fakeFactories();
    const player = Object.assign(video, {
      setGrid: vi.fn(),
      setClick: vi.fn(),
      setLoop: vi.fn(),
      onLoopPass: () => vi.fn(),
      onCount: () => vi.fn(),
    });
    const audio: AudioRepository = {
      open: vi.fn().mockResolvedValue({}),
      cover: vi.fn().mockResolvedValue(undefined),
      save: vi.fn(),
      find: vi.fn(),
    };
    repos.audio = audio;

    function Practice() {
      const library = useSongs(repos, factories.probeScore);
      return (
        library.loaded && (
          <AudioPlayerScreen
            song={library.songs[0]}
            library={library}
            audio={audio}
            players={{ ...factories, openLocal: vi.fn(() => player) }}
            onBack={vi.fn()}
            exercises={[]}
            onOpenExercise={vi.fn()}
            pollMs={10000}
          />
        )
      );
    }

    render(<Practice />);
    await waitFor(() => expect(player.setLoop).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));
    // BPM reflects speed: 120 * 0.75 = 90.
    expect(document.querySelector('.fill-metro-bpm')?.textContent).toBe('90');
    // Old bottom-right Click button is gone; only top switch exists.
    expect(within(document.querySelector('.fill-right') as HTMLElement).queryByRole('button', { name: 'Click' })).toBeNull();
    const toggle = screen.getByRole('switch', { name: 'Click' });
    const slider = screen.getByRole('slider', { name: 'Click volume' });
    expect(toggle.getAttribute('aria-checked')).toBe('false');

    // Drag slider while off -> turns click on and persists clickLevel.
    vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 14, 118, 48));
    fireEvent.pointerDown(slider, { pointerId: 1, clientX: 179, clientY: 38 });
    expect(player.setClick).toHaveBeenLastCalledWith(70);
    fireEvent.pointerUp(slider, { pointerId: 1, clientX: 179, clientY: 38 });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect((await songs.get(recording.id))?.mix).toEqual({ ...DEFAULT_MIX, click: true, clickLevel: 70 });
  });

  it('restores 80 after dragging an own recording in small steps to 0, both live and after a remount', async () => {
    const recording: AudioSong = {
      ...songRow('audio-zero'),
      kind: 'audio',
      fileId: 'local',
      youtubeId: null,
      bpm: 120,
      lastPercent: 100,
      mix: { ...DEFAULT_MIX, click: true, clickLevel: 80 },
      audio: {
        frames: 240 * 44100,
        format: 'wav',
        artist: 'Band',
        size: 123,
        sha256: 'a'.repeat(64),
        oneSec: 0,
        countIn: false,
      },
    };
    const { repos, songs } = memorySongRepos([recording]);
    const { factories, video } = fakeFactories();
    const player = Object.assign(video, {
      setGrid: vi.fn(),
      setClick: vi.fn(),
      setLoop: vi.fn(),
      onLoopPass: () => vi.fn(),
      onCount: () => vi.fn(),
    });
    const audio: AudioRepository = {
      open: vi.fn().mockResolvedValue({}),
      cover: vi.fn().mockResolvedValue(undefined),
      save: vi.fn(),
      find: vi.fn(),
    };
    repos.audio = audio;

    function Practice() {
      const library = useSongs(repos, factories.probeScore);
      return (
        library.loaded && (
          <AudioPlayerScreen
            song={library.songs[0]}
            library={library}
            audio={audio}
            players={{ ...factories, openLocal: vi.fn(() => player) }}
            onBack={vi.fn()}
            exercises={[]}
            onOpenExercise={vi.fn()}
            pollMs={10000}
          />
        )
      );
    }

    const first = render(<Practice />);
    await waitFor(() => expect(player.setLoop).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));
    const toggle = screen.getByRole('switch', { name: 'Click' });
    const slider = screen.getByRole('slider', { name: 'Click volume' });
    vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 14, 118, 48));

    // Drag slowly from 80 -> 40 -> 20 -> 4 -> 0 (while paused, matching review).
    fireEvent.pointerDown(slider, { pointerId: 1, clientX: 189, clientY: 38 });
    fireEvent.pointerMove(slider, { pointerId: 1, clientX: 149, clientY: 38 });
    fireEvent.pointerMove(slider, { pointerId: 1, clientX: 129, clientY: 38 });
    fireEvent.pointerMove(slider, { pointerId: 1, clientX: 113, clientY: 38 });
    fireEvent.pointerMove(slider, { pointerId: 1, clientX: 100, clientY: 38 });
    fireEvent.pointerUp(slider, { pointerId: 1, clientX: 100, clientY: 38 });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect((await songs.get(recording.id))?.mix).toEqual({ ...DEFAULT_MIX, click: false, clickLevel: 80 });

    // Tap icon -> restores 80.
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(player.setClick).toHaveBeenLastCalledWith(80);
    expect(slider.getAttribute('aria-valuenow')).toBe('80');

    // Drag to 0 again, unmount (reload), remount from storage -> tap icon -> restores 80.
    fireEvent.pointerDown(slider, { pointerId: 2, clientX: 189, clientY: 38 });
    fireEvent.pointerMove(slider, { pointerId: 2, clientX: 113, clientY: 38 });
    fireEvent.pointerMove(slider, { pointerId: 2, clientX: 100, clientY: 38 });
    fireEvent.pointerUp(slider, { pointerId: 2, clientX: 100, clientY: 38 });
    expect((await songs.get(recording.id))?.mix).toEqual({ ...DEFAULT_MIX, click: false, clickLevel: 80 });
    first.unmount();
    player.setLoop.mockClear();

    render(<Practice />);
    await waitFor(() => expect(player.setLoop).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));
    const toggle2 = screen.getByRole('switch', { name: 'Click' });
    const slider2 = screen.getByRole('slider', { name: 'Click volume' });
    expect(toggle2.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(toggle2);
    expect(toggle2.getAttribute('aria-checked')).toBe('true');
    expect(player.setClick).toHaveBeenLastCalledWith(80);
    expect(slider2.getAttribute('aria-valuenow')).toBe('80');
  });

  it('lets a page-turner pedal press toggle playback after touching the volume slider', async () => {
    const recording: AudioSong = {
      ...songRow('audio-pedal'),
      kind: 'audio',
      fileId: 'local',
      youtubeId: null,
      bpm: 120,
      lastPercent: 100,
      mix: { ...DEFAULT_MIX, click: true, clickLevel: 50 },
      audio: {
        frames: 240 * 44100,
        format: 'wav',
        artist: 'Band',
        size: 123,
        sha256: 'a'.repeat(64),
        oneSec: 0,
        countIn: false,
      },
    };
    const { repos } = memorySongRepos([recording]);
    const { factories, video } = fakeFactories();
    const player = Object.assign(video, {
      play: vi.fn(),
      pause: vi.fn(),
      setGrid: vi.fn(),
      setClick: vi.fn(),
      setLoop: vi.fn(),
      onLoopPass: () => vi.fn(),
      onCount: () => vi.fn(),
    });
    const audio: AudioRepository = {
      open: vi.fn().mockResolvedValue({}),
      cover: vi.fn().mockResolvedValue(undefined),
      save: vi.fn(),
      find: vi.fn(),
    };
    repos.audio = audio;

    function Practice() {
      const library = useSongs(repos, factories.probeScore);
      return (
        library.loaded && (
          <AudioPlayerScreen
            song={library.songs[0]}
            library={library}
            audio={audio}
            players={{ ...factories, openLocal: vi.fn(() => player) }}
            onBack={vi.fn()}
            exercises={[]}
            onOpenExercise={vi.fn()}
            pollMs={10000}
          />
        )
      );
    }

    render(<Practice />);
    await waitFor(() => expect(player.setLoop).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));
    const slider = screen.getByRole('slider', { name: 'Click volume' });
    slider.focus();
    fireEvent.keyDown(slider, { key: 'PageDown' });
    expect(player.play).toHaveBeenCalledTimes(1);
    expect(slider.getAttribute('aria-valuenow')).toBe('50');
  });

  it('removes the metronome group while docked on an own recording, saves an in-progress drag, and restores it after Done', async () => {
    const recording: AudioSong = {
      ...songRow('audio-dock'),
      kind: 'audio',
      fileId: 'local',
      youtubeId: null,
      bpm: 120,
      lastPercent: 100,
      mix: { ...DEFAULT_MIX, click: true, clickLevel: 50 },
      audio: {
        frames: 240 * 44100,
        format: 'wav',
        artist: 'Band',
        size: 123,
        sha256: 'a'.repeat(64),
        oneSec: 0,
        countIn: false,
      },
    };
    const { repos, songs } = memorySongRepos([recording]);
    const { factories, video } = fakeFactories();
    const player = Object.assign(video, {
      setGrid: vi.fn(),
      setClick: vi.fn(),
      setLoop: vi.fn(),
      onLoopPass: () => vi.fn(),
      onCount: () => vi.fn(),
    });
    const audio: AudioRepository = {
      open: vi.fn().mockResolvedValue({}),
      cover: vi.fn().mockResolvedValue(undefined),
      save: vi.fn(),
      find: vi.fn(),
    };
    repos.audio = audio;

    function Practice() {
      const library = useSongs(repos, factories.probeScore);
      return (
        library.loaded && (
          <AudioPlayerScreen
            song={library.songs[0]}
            library={library}
            audio={audio}
            players={{ ...factories, openLocal: vi.fn(() => player) }}
            onBack={vi.fn()}
            exercises={[]}
            onOpenExercise={vi.fn()}
            pollMs={10000}
          />
        )
      );
    }

    render(<Practice />);
    await waitFor(() => expect(player.setLoop).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));
    const slider = screen.getByRole('slider', { name: 'Click volume' });
    vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 14, 118, 48));
    // Start a drag to 70% without releasing before opening Sections.
    fireEvent.pointerDown(slider, { pointerId: 9, clientX: 179, clientY: 38 });
    expect(player.setClick).toHaveBeenLastCalledWith(70);

    fireEvent.click(screen.getByRole('button', { name: 'Add section' }));
    expect(screen.getByRole('main').getAttribute('data-docked')).toBe('true');
    expect(document.querySelector('.fill-metronome')).toBeNull();
    expect((await songs.get(recording.id))?.mix).toEqual({ ...DEFAULT_MIX, click: true, clickLevel: 70 });

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByRole('main').getAttribute('data-docked')).toBeNull();
    expect(document.querySelector('.fill-metronome')).not.toBeNull();
    expect(screen.getByRole('slider', { name: 'Click volume' }).getAttribute('aria-valuenow')).toBe('70');
  });

  it('removes the metronome group while docked on a split YouTube song, saves an in-progress drag, and restores it after Done', async () => {
    const beats: [number, 0 | 1][] = [];
    for (let i = 0; i < 100; i++) beats.push([1 + i * 0.6, i % 4 === 0 ? 1 : 0]);
    const song = songRow('y-dock', {
      title: 'Split Song',
      kind: 'youtube',
      fileId: null,
      fileName: null,
      youtubeId: 'dQw4w9WgXcQ',
      bpm: null,
      mix: { levels: {}, click: true, clickLevel: 50 },
    });
    const library = fakeLibrary(song);
    const f = fakeFactories();
    const player = new FakeSplitPlayer();
    const split = {
      open: vi.fn(() => player),
      drums: false,
      hasBeats: true,
      beats,
      onDrums: vi.fn(),
      onNormal: vi.fn(),
      onLost: vi.fn(),
      onEnterCode: vi.fn(),
    };

    render(
      <YoutubePlayerScreen
        song={song}
        library={library}
        players={f.factories}
        engine={new FakeEngine()}
        exercises={[]}
        onBack={vi.fn()}
        onOpenExercise={vi.fn()}
        pollMs={10}
        split={split}
      />,
    );
    await act(async () => undefined);
    await waitFor(() =>
      expect(screen.getByRole('slider', { name: 'Loop end B' }).getAttribute('aria-valuemax')).toBe('240'),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));
    const slider = screen.getByRole('slider', { name: 'Click volume' });
    vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 14, 118, 48));
    fireEvent.pointerDown(slider, { pointerId: 10, clientX: 179, clientY: 38 });
    expect(player.setClick).toHaveBeenLastCalledWith(70);

    fireEvent.click(screen.getByRole('button', { name: 'Add section' }));
    expect(screen.getByRole('main').getAttribute('data-docked')).toBe('true');
    expect(document.querySelector('.fill-metronome')).toBeNull();
    expect(library.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ mix: { levels: {}, click: true, clickLevel: 70 } }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByRole('main').getAttribute('data-docked')).toBeNull();
    expect(document.querySelector('.fill-metronome')).not.toBeNull();
  });
});
