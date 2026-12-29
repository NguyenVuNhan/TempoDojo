import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { FoundSections, Song } from '@tempodojo/core-songlab';
import { FakeEngine } from '../metronome/test-utils';
import { FakeSplitPlayer } from '../stem/test-utils';
import type { FoundTools } from '../stem/useFoundSections';
import { FillBar, type FillBarProps } from './FillBar';
import { fakeFactories, songRow } from './test-utils';
import type { SongLibrary } from './types';
import { YoutubePlayerScreen } from './YoutubePlayerScreen';

const fillCss = readFileSync(resolve(import.meta.dirname, 'fill-screen.css'), 'utf8');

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

function makeFound(patch: Partial<FoundSections> = {}): FoundSections {
  return {
    state: 'ready',
    run: 'run-1',
    list: [
      { id: 's1', start: 0, kind: 'intro' },
      { id: 's2', start: 20, kind: 'verse' },
      { id: 's3', start: 48, kind: 'chorus' },
      { id: 's4', start: 80, kind: 'verse' },
    ],
    drums: { changes: [24], fills: [[16, 19]] },
    mine: null,
    shift: 0,
    duration: 240,
    // One beat per second, downbeat every 4 s.
    beats: Array.from({ length: 241 }, (_, i) => [i, (i % 4 === 0 ? 1 : 0) as 0 | 1]),
    unsent: [],
    undo: [],
    ...patch,
  };
}

function makeTools(found: FoundSections | null): FoundTools {
  return {
    found,
    change: vi.fn(),
    undo: vi.fn(),
    right: vi.fn(),
    look: vi.fn(),
  };
}

function fakeLibrary(song: Song): SongLibrary {
  return {
    loaded: true,
    songs: [song],
    importFile: vi.fn(),
    addYoutube: vi.fn(),
    rename: vi.fn(async () => undefined),
    update: vi.fn(async () => undefined),
    remove: vi.fn(),
    touch: vi.fn(async () => undefined),
    file: vi.fn(async () => undefined),
  };
}

