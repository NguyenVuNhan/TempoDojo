import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { FoundSections, Song } from '@tempodojo/core-songlab';
import { FakeEngine } from '../metronome/test-utils';
import { FakeSplitPlayer } from '../stem/test-utils';
import type { FoundTools } from '../stem/useFoundSections';
import { FillBar, type FillBarProps } from './FillBar';
import { fillSections } from './FillSections';
import { fakeFactories, songRow } from './test-utils';
import type { SongLibrary } from './types';
import { YoutubePlayerScreen } from './YoutubePlayerScreen';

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

const nameShown = () => document.querySelector('.fill-now')?.textContent;

describe('FillBar section name', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const sections = fillSections(makeFound(), [], 240);

  it('stays beside a notice', () => {
    const { container } = render(
      <FillBar
        {...baseProps({
          sections,
          time: 25,
          notice: (
            <div className="stem-note" role="status">
              <p>Loading the sound…</p>
            </div>
          ),
        })}
      />,
    );

    const left = container.querySelector('.fill-left') as HTMLElement;
    expect(left.querySelector('.fill-notice')?.textContent).toContain('Loading the sound…');
    expect(left.querySelector('.fill-now')?.textContent).toBe('Verse 1');
  });

  it('dims with the left side while playing and wakes on interaction', () => {
    vi.useFakeTimers();
    const { container, rerender } = render(<FillBar {...baseProps({ playing: true, sections })} />);
    const left = () => container.querySelector('.fill-left') as HTMLElement;

    expect(left().getAttribute('data-dimmed')).toBeNull();
    act(() => vi.advanceTimersByTime(3000));
    expect(left().getAttribute('data-dimmed')).toBe('true');

    const layer = container.querySelector('.fill-touch') as HTMLElement;
    act(() => {
      fireEvent.pointerDown(layer);
      fireEvent.pointerUp(layer, { isPrimary: true });
    });
    expect(left().getAttribute('data-dimmed')).toBeNull();

    rerender(<FillBar {...baseProps({ playing: true, sheetOpen: true, sections })} />);
    act(() => vi.advanceTimersByTime(5000));
    expect(left().getAttribute('data-dimmed')).toBeNull();
  });

  it('keeps a 40-character name inside the name button without removing Exit or All settings', () => {
    const long = 'A'.repeat(40);
    const { container } = render(
      <FillBar {...baseProps({ sections: [{ id: 'own-1', title: long, start: 0, end: 10, own: true }] })} />,
    );

    expect(screen.getByRole('button', { name: 'Exit fill screen' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'All settings' })).toBeTruthy();
    expect(container.querySelector('.fill-now span')?.textContent).toBe(long);
  });
});

describe('YoutubePlayerScreen fullscreen section name', () => {
  const fill = () => fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));

  it('names the found section and advances with playback, without then or fill', async () => {
    const { player } = await setupScreen({ finding: makeTools(makeFound()) });
    fill();

    await waitFor(() => expect(nameShown()).toBe('Intro'));
    act(() => {
      player.t = 25;
    });
    await waitFor(() => expect(nameShown()).toBe('Verse 1'));
    act(() => {
      player.t = 120;
    });
    await waitFor(() => expect(nameShown()).toBe('Verse 2'));
    const left = document.querySelector('.fill-left') as HTMLElement;
    expect(left.textContent).not.toMatch(/Chorus|fill/);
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
    fill();

    // Before shift (video time 0..5), the split hasn't started yet.
    expect(nameShown()).toBe('Sections');
    act(() => {
      player.t = 10;
    });
    await waitFor(() => expect(nameShown()).toBe('Count'));
    act(() => {
      player.t = 26;
    });
    await waitFor(() => expect(nameShown()).toBe('Main groove'));
  });

  it('loops a section chosen from the list as its mark does, keeps it looping on a second tap, and Loop turns it off', async () => {
    const { player } = await setupScreen({
      finding: makeTools(makeFound()),
      song: { sections: [{ id: 'o1', name: 'Hard bit', range: { kind: 'time', startSec: 30, endSec: 36 }, bestCleanPercent: null, exerciseId: null, fromFile: false }] },
    });
    fill();
    const loop = screen.getByRole('button', { name: 'Loop' });
    fireEvent.click(screen.getByRole('button', { name: 'All sections' }));
    const list = screen.getByRole('group', { name: 'Sections' });
    fireEvent.click(within(list).getByRole('button', { name: /Hard bit/ }));
    expect(loop.getAttribute('aria-pressed')).toBe('true');
    expect(player.seek).toHaveBeenLastCalledWith(30);
    expect(screen.getByRole('slider', { name: 'Loop end B' }).getAttribute('aria-valuenow')).toBe('36');
    // The list stays open waiting for another tap; tapping the same section again keeps it looping.
    expect(screen.getByRole('group', { name: 'Sections' })).toBeTruthy();
    fireEvent.click(within(list).getByRole('button', { name: /Hard bit/ }));
    expect(loop.getAttribute('aria-pressed')).toBe('true');
    // The Loop button turns the loop off and ends the choice.
    fireEvent.click(loop);
    expect(loop.getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByRole('group', { name: 'Sections' })).toBeNull();
  });

  it('closes the list, not fullscreen, on Escape', async () => {
    await setupScreen({ finding: makeTools(makeFound()) });
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'All sections' }));
    fireEvent.keyDown(window.document.body, { key: 'Escape' });
    expect(screen.queryByRole('group', { name: 'Sections' })).toBeNull();
    expect(screen.getByRole('main').getAttribute('data-fill')).toBe('true');
  });

  it('keeps the name beside a split notice', async () => {
    const { player } = await setupScreen({ finding: makeTools(makeFound()) });
    fill();
    act(() => player.emitState({ blocked: true }));
    expect(document.querySelector('.fill-notice')?.textContent).toContain(
      'Your browser held back the sound. Press Play again.',
    );
    expect(nameShown()).toBe('Intro');
  });

  it('shows no name while waiting, without found sections, or without STEM', async () => {
    const cases = [makeTools(makeFound({ state: 'waiting' })), makeTools(makeFound({ state: 'none', run: null, list: [] })), undefined];
    for (const finding of cases) {
      await setupScreen({ finding });
      fill();
      expect(screen.queryByRole('button', { name: 'All sections' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Add section' })).toBeTruthy();
      cleanup();
    }
  });

  it('does not show a part that ended before 0:00', async () => {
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
    fill();
    await waitFor(() => expect(nameShown()).toBe('Verse'));
  });
});
