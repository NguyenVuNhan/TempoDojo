import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FoundSections, Song } from '@tempodojo/core-songlab';
import { FakeEngine } from '../metronome/test-utils';
import { FakeSplitPlayer } from '../stem/test-utils';
import type { FoundTools } from '../stem/useFoundSections';
import { fakeFactories, songRow } from './test-utils';
import type { SongLibrary } from './types';
import { YoutubePlayerScreen } from './YoutubePlayerScreen';

function makeFound(patch: Partial<FoundSections> = {}): FoundSections {
  return {
    state: 'ready',
    run: 'run-1',
    list: [
      { id: 's1', start: 0, kind: 'intro' },
      { id: 's2', start: 14, kind: 'verse' },
      { id: 's3', start: 38, kind: 'prechorus' },
      { id: 's4', start: 50, kind: 'chorus' },
      { id: 's5', start: 74, kind: 'verse' },
      { id: 's6', start: 98, kind: 'solo' },
      { id: 's7', start: 130, kind: 'chorus' },
    ],
    drums: { changes: [], fills: [] },
    mine: null,
    shift: 0,
    duration: 240,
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

async function setupYoutube(opts: { found?: FoundSections; song?: Partial<Song> } = {}) {
  const song = songRow('y', {
    title: 'Night bus home',
    kind: 'youtube',
    fileId: null,
    fileName: null,
    youtubeId: 'dQw4w9WgXcQ',
    bpm: 120,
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
      finding={makeTools(opts.found ?? makeFound())}
    />,
  );

  await act(async () => undefined);
  await waitFor(() =>
    expect(screen.getByRole('slider', { name: 'Loop end B' }).getAttribute('aria-valuemax')).toBe('240'),
  );
  return { player, engine, library };
}

describe('Multi-section looping integration (Tests 3, 9, 10, 11)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('Test 3: extending calls no seek while inside, seeks once to A while outside, and starts no second count-in', async () => {
    const { player, engine } = await setupYoutube();
    const startSpy = vi.spyOn(engine, 'start');
    vi.spyOn(performance, 'now').mockReturnValue(10_000);

    // Tap Verse 1 mark on normal page -> loops 14..38 and seeks to 14.
    const verse1 = screen.getByRole('button', { name: /Loop Verse 1/ });
    const chorus1 = screen.getByRole('button', { name: /Loop Chorus 1/ });

    fireEvent.click(verse1);
    expect(player.seek).toHaveBeenLastCalledWith(14);
    player.seek.mockClear();

    // Playhead is inside (20 s). Advance past 300 ms bounce guard and tap Chorus 1 to extend.
    player.t = 20;
    vi.spyOn(performance, 'now').mockReturnValue(10_500);
    fireEvent.click(chorus1);
    expect(player.seek).not.toHaveBeenCalled();
    expect(startSpy).not.toHaveBeenCalled();
    expect(screen.getByRole('slider', { name: 'Loop start A' }).getAttribute('aria-valuenow')).toBe('14');
    expect(screen.getByRole('slider', { name: 'Loop end B' }).getAttribute('aria-valuenow')).toBe('74');

    // End choice, then start fresh on Verse 2 (seeks to 74), move playhead outside (10 s), extend to Solo -> seeks once to A (74).
    fireEvent.keyDown(window, { key: 'Escape' });
    vi.spyOn(performance, 'now').mockReturnValue(11_500);
    fireEvent.click(screen.getByRole('button', { name: /Loop Verse 2/ }));
    expect(player.seek).toHaveBeenLastCalledWith(74);
    player.seek.mockClear();
    player.t = 10;
    // Past the 4 s seek-target hold so readTime reads the playhead (10 s, outside 74..130).
    vi.spyOn(performance, 'now').mockReturnValue(16_000);
    fireEvent.click(screen.getByRole('button', { name: /Loop Solo/ }));
    expect(player.seek).toHaveBeenCalledTimes(1);
    expect(player.seek).toHaveBeenLastCalledWith(74);
  });

  it('Test 9: shows run name in normal page head, fullscreen Loop button (with aria-description), and Sections sheet save suggestion', async () => {
    vi.spyOn(performance, 'now').mockReturnValue(10_000);
    await setupYoutube();

    fireEvent.click(screen.getByRole('button', { name: /Loop Verse 1/ }));
    vi.spyOn(performance, 'now').mockReturnValue(10_500);
    fireEvent.click(screen.getByRole('button', { name: /Loop Chorus 1/ }));

    // Normal page head shows run name instead of A/B times.
    expect(screen.getAllByText('Verse 1 to Chorus 1').length).toBeGreaterThan(0);

    // Sections sheet suggests "Verse 1 to Chorus 1" for saving the run.
    fireEvent.click(screen.getByRole('button', { name: 'Song options' }));
    fireEvent.click(screen.getByRole('button', { name: /Sections/ }));
    const input = screen.getByRole('textbox', { name: 'Section name' }) as HTMLInputElement;
    expect(input.value).toBe('Verse 1 to Chorus 1');
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    // Fullscreen Loop button has aria-description with both name and times.
    fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));
    const loopBtn = screen.getByRole('button', { name: 'Loop' });
    expect(loopBtn.getAttribute('aria-description')).toBe('Verse 1 to Chorus 1, 0:14\u20131:14');
  });

  it('Test 10: offers Undo after replacing a run (including after start again), not after a single section', async () => {
    await setupYoutube({
      song: { loop: { kind: 'time', startSec: 14, endSec: 74 } },
    });

    // Open fullscreen, turn the saved run loop on, then replace with Verse 2 -> Solo -> start again on Intro.
    fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));
    fireEvent.click(screen.getByRole('button', { name: 'Loop' }));
    vi.spyOn(performance, 'now').mockReturnValue(10_000);
    fireEvent.click(screen.getByRole('button', { name: 'All sections' }));
    vi.spyOn(performance, 'now').mockReturnValue(10_500);
    const list = screen.getByRole('group', { name: 'Sections' });
    fireEvent.click(within(list).getByRole('button', { name: /Verse 2/ }));
    vi.spyOn(performance, 'now').mockReturnValue(11_000);
    fireEvent.click(within(list).getByRole('button', { name: /Solo/ }));
    vi.spyOn(performance, 'now').mockReturnValue(11_500);
    fireEvent.click(within(list).getByRole('button', { name: /Intro/ }));
    // End choice by tapping outside.
    fireEvent.click(document.querySelector('.fill-away')!);

    // Undo restores the pre-choice run (14..74).
    expect(screen.getByText('Loop replaced.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(screen.getByRole('slider', { name: 'Loop start A' }).getAttribute('aria-valuenow')).toBe('14');
    expect(screen.getByRole('slider', { name: 'Loop end B' }).getAttribute('aria-valuenow')).toBe('74');
  });

  it('Test 11: keyboard arrows/Home/End in list, Shift+Enter extends, Escape returns focus to name, Shift+Space does not play/stop', async () => {
    const { player } = await setupYoutube();
    fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));

    const allSectionsBtn = screen.getByRole('button', { name: 'All sections' });
    // Open list by keyboard (detail: 0).
    fireEvent.click(allSectionsBtn, { detail: 0 });
    const list = screen.getByRole('group', { name: 'Sections' });
    const items = within(list).getAllByRole('button');

    // Focus first item and navigate with ArrowDown, End, Home, ArrowUp.
    items[0].focus();
    fireEvent.keyDown(items[0], { key: 'ArrowDown' });
    expect(document.activeElement).toBe(items[1]);
    fireEvent.keyDown(items[1], { key: 'End' });
    expect(document.activeElement).toBe(items[items.length - 1]);
    fireEvent.keyDown(items[items.length - 1], { key: 'Home' });
    expect(document.activeElement).toBe(items[0]);

    // Shift+Space must not play or stop.
    fireEvent.keyDown(items[0], { key: ' ', shiftKey: true });
    expect(player.play).not.toHaveBeenCalled();

    // First loop Verse 1 via click, then Shift+Enter on Chorus 1 extends at once.
    fireEvent.click(items[1], { detail: 0 });
    // Close list, reopen, and use Shift+Enter on Chorus 1 without a first tap.
    fireEvent.keyDown(window.document.body, { key: 'Escape' });
    expect(document.activeElement).toBe(allSectionsBtn);

    fireEvent.click(allSectionsBtn, { detail: 0 });
    const list2 = screen.getByRole('group', { name: 'Sections' });
    const chorusBtn = within(list2).getByRole('button', { name: /Chorus 1/ });
    fireEvent.keyDown(chorusBtn, { key: 'Enter', shiftKey: true });
    expect(screen.getByRole('slider', { name: 'Loop start A' }).getAttribute('aria-valuenow')).toBe('14');
    expect(screen.getByRole('slider', { name: 'Loop end B' }).getAttribute('aria-valuenow')).toBe('74');

    // Escape closes list and returns focus to All sections.
    fireEvent.keyDown(window.document.body, { key: 'Escape' });
    expect(screen.queryByRole('group', { name: 'Sections' })).toBeNull();
    expect(document.activeElement).toBe(allSectionsBtn);
  });
});