async function setupScreen(opts: { finding?: FoundTools; song?: Partial<Song> } = {}) {
  const song = songRow('y', {
    title: 'Ophelia',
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
    hasBeats: true,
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
      engine={engine}
      exercises={[]}
      onBack={vi.fn()}
      onOpenExercise={vi.fn()}
      pollMs={10}
      split={split}
      finding={opts.finding}
    />,
  );

  await act(async () => undefined);
  await waitFor(() =>
    expect(screen.getByRole('slider', { name: 'Loop end B' }).getAttribute('aria-valuemax')).toBe('240'),
  );

  return { player, split };
}

describe('FillBar section words', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders nothing extra when now is missing or empty', () => {
    const { container, rerender } = render(<FillBar {...baseProps()} />);
    expect(container.querySelector('.fill-words')).toBeNull();

    rerender(<FillBar {...baseProps({ now: '' })} />);
    expect(container.querySelector('.fill-words')).toBeNull();
  });

  it('shows now, then/next and fill in the middle of the left strip with aria-live off', () => {
    const { container } = render(
      <FillBar {...baseProps({ now: 'Verse 2', next: 'Chorus 1', fill: true })} />,
    );

    const left = container.querySelector('.fill-left') as HTMLElement;
    const exit = within(left).getByRole('button', { name: 'Exit fill screen' });
    const settings = within(left).getByRole('button', { name: 'All settings' });
    const words = left.querySelector('.fill-words') as HTMLElement;

    expect(words).not.toBeNull();
    expect(words.getAttribute('aria-live')).toBe('off');
    expect(exit.compareDocumentPosition(words) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(words.compareDocumentPosition(settings) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    expect(words.querySelector('.fill-word--now')?.textContent).toBe('Verse 2');
    expect(words.querySelector('.fill-word--then')?.textContent).toBe('then');
    expect(words.querySelector('.fill-word--next')?.textContent).toBe('Chorus 1');
    expect(words.querySelector('.fill-word--fill')?.textContent).toBe('fill');
  });

  it('omits then, next and fill when only now is given, and omits fill when false', () => {
    const { container, rerender } = render(<FillBar {...baseProps({ now: 'Outro' })} />);
    let words = container.querySelector('.fill-words') as HTMLElement;
    expect(words.querySelector('.fill-word--now')?.textContent).toBe('Outro');
    expect(words.querySelector('.fill-word--then')).toBeNull();
    expect(words.querySelector('.fill-word--next')).toBeNull();
    expect(words.querySelector('.fill-word--fill')).toBeNull();

    rerender(<FillBar {...baseProps({ now: 'Verse 1', next: 'Chorus 1', fill: false })} />);
    words = container.querySelector('.fill-words') as HTMLElement;
    expect(words.querySelector('.fill-word--then')?.textContent).toBe('then');
    expect(words.querySelector('.fill-word--next')?.textContent).toBe('Chorus 1');
    expect(words.querySelector('.fill-word--fill')).toBeNull();
  });

  it('replaces the words with a notice when both are passed', () => {
    const { container } = render(
      <FillBar
        {...baseProps({
          now: 'Verse 2',
          next: 'Chorus 1',
          fill: true,
          notice: (
            <div className="stem-note" role="status">
              <p>Loading the sound…</p>
            </div>
          ),
        })}
      />,
    );

    const left = container.querySelector('.fill-left') as HTMLElement;
    expect(left.classList.contains('fill-left--notice')).toBe(true);
    expect(left.querySelector('.fill-notice')?.textContent).toContain('Loading the sound…');
    expect(left.querySelector('.fill-words')).toBeNull();
  });

  it('dims on the left strip together with the icons while playing and wakes on interaction', () => {
    vi.useFakeTimers();
    const { container, rerender } = render(
      <FillBar {...baseProps({ playing: true, now: 'Verse 2', next: 'Chorus 1' })} />,
    );
    const left = () => container.querySelector('.fill-left') as HTMLElement;

    expect(left().getAttribute('data-dimmed')).toBeNull();
    act(() => vi.advanceTimersByTime(3000));
    expect(left().getAttribute('data-dimmed')).toBe('true');

    act(() => {
      fireEvent.pointerDown(window);
    });
    expect(left().getAttribute('data-dimmed')).toBeNull();

    rerender(
      <FillBar {...baseProps({ playing: true, sheetOpen: true, now: 'Verse 2', next: 'Chorus 1' })} />,
    );
    act(() => vi.advanceTimersByTime(5000));
    expect(left().getAttribute('data-dimmed')).toBeNull();
  });

  it('defines quiet colours, sizes, 64px width cap, 3-line ellipsis clamp, and reduced motion in fill-screen.css', () => {
    expect(fillCss).toMatch(/--fill-word:\s*#8d939b/i);
    expect(fillCss).toMatch(/--fill-word-dim:\s*#767c84/i);
    expect(fillCss).toMatch(/\.fill-left:not\(\.fill-left--notice\)[^}]*width:\s*calc\(64px\s*\+\s*var\(--fill-safe-left\)\)/s);
    expect(fillCss).toMatch(/\.fill-words\s*\{[^}]*flex:\s*0\s+1\s+auto/s);
    expect(fillCss).toMatch(/\.fill-words\s*\{[^}]*min-height:\s*0/s);
    expect(fillCss).toMatch(/\.fill-words\s*\{[^}]*overflow:\s*hidden/s);
    expect(fillCss).toMatch(/\.fill-strip\[data-dimmed='true'\]\s+\.fill-words\s*\{[^}]*color:\s*var\(--fill-word-dim\)/s);
    expect(fillCss).toMatch(/\.fill-word--now\s*\{[^}]*font-size:\s*13px/s);
    expect(fillCss).toMatch(/\.fill-word--now\s*\{[^}]*font-weight:\s*700/s);
    expect(fillCss).toMatch(/\.fill-word--then\s*\{[^}]*font-size:\s*12px/s);
    expect(fillCss).toMatch(/\.fill-word--next\s*\{[^}]*font-size:\s*12px/s);
    expect(fillCss).toMatch(/\.fill-word--fill\s*\{[^}]*font-size:\s*12px/s);
    expect(fillCss).toMatch(/-webkit-line-clamp:\s*3/);
    expect(fillCss).toMatch(/text-overflow:\s*ellipsis/);
    expect(fillCss).toMatch(/overflow-wrap:\s*anywhere/);
    expect(fillCss).toMatch(/prefers-reduced-motion:\s*reduce[^}]*\.fill-words[^}]*transition:\s*none/s);
  });

  it('keeps 40-character names inside .fill-words without removing Exit or All settings', () => {
    const longNow = 'A'.repeat(40);
    const longNext = 'B'.repeat(40);
    const { container } = render(
      <FillBar {...baseProps({ now: longNow, next: longNext, fill: true })} />,
    );

    const left = container.querySelector('.fill-left') as HTMLElement;
    expect(within(left).getByRole('button', { name: 'Exit fill screen' })).toBeTruthy();
    expect(within(left).getByRole('button', { name: 'All settings' })).toBeTruthy();
    expect(left.querySelector('.fill-word--now')?.textContent).toBe(longNow);
    expect(left.querySelector('.fill-word--next')?.textContent).toBe(longNext);
    expect(left.querySelector('.fill-word--fill')?.textContent).toBe('fill');
  });
});

