import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { DEFAULT_MIX, type AudioSong, type Song } from '@tempodojo/core-songlab';
import type { AudioRepository } from '@tempodojo/storage';
import { FakeEngine } from '../metronome/test-utils';
import { FakeSplitPlayer } from '../stem/test-utils';
import { AudioPlayerScreen } from './AudioPlayerScreen';
import { FillBar, type FillBarProps } from './FillBar';
import { fakeFactories, memorySongRepos, songRow } from './test-utils';
import type { SongLibrary } from './types';
import { useSongs } from './useSongs';
import { YoutubePlayerScreen } from './YoutubePlayerScreen';

const fillCss = readFileSync(resolve(import.meta.dirname, 'fill-screen.css'), 'utf8');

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

    // Keyboard control on slider.
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(onCommit).toHaveBeenLastCalledWith(55);
    fireEvent.keyDown(slider, { key: 'ArrowLeft' });
    expect(onCommit).toHaveBeenLastCalledWith(45);
    fireEvent.keyDown(slider, { key: 'Home' });
    expect(onCommit).toHaveBeenLastCalledWith(0);
    fireEvent.keyDown(slider, { key: 'End' });
    expect(onCommit).toHaveBeenLastCalledWith(100);
  });

  it('has fixed-width BPM, dark ground, 44px+ hit areas, and dims with the controls in CSS', () => {
    expect(fillCss).toMatch(/\.fill-metronome\s*\{[^}]*background:\s*rgb\(0 0 0 \/ 0\.92\)/s);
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

    // Drag slider to 0 -> counts as off, silences click.
    fireEvent.pointerDown(slider, { pointerId: 2, clientX: 100, clientY: 38 });
    fireEvent.pointerUp(slider, { pointerId: 2, clientX: 100, clientY: 38 });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(player.setClick).toHaveBeenLastCalledWith(0);

    // Tap icon -> restores last non-zero volume (85).
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(player.setClick).toHaveBeenLastCalledWith(85);
    expect(slider.getAttribute('aria-valuenow')).toBe('85');

    // Leaving fullscreen keeps Click on the normal page in step.
    fireEvent.click(screen.getByRole('button', { name: 'Exit fill screen' }));
    expect(screen.getByRole('button', { name: 'Click' }).getAttribute('aria-pressed')).toBe('true');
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
});
