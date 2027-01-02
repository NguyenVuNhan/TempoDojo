import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Song } from '@tempodojo/core-songlab';
import { FakeEngine } from '../metronome/test-utils';
import { FakeSplitPlayer } from '../stem/test-utils';
import { FillBar, type FillBarProps } from './FillBar';
import { fakeFactories, songRow } from './test-utils';
import type { SongLibrary } from './types';
import { YoutubePlayerScreen } from './YoutubePlayerScreen';

const fillCss = readFileSync(resolve(import.meta.dirname, 'fill-screen.css'), 'utf8');
const songPlayerCss = readFileSync(resolve(import.meta.dirname, 'song-player.css'), 'utf8');

const baseProps = (patch: Partial<FillBarProps> = {}): FillBarProps => ({
  playing: false,
  onToggle: vi.fn(),
  loopOn: false,
  loopDisabled: false,
  onLoop: vi.fn(),
  drums: false,
  onDrums: vi.fn(),
  onExit: vi.fn(),
  onSettings: vi.fn(),
  ...patch,
});

describe('FillBar', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('places All settings and Loop on the left, Play in the middle (on the right with the sheet), Drums and Exit on the right, with names, states and 24x24 icons', () => {
    const props = baseProps({ loopOn: true, drums: false, playing: false });
    const { container } = render(<FillBar {...props} />);

    const left = container.querySelector('.fill-left') as HTMLElement;
    const right = container.querySelector('.fill-right') as HTMLElement;
    expect(left).not.toBeNull();
    expect(right).not.toBeNull();

    const settings = within(left).getByRole('button', { name: 'All settings' });
    expect(settings.getAttribute('aria-haspopup')).toBe('dialog');
    const loop = within(left).getByRole('button', { name: 'Loop' });
    expect(settings.compareDocumentPosition(loop) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // Over a picture Play is in the middle, in neither strip.
    const play = screen.getByRole('button', { name: 'Play' });
    expect(left.contains(play)).toBe(false);
    expect(right.contains(play)).toBe(false);
    const drums = within(right).getByRole('button', { name: 'Drums' });
    const exit = within(right).getByRole('button', { name: 'Exit fill screen' });
    expect(drums.compareDocumentPosition(exit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    expect(loop.getAttribute('aria-pressed')).toBe('true');
    expect(play.getAttribute('aria-pressed')).toBe('false');
    expect(drums.getAttribute('aria-pressed')).toBe('false');
    expect(drums.querySelector('.fill-off')).not.toBeNull();

    for (const btn of [exit, settings, loop, play, drums]) {
      const svg = btn.querySelector('svg');
      expect(svg?.getAttribute('viewBox')).toBe('0 0 24 24');
      expect(svg?.getAttribute('aria-hidden')).toBe('true');
    }

    // With the drum sheet nothing lies over the notes: Play stays on the right, before Drums.
    const sheet = render(<FillBar {...props} touch="sheet" />);
    const strip = sheet.container.querySelector('.fill-right') as HTMLElement;
    const onRight = within(strip).getByRole('button', { name: 'Play' });
    const next = within(strip).getByRole('button', { name: 'Drums' });
    expect(onRight.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('wires every button, reflects disabled Loop and playing state', () => {
    const props = baseProps({ loopDisabled: true, playing: true, drums: true });
    const { rerender } = render(<FillBar {...props} />);

    const loop = screen.getByRole('button', { name: 'Loop' });
    expect(loop).toHaveProperty('disabled', true);
    fireEvent.click(loop);
    expect(props.onLoop).not.toHaveBeenCalled();

    const stop = screen.getByRole('button', { name: 'Stop' });
    expect(stop.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(stop);
    expect(props.onToggle).toHaveBeenCalledTimes(1);

    const drums = screen.getByRole('button', { name: 'Drums' });
    expect(drums.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(drums);
    expect(props.onDrums).toHaveBeenCalledWith(false);

    fireEvent.click(screen.getByRole('button', { name: 'Exit fill screen' }));
    expect(props.onExit).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'All settings' }));
    expect(props.onSettings).toHaveBeenCalledTimes(1);

    rerender(<FillBar {...baseProps({ loopDisabled: false, loopOn: false, onLoop: props.onLoop })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Loop' }));
    expect(props.onLoop).toHaveBeenCalledWith(true);
  });

  it('has no Drums without its props and places the Click switch in the top metronome group when given', () => {
    const { container, rerender } = render(<FillBar {...baseProps({ drums: undefined, onDrums: undefined })} />);
    expect(screen.queryByRole('button', { name: 'Drums' })).toBeNull();
    expect(screen.queryByRole('switch', { name: 'Click' })).toBeNull();

    const onToggle = vi.fn();
    rerender(
      <FillBar
        {...baseProps({
          drums: undefined,
          onDrums: undefined,
          metronome: {
            on: true,
            bpm: 120,
            volume: 60,
            onToggle,
            onPreviewVolume: vi.fn(),
            onCommitVolume: vi.fn(),
          },
        })}
      />,
    );
    expect(within(container.querySelector('.fill-right') as HTMLElement).queryByRole('button', { name: 'Click' })).toBeNull();
    const click = within(container.querySelector('.fill-metronome') as HTMLElement).getByRole('switch', { name: 'Click' });
    expect(click.getAttribute('aria-checked')).toBe('true');
    expect(click.querySelector('.fill-off')).toBeNull();
    fireEvent.click(click);
    expect(onToggle).toHaveBeenCalledOnce();
  });

  it('renders count in the right strip and notice in the left strip beside the video', () => {
    const { container, rerender } = render(<FillBar {...baseProps({ count: null, notice: null })} />);
    expect(container.querySelector('.fill-count')).toBeNull();
    expect(container.querySelector('.fill-notice')).toBeNull();

    rerender(
      <FillBar
        {...baseProps({
          count: 3,
          notice: (
            <div className="stem-note" role="status">
              <p>Waiting for the video…</p>
            </div>
          ),
        })}
      />,
    );

    const right = container.querySelector('.fill-right') as HTMLElement;
    const left = container.querySelector('.fill-left') as HTMLElement;
    expect(right.querySelector('.fill-count')?.textContent).toBe('3');
    const notice = left.querySelector('.fill-notice');
    expect(notice?.textContent).toContain('Waiting for the video…');
  });

  it('dims 3 s after the last touch, key or focus while playing, wakes immediately, and a first tap on hidden controls only shows them', () => {
    vi.useFakeTimers();
    const onLoop = vi.fn();
    const { container, rerender } = render(<FillBar {...baseProps({ playing: false, onLoop })} />);

    const left = () => container.querySelector('.fill-left') as HTMLElement;
    const right = () => container.querySelector('.fill-right') as HTMLElement;

    // Paused: never dims.
    act(() => vi.advanceTimersByTime(10_000));
    expect(left().getAttribute('data-dimmed')).toBeNull();
    expect(right().getAttribute('data-dimmed')).toBeNull();

    // Playing: stays bright until 3 s, then dims.
    rerender(<FillBar {...baseProps({ playing: true, onLoop })} />);
    act(() => vi.advanceTimersByTime(2999));
    expect(left().getAttribute('data-dimmed')).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(left().getAttribute('data-dimmed')).toBe('true');
    expect(right().getAttribute('data-dimmed')).toBe('true');

    // A tap on the picture brings them back and restarts the 3 s timer.
    const picture = container.querySelector('.fill-touch') as HTMLElement;
    const tap = () =>
      act(() => {
        fireEvent.pointerDown(picture);
        fireEvent.pointerUp(picture, { isPrimary: true });
      });
    tap();
    expect(left().getAttribute('data-dimmed')).toBeNull();
    act(() => vi.advanceTimersByTime(2999));
    expect(left().getAttribute('data-dimmed')).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(left().getAttribute('data-dimmed')).toBe('true');

    // Key press brings them back.
    act(() => {
      fireEvent.keyDown(window, { key: 'a' });
    });
    expect(left().getAttribute('data-dimmed')).toBeNull();
    act(() => vi.advanceTimersByTime(3000));
    expect(left().getAttribute('data-dimmed')).toBe('true');

    // Keyboard focus brings them back, and they stay for as long as it is there.
    const loopBtn = screen.getByRole('button', { name: 'Loop' });
    const matches = loopBtn.matches.bind(loopBtn);
    vi.spyOn(loopBtn, 'matches').mockImplementation((selector) => selector === ':focus-visible' || matches(selector));
    act(() => {
      fireEvent.focusIn(loopBtn);
    });
    expect(left().getAttribute('data-dimmed')).toBeNull();
    act(() => vi.advanceTimersByTime(10_000));
    expect(left().getAttribute('data-dimmed')).toBeNull();
    act(() => {
      fireEvent.focusOut(loopBtn);
    });
    act(() => vi.advanceTimersByTime(3000));
    expect(left().getAttribute('data-dimmed')).toBe('true');

    // Hidden buttons take no touch: the first tap lands on the picture and shows, the second presses.
    expect(fillCss).toMatch(
      /\.fill-strip\[data-dimmed='true'\]\s+:is\(\.fill-btn, \.fill-now\),[^{]*\{[^}]*pointer-events:\s*none;/s,
    );
    // The picture was tapped a moment ago; without waiting, this would be a double tap.
    act(() => vi.advanceTimersByTime(1000));
    tap();
    expect(left().getAttribute('data-dimmed')).toBeNull();
    expect(onLoop).not.toHaveBeenCalled();
    act(() => {
      fireEvent.pointerDown(loopBtn);
      fireEvent.click(loopBtn);
    });
    expect(onLoop).toHaveBeenCalledWith(true);
    expect(left().getAttribute('data-dimmed')).toBeNull();

    // Pausing brings them back immediately and does not re-dim.
    act(() => vi.advanceTimersByTime(3000));
    expect(left().getAttribute('data-dimmed')).toBe('true');
    rerender(<FillBar {...baseProps({ playing: false, onLoop })} />);
    expect(left().getAttribute('data-dimmed')).toBeNull();
    act(() => vi.advanceTimersByTime(5000));
    expect(left().getAttribute('data-dimmed')).toBeNull();
  });
});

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

async function setupScreen(opts: { song?: Partial<Song>; hasBeats?: boolean } = {}) {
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
  const player = new FakeSplitPlayer();
  const split = {
    open: vi.fn(() => player),
    drums: false,
    hasBeats: opts.hasBeats ?? true,
    onDrums: vi.fn(),
    onNormal: vi.fn(),
    onLost: vi.fn(),
    onEnterCode: vi.fn(),
  };

  const r = render(
    <YoutubePlayerScreen
      song={song}
      library={library}
      players={f.factories}
      engine={engine}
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

  return { ...f, song, library, engine, player, split, unmount: r.unmount };
}

describe('YoutubePlayerScreen fullscreen integration', () => {
  const origW = Object.getOwnPropertyDescriptor(window, 'innerWidth');
  const origH = Object.getOwnPropertyDescriptor(window, 'innerHeight');

  afterEach(() => {
    if (origW) Object.defineProperty(window, 'innerWidth', origW);
    if (origH) Object.defineProperty(window, 'innerHeight', origH);
  });

  it('sets data-fill and data-turned in portrait, keeps only .yt-video-slot inside .yt-video-box, and never reloads the player', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 844 });

    const { split, player } = await setupScreen();
    const main = screen.getByRole('main');
    const slot = document.querySelector('.yt-video-slot');
    const box = document.querySelector('.yt-video-box') as HTMLElement;
    expect(split.open).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));
    expect(main.getAttribute('data-fill')).toBe('true');
    expect(main.getAttribute('data-turned')).toBe('true');
    expect(document.querySelector('.yt-video-slot')).toBe(slot);
    expect(split.open).toHaveBeenCalledTimes(1);
    expect(box.children).toHaveLength(1);
    expect(box.firstElementChild).toBe(slot);

    // Notice shows in left strip, never inside .yt-video-box.
    act(() => player.emitState({ blocked: true }));
    const notice = document.querySelector('.fill-notice');
    expect(notice?.textContent).toContain('Your browser held back the sound. Press Play again.');
    expect(box.contains(notice)).toBe(false);
    expect(box.children).toHaveLength(1);

    // Turning the phone removes data-turned while staying in fullscreen.
    act(() => {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 844 });
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: 390 });
      fireEvent(window, new Event('resize'));
    });
    expect(main.getAttribute('data-fill')).toBe('true');
    expect(main.getAttribute('data-turned')).toBeNull();

    // Leaving via Exit fill screen keeps the video slot and never reloads.
    fireEvent.click(screen.getByRole('button', { name: 'Exit fill screen' }));
    expect(main.getAttribute('data-fill')).toBeNull();
    expect(main.getAttribute('data-turned')).toBeNull();
    expect(document.querySelector('.yt-video-slot')).toBe(slot);
    expect(split.open).toHaveBeenCalledTimes(1);
  });

  it('opens All settings with Speed and trainer, Click, Sounds, Sections, Song options and returns to fullscreen on close', async () => {
    const { player } = await setupScreen({ hasBeats: true });
    const main = screen.getByRole('main');

    fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));
    expect(main.getAttribute('data-fill')).toBe('true');

    // Open All settings
    fireEvent.click(screen.getByRole('button', { name: 'All settings' }));
    const settingsDialog = screen.getByRole('dialog', { name: 'All settings' });

    // Toggle Click inside All settings
    const clickBtn = within(settingsDialog).getByRole('button', { name: 'Click' });
    expect(clickBtn.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(clickBtn);
    expect(clickBtn.getAttribute('aria-pressed')).toBe('true');
    expect(player.setClick).toHaveBeenLastCalledWith(60);

    // Open each sub-sheet from All settings and verify closing returns to fullscreen
    const sheets: [string, string][] = [
      ['Speed and trainer', 'Speed'],
      ['Sounds', 'Sounds'],
      ['Sections', 'Sections'],
      ['Song options', 'Song options'],
    ];

    for (const [buttonName, dialogName] of sheets) {
      if (!screen.queryByRole('dialog', { name: 'All settings' })) {
        fireEvent.click(screen.getByRole('button', { name: 'All settings' }));
      }
      fireEvent.click(within(screen.getByRole('dialog', { name: 'All settings' })).getByRole('button', { name: buttonName }));
      const subDialog = screen.getByRole('dialog', { name: dialogName });
      expect(main.getAttribute('data-fill')).toBe('true');

      // Escape closes the sub-sheet and returns to fullscreen.
      fireEvent.keyDown(subDialog, { key: 'Escape' });
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(main.getAttribute('data-fill')).toBe('true');
    }
  });

  it('omits Click from All settings when the song has no beats', async () => {
    await setupScreen({ hasBeats: false });
    fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));
    fireEvent.click(screen.getByRole('button', { name: 'All settings' }));
    const dialog = screen.getByRole('dialog', { name: 'All settings' });
    expect(within(dialog).queryByRole('button', { name: 'Click' })).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Sounds' })).toBeTruthy();
  });

  it('shows the count in the right strip during fullscreen and never inside .yt-video-box', async () => {
    const { player, engine } = await setupScreen({
      song: { bpm: 100, loop: { kind: 'time', startSec: 10, endSec: 12 } },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));
    fireEvent.click(screen.getByRole('button', { name: 'All settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Song options' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Count-in' }));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    fireEvent.click(screen.getByRole('button', { name: 'Loop' }));
    player.t = 10;
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    await act(() => new Promise<void>((r) => setTimeout(r, 40)));
    player.t = 11.5;
    await act(() => new Promise<void>((r) => setTimeout(r, 40)));
    player.t = 12.1;
    await waitFor(() => expect(engine.start).toHaveBeenCalledTimes(1));

    act(() => engine.emit({ bar: 0, pulse: 1, sub: 0 }));
    const right = document.querySelector('.fill-right') as HTMLElement;
    const box = document.querySelector('.yt-video-box') as HTMLElement;
    expect(right.querySelector('.fill-count')?.textContent).toBe('2');
    expect(box.children).toHaveLength(1);
    expect(box.firstElementChild?.className).toBe('yt-video-slot');
  });
});

describe('fullscreen CSS rules', () => {
  it('moves all data-fill rules out of song-player.css into fill-screen.css', () => {
    expect(songPlayerCss).not.toMatch(/data-fill/);
    expect(fillCss).toMatch(/data-fill='true'/);
    expect(fillCss).toMatch(/data-turned='true'/);
  });

  it('has 220ms fading in and 160ms out with reduced-motion override, 100dvh x 100dvw turn, 48px touch sizes, and no orientation media queries', () => {
    expect(fillCss).toMatch(/opacity 220ms/);
    expect(fillCss).toMatch(/opacity 160ms/);
    expect(fillCss).toMatch(/prefers-reduced-motion:\s*reduce[^@]*transition:\s*none/s);
    expect(fillCss).toMatch(/width:\s*100dvh/);
    expect(fillCss).toMatch(/height:\s*100dvw/);
    expect(fillCss).toMatch(/rotate\(90deg\)/);
    expect(fillCss).toMatch(/\.fill-face\s*\{[^}]*height:\s*32px;/s);
    expect(fillCss).toMatch(/min-width:\s*48px/);
    expect(fillCss).toMatch(/min-height:\s*48px/);
    expect(fillCss).not.toMatch(/@media[^;{]*orientation/i);
  });
});