describe('YoutubePlayerScreen fullscreen section words', () => {
  it('shows now, next and fill from found sections and advances with playback', async () => {
    const found = makeFound();
    const { player } = await setupScreen({ finding: makeTools(found) });

    fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));

    // Intro (0-20) -> Verse 1 (20-48), fill at [16, 19] leads into Verse 1 (s2).
    await waitFor(() => {
      const words = document.querySelector('.fill-words');
      expect(words?.querySelector('.fill-word--now')?.textContent).toBe('Intro');
      expect(words?.querySelector('.fill-word--next')?.textContent).toBe('Verse 1');
      expect(words?.querySelector('.fill-word--fill')?.textContent).toBe('fill');
    });

    // Advance into Verse 1 (20-48) -> Chorus (48-80), no fill before Chorus.
    act(() => {
      player.t = 25;
    });
    await waitFor(() => {
      const words = document.querySelector('.fill-words');
      expect(words?.querySelector('.fill-word--now')?.textContent).toBe('Verse 1');
      expect(words?.querySelector('.fill-word--next')?.textContent).toBe('Chorus');
      expect(words?.querySelector('.fill-word--fill')).toBeNull();
    });

    // Advance into the last part, Verse 2 (80-240): no next and no fill.
    act(() => {
      player.t = 120;
    });
    await waitFor(() => {
      const words = document.querySelector('.fill-words');
      expect(words?.querySelector('.fill-word--now')?.textContent).toBe('Verse 2');
      expect(words?.querySelector('.fill-word--then')).toBeNull();
      expect(words?.querySelector('.fill-word--next')).toBeNull();
      expect(words?.querySelector('.fill-word--fill')).toBeNull();
    });
  });

  it('applies shift and shows names from mine', async () => {
    const found = makeFound({
      shift: 5,
      mine: {
        base: 'run-1',
        checked: false,
        changedAt: 10,
        list: [
          { id: 's1', start: 0, kind: 'intro', name: 'Count' },
          { id: 's2', start: 20, kind: 'verse', name: 'Main groove' },
        ],
      },
    });
    const { player } = await setupScreen({ finding: makeTools(found) });

    fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));

    // Before shift (video time 0..5), split hasn't started yet.
    expect(document.querySelector('.fill-words')).toBeNull();

    // Video time 10 is split time 5 (inside s1 -> s2 with fill at [16, 19]).
    act(() => {
      player.t = 10;
    });
    await waitFor(() => {
      const words = document.querySelector('.fill-words');
      expect(words?.querySelector('.fill-word--now')?.textContent).toBe('Count');
      expect(words?.querySelector('.fill-word--next')?.textContent).toBe('Main groove');
      expect(words?.querySelector('.fill-word--fill')?.textContent).toBe('fill');
    });

    // Video time 26 is split time 21 (inside last part s2).
    act(() => {
      player.t = 26;
    });
    await waitFor(() => {
      const words = document.querySelector('.fill-words');
      expect(words?.querySelector('.fill-word--now')?.textContent).toBe('Main groove');
      expect(words?.querySelector('.fill-word--next')).toBeNull();
      expect(words?.querySelector('.fill-word--fill')).toBeNull();
    });
  });

  it('hides section words when found state is waiting', async () => {
    await setupScreen({ finding: makeTools(makeFound({ state: 'waiting' })) });
    fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));
    expect(document.querySelector('.fill-words')).toBeNull();
  });

  it('lets a split notice take the place of the words in fullscreen', async () => {
    const found = makeFound();
    const { player } = await setupScreen({ finding: makeTools(found) });

    fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));
    await waitFor(() => expect(document.querySelector('.fill-words')).not.toBeNull());

    act(() => player.emitState({ blocked: true }));
    expect(document.querySelector('.fill-notice')?.textContent).toContain(
      'Your browser held back the sound. Press Play again.',
    );
    expect(document.querySelector('.fill-words')).toBeNull();
  });

  it('shows no words when found state is none or finding is omitted', async () => {
    const { unmount } = render(
      <YoutubePlayerScreen
        song={songRow('y2', {
          title: 'Rosanna',
          kind: 'youtube',
          fileId: null,
          fileName: null,
          youtubeId: 'dQw4w9WgXcQ',
        })}
        library={fakeLibrary(
          songRow('y2', {
            title: 'Rosanna',
            kind: 'youtube',
            fileId: null,
            fileName: null,
            youtubeId: 'dQw4w9WgXcQ',
          }),
        )}
        players={fakeFactories().factories}
        engine={new FakeEngine()}
        exercises={[]}
        onBack={vi.fn()}
        onOpenExercise={vi.fn()}
        pollMs={10}
        split={{
          open: vi.fn(() => new FakeSplitPlayer()),
          drums: false,
          hasBeats: true,
          onDrums: vi.fn(),
          onNormal: vi.fn(),
          onLost: vi.fn(),
          onEnterCode: vi.fn(),
        }}
        finding={makeTools(makeFound({ state: 'none', run: null, list: [] }))}
      />,
    );
    await act(async () => undefined);
    await waitFor(() =>
      expect(screen.getByRole('slider', { name: 'Loop end B' }).getAttribute('aria-valuemax')).toBe('240'),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));
    expect(document.querySelector('.fill-words')).toBeNull();
    unmount();

    await setupScreen();
    fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));
    expect(document.querySelector('.fill-words')).toBeNull();
  });

  it('handles negative shift without showing a part that ended before 0:00', async () => {
    const found = makeFound({
      shift: -5,
      list: [
        { id: 's1', start: 0, kind: 'intro' },
        { id: 's2', start: 4, kind: 'verse' },
        { id: 's3', start: 20, kind: 'chorus' },
      ],
      drums: { changes: [], fills: [] },
    });
    await setupScreen({ finding: makeTools(found) });

    fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));
    await waitFor(() => {
      const words = document.querySelector('.fill-words');
      expect(words?.querySelector('.fill-word--now')?.textContent).toBe('Verse');
      expect(words?.querySelector('.fill-word--next')?.textContent).toBe('Chorus');
    });
  });
});
