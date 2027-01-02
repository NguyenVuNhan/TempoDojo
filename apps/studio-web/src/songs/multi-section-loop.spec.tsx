import { act, fireEvent, render, screen, within } from '@testing-library/react';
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

async function setupYoutube(opts: { found?: FoundSections; song?: Partial<Song>; withSplit?: boolean } = {}) {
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
      split={opts.withSplit === false ? undefined : split}
      finding={makeTools(opts.found ?? makeFound())}
    />,
  );

  // Flush microtasks + one poll interval deterministically under fake or real timers.
  await act(async () => {
    vi.advanceTimersByTime?.(20);
  });
  expect(screen.getByRole('slider', { name: 'Loop end B' }).getAttribute('aria-valuemax')).toBe('240');
  return { player, engine, library };
}

function describedByText(el: HTMLElement): string {
  const ids = (el.getAttribute('aria-describedby') ?? '').trim().split(/\s+/).filter(Boolean);
  return ids
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ')
    .trim();
}

describe('Multi-section looping integration (Tests 3, 9, 10, 11 + Review A regressions)', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.each(['switch', 'slider', 'keyboard'])('ends the choice on metronome %s input without changing the loop', async (input) => {
    vi.useFakeTimers();
    await setupYoutube();
    fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));
    fireEvent.click(screen.getByRole('button', { name: 'All sections' }));
    await act(async () => vi.advanceTimersByTime(400));
    const list = screen.getByRole('group', { name: 'Sections' });
    for (const name of [/Verse 1/, /Chorus 1/]) {
      fireEvent.click(within(list).getByRole('button', { name }), { detail: 1 });
      await act(async () => vi.advanceTimersByTime(400));
    }
    expect(list.isConnected).toBe(true);
    const volume = screen.getByRole('slider', { name: 'Click volume' });
    if (input === 'switch') fireEvent.click(screen.getByRole('switch', { name: 'Click' }));
    else if (input === 'slider') fireEvent.pointerDown(volume, { button: 0, pointerId: 1 });
    else fireEvent.keyDown(volume, { key: 'ArrowRight' });
    expect(list.isConnected).toBe(false);
    if (input === 'slider') fireEvent.pointerUp(volume, { pointerId: 1 });
    if (input === 'keyboard') fireEvent.keyUp(volume, { key: 'ArrowRight' });
    expect(screen.getByRole('slider', { name: 'Loop start A' }).getAttribute('aria-valuenow')).toBe('14');
    expect(screen.getByRole('slider', { name: 'Loop end B' }).getAttribute('aria-valuenow')).toBe('74');
  });

  it('yields to an overlapping section list and returns when the list fits or closes', async () => {
    vi.useFakeTimers();
    await setupYoutube();
    fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));
    const group = document.querySelector<HTMLElement>('.fill-metronome')!;
    let left = 250;
    const original = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this === group) return new DOMRect(left, 14, 220, 48);
      if (this.matches('.fill-list')) return new DOMRect(16, 14, 292, 340);
      return original.call(this);
    });
    fireEvent.click(screen.getByRole('button', { name: 'All sections' }));
    expect(group.style.visibility).toBe('hidden');
    fireEvent.click(document.querySelector('.fill-away')!);
    expect(group.style.visibility).toBe('');
    left = 340;
    fireEvent.click(screen.getByRole('button', { name: 'All sections' }));
    expect(group.style.visibility).toBe('');
  });

  it('Test 3: extending calls no seek while inside, seeks once to A while outside, and neither starts nor stops an active count-in', async () => {
    vi.useFakeTimers({ now: 10_000 });
    const { player, engine } = await setupYoutube();
    const startSpy = vi.spyOn(engine, 'start');
    const stopSpy = vi.spyOn(engine, 'stop');

    // Enable count-in in Song options, then close.
    fireEvent.click(screen.getByRole('button', { name: 'Song options' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Count-in' }));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    // Tap Verse 1 mark on normal page -> loops 14..38 and seeks to 14.
    const verse1 = screen.getByRole('button', { name: /Loop Verse 1/ });
    const chorus1 = screen.getByRole('button', { name: /Loop Chorus 1/ });

    fireEvent.click(verse1, { detail: 1 });
    expect(player.seek).toHaveBeenLastCalledWith(14);
    player.seek.mockClear();

    // Start playing through Verse 1 so a pass completes and starts an active count-in.
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    for (let t = 14; t <= 38.2; t += 2) {
      player.t = t;
      await act(async () => vi.advanceTimersByTime(20));
    }
    player.t = 38.2;
    await act(async () => vi.advanceTimersByTime(20));
    expect(startSpy).toHaveBeenCalledTimes(1);
    startSpy.mockClear();
    stopSpy.mockClear();
    player.seek.mockClear();

    // Start a choice on Verse 1 (already looping single -> no seek), advance past 300 ms bounce guard,
    // and extend to Chorus 1 while playhead is inside (20 s) during the active count-in.
    player.t = 20;
    fireEvent.click(verse1, { detail: 1 });
    await act(async () => vi.advanceTimersByTime(400));
    fireEvent.click(chorus1, { detail: 1 });
    expect(player.seek).not.toHaveBeenCalled();
    expect(startSpy).not.toHaveBeenCalled();
    expect(stopSpy).not.toHaveBeenCalled();
    expect(screen.getByRole('slider', { name: 'Loop start A' }).getAttribute('aria-valuenow')).toBe('14');
    expect(screen.getByRole('slider', { name: 'Loop end B' }).getAttribute('aria-valuenow')).toBe('74');

    // End choice, start fresh on Verse 2 (seeks to 74), let poll see arrival at 74 so requested clears,
    // move playhead outside (10 s), advance 400 ms (still inside 4 s choice window), extend to Solo -> seeks once to A (74).
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: /Loop Verse 2/ }), { detail: 1 });
    expect(player.seek).toHaveBeenLastCalledWith(74);
    player.seek.mockClear();
    // Arrival at 74 clears requested target without advancing past the 4 s timer.
    player.t = 74;
    await act(async () => vi.advanceTimersByTime(20));
    player.t = 10;
    await act(async () => vi.advanceTimersByTime(400));
    fireEvent.click(screen.getByRole('button', { name: /Loop Solo/ }), { detail: 1 });
    expect(player.seek).toHaveBeenCalledTimes(1);
    expect(player.seek).toHaveBeenLastCalledWith(74);
  });

  it('Test 9 & A7: shows run name in normal page head, Sections sheet save suggestion, and exposes name + times via aria-describedby even when only times fit', async () => {
    vi.useFakeTimers({ now: 10_000 });
    await setupYoutube();

    fireEvent.click(screen.getByRole('button', { name: /Loop Verse 1/ }), { detail: 1 });
    await act(async () => vi.advanceTimersByTime(400));
    fireEvent.click(screen.getByRole('button', { name: /Loop Chorus 1/ }), { detail: 1 });

    // Normal page head (not only tooltip) shows run name instead of A/B times.
    const head = document.querySelector('.song-head') as HTMLElement;
    expect(within(head).getByText('Verse 1 to Chorus 1')).toBeTruthy();

    // Sections sheet suggests "Verse 1 to Chorus 1" for saving the run.
    fireEvent.click(screen.getByRole('button', { name: 'Song options' }));
    fireEvent.click(screen.getByRole('button', { name: /Sections/ }));
    const input = screen.getByRole('textbox', { name: 'Section name' }) as HTMLInputElement;
    expect(input.value).toBe('Verse 1 to Chorus 1');
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    // Fullscreen Loop button exposes BOTH name and times via aria-describedby (no conflicting aria-description).
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });
    fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));
    let loopBtn = screen.getByRole('button', { name: 'Loop' });
    expect(loopBtn.getAttribute('aria-description')).toBeNull();
    expect(describedByText(loopBtn)).toBe('Verse 1 to Chorus 1, 0:14\u20131:14');

    // Narrow landscape viewport where only times fit visually: aria-describedby still exposes both name and times.
    fireEvent.click(screen.getByRole('button', { name: 'Exit fill screen' }));
    Object.defineProperty(window, 'innerWidth', { value: 500, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 400, configurable: true });
    fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));
    loopBtn = screen.getByRole('button', { name: 'Loop' });
    expect(loopBtn.textContent).toBe('0:14\u20131:14');
    expect(loopBtn.getAttribute('aria-description')).toBeNull();
    expect(describedByText(loopBtn)).toBe('Verse 1 to Chorus 1, 0:14\u20131:14');
  });

  it('Test 10: offers Undo after replacing a run (including after start again), not after a single section', async () => {
    vi.useFakeTimers({ now: 10_000 });
    await setupYoutube({
      song: { loop: { kind: 'time', startSec: 14, endSec: 74 } },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));
    fireEvent.click(screen.getByRole('button', { name: 'Loop' }));
    fireEvent.click(screen.getByRole('button', { name: 'All sections' }));
    await act(async () => vi.advanceTimersByTime(400));
    const list = screen.getByRole('group', { name: 'Sections' });
    fireEvent.click(within(list).getByRole('button', { name: /Verse 2/ }), { detail: 1 });
    await act(async () => vi.advanceTimersByTime(400));
    fireEvent.click(within(list).getByRole('button', { name: /Solo/ }), { detail: 1 });
    await act(async () => vi.advanceTimersByTime(400));
    fireEvent.click(within(list).getByRole('button', { name: /Intro/ }), { detail: 1 });
    fireEvent.click(document.querySelector('.fill-away')!);

    expect(screen.getByText('Loop replaced.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(screen.getByRole('slider', { name: 'Loop start A' }).getAttribute('aria-valuenow')).toBe('14');
    expect(screen.getByRole('slider', { name: 'Loop end B' }).getAttribute('aria-valuenow')).toBe('74');
  });

  it('Test 11 & A1: keyboard arrows/Enter inside fullscreen list and Sections sheet do not end the choice when focus moves between rows', async () => {
    vi.useFakeTimers({ now: 10_000 });
    const { player } = await setupYoutube();
    fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));

    const allSectionsBtn = screen.getByRole('button', { name: 'All sections' });
    fireEvent.click(allSectionsBtn, { detail: 0 });
    const list = screen.getByRole('group', { name: 'Sections' });
    const items = within(list).getAllByRole('button');

    // Open by keyboard, ArrowDown to Verse 1, Enter (click detail 0), then ArrowDown to Pre-chorus 1:
    // list MUST remain open and choice MUST remain active so Enter on Chorus 1 extends!
    items[0].focus();
    fireEvent.keyDown(items[0], { key: 'ArrowDown' });
    expect(document.activeElement).toBe(items[1]);
    fireEvent.click(items[1], { detail: 0 });
    fireEvent.keyDown(items[1], { key: 'ArrowDown' });
    // Flush deferred focusout timer from hidden SectionStrip (the A1 defect).
    await act(async () => vi.advanceTimersByTime(20));
    expect(screen.queryByRole('group', { name: 'Sections' })).not.toBeNull();
    expect(document.activeElement).toBe(items[2]);

    fireEvent.keyDown(items[2], { key: 'ArrowDown' });
    await act(async () => vi.advanceTimersByTime(20));
    expect(document.activeElement).toBe(items[3]);
    fireEvent.click(items[3], { detail: 0 });
    expect(screen.getByRole('slider', { name: 'Loop start A' }).getAttribute('aria-valuenow')).toBe('14');
    expect(screen.getByRole('slider', { name: 'Loop end B' }).getAttribute('aria-valuenow')).toBe('74');

    // Home/End + Shift+Space does not play/stop.
    fireEvent.keyDown(items[3], { key: 'End' });
    expect(document.activeElement).toBe(items[items.length - 1]);
    fireEvent.keyDown(items[items.length - 1], { key: 'Home' });
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(items[0], { key: ' ', shiftKey: true });
    expect(player.play).not.toHaveBeenCalled();

    // Escape closes list and returns focus to All sections.
    fireEvent.keyDown(window.document.body, { key: 'Escape' });
    expect(screen.queryByRole('group', { name: 'Sections' })).toBeNull();
    expect(document.activeElement).toBe(allSectionsBtn);

    // Shift+Enter without a first tap extends the running loop at once.
    fireEvent.click(allSectionsBtn, { detail: 0 });
    const list2 = screen.getByRole('group', { name: 'Sections' });
    const verse2Btn = within(list2).getByRole('button', { name: /Verse 2/ });
    fireEvent.keyDown(verse2Btn, { key: 'Enter', shiftKey: true });
    expect(screen.getByRole('slider', { name: 'Loop start A' }).getAttribute('aria-valuenow')).toBe('14');
    expect(screen.getByRole('slider', { name: 'Loop end B' }).getAttribute('aria-valuenow')).toBe('98');
    fireEvent.keyDown(window.document.body, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: 'Exit fill screen' }));

    // A1 in Sections sheet: Enter on Verse 1, focus moves to Chorus 1 inside sheet, Enter extends!
    fireEvent.click(screen.getByRole('button', { name: 'Song options' }));
    fireEvent.click(screen.getByRole('button', { name: /Sections/ }));
    const dialog = screen.getByRole('dialog', { name: 'Sections' });
    const sheetVerse1 = within(dialog).getByRole('button', { name: 'Loop Verse 1' });
    const sheetChorus1 = within(dialog).getByRole('button', { name: 'Loop Chorus 1' });
    sheetVerse1.focus();
    fireEvent.click(sheetVerse1, { detail: 0 });
    sheetChorus1.focus();
    await act(async () => vi.advanceTimersByTime(20));
    fireEvent.click(sheetChorus1, { detail: 0 });
    expect(screen.getByRole('slider', { name: 'Loop start A' }).getAttribute('aria-valuenow')).toBe('14');
    expect(screen.getByRole('slider', { name: 'Loop end B' }).getAttribute('aria-valuenow')).toBe('74');
  });

  it('A2: small scroll steps in FillSections add up to reset the 4 s timer', async () => {
    vi.useFakeTimers({ now: 10_000 });
    await setupYoutube();
    fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));
    fireEvent.click(screen.getByRole('button', { name: 'All sections' }));
    await act(async () => vi.advanceTimersByTime(400));

    const list = screen.getByRole('group', { name: 'Sections' });
    const scrollEl = list.querySelector('.fill-list-scroll') as HTMLDivElement;
    fireEvent.click(within(list).getByRole('button', { name: /Verse 1/ }), { detail: 1 });

    // Wait 3 s, then scroll in 2 px steps (0 -> 2 -> 4 -> 6): cumulative 6 px > 2 px must restart the 4 s wait!
    await act(async () => vi.advanceTimersByTime(3000));
    for (const top of [2, 4, 6]) {
      scrollEl.scrollTop = top;
      fireEvent.scroll(scrollEl);
    }
    // 2 s later (5 s since tap, 2 s since small scroll): list must still be open!
    await act(async () => vi.advanceTimersByTime(2000));
    expect(screen.queryByRole('group', { name: 'Sections' })).not.toBeNull();
  });

  it('A5: Play, closing Sections sheet, or opening Song options -> Sections ends the active choice so the next tap starts fresh', async () => {
    vi.useFakeTimers({ now: 10_000 });
    await setupYoutube();

    // 1. Tap Verse 1 -> Play -> tap Verse 2 within 4 s -> loops Verse 2 alone (74..98), not 14..98.
    fireEvent.click(screen.getByRole('button', { name: /Loop Verse 1/ }), { detail: 1 });
    await act(async () => vi.advanceTimersByTime(400));
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    await act(async () => vi.advanceTimersByTime(400));
    fireEvent.click(screen.getByRole('button', { name: /Loop Verse 2/ }), { detail: 1 });
    expect(screen.getByRole('slider', { name: 'Loop start A' }).getAttribute('aria-valuenow')).toBe('74');
    expect(screen.getByRole('slider', { name: 'Loop end B' }).getAttribute('aria-valuenow')).toBe('98');

    // 2. Tap Verse 1 in Sections sheet -> Done -> tap Verse 2 on normal page within 4 s -> loops Verse 2 alone.
    fireEvent.click(screen.getByRole('button', { name: 'Song options' }));
    fireEvent.click(screen.getByRole('button', { name: /Sections/ }));
    const dialog1 = screen.getByRole('dialog', { name: 'Sections' });
    fireEvent.click(within(dialog1).getByRole('button', { name: 'Loop Verse 1' }), { detail: 1 });
    await act(async () => vi.advanceTimersByTime(400));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await act(async () => vi.advanceTimersByTime(400));
    fireEvent.click(screen.getByRole('button', { name: /Loop Verse 2/ }), { detail: 1 });
    expect(screen.getByRole('slider', { name: 'Loop start A' }).getAttribute('aria-valuenow')).toBe('74');
    expect(screen.getByRole('slider', { name: 'Loop end B' }).getAttribute('aria-valuenow')).toBe('98');

    // 3. Tap Intro on normal page -> Song options -> Sections -> tap Chorus 1 -> loops Chorus 1 alone (50..74), not 0..74.
    fireEvent.click(screen.getByRole('button', { name: /Loop Intro/ }), { detail: 1 });
    await act(async () => vi.advanceTimersByTime(400));
    fireEvent.click(screen.getByRole('button', { name: 'Song options' }));
    fireEvent.click(screen.getByRole('button', { name: /Sections/ }));
    const dialog2 = screen.getByRole('dialog', { name: 'Sections' });
    fireEvent.click(within(dialog2).getByRole('button', { name: 'Loop Chorus 1' }), { detail: 1 });
    expect(screen.getByRole('slider', { name: 'Loop start A' }).getAttribute('aria-valuenow')).toBe('50');
    expect(screen.getByRole('slider', { name: 'Loop end B' }).getAttribute('aria-valuenow')).toBe('74');
  });

  it.each([
    { withSplit: true, activation: 'click' },
    { withSplit: false, activation: 'Enter' },
  ])('ends the choice on opening Rename via $activation even when the title stays unchanged', async ({ withSplit, activation }) => {
    vi.useFakeTimers({ now: 10_000 });
    const { library } = await setupYoutube({ withSplit });
    fireEvent.click(screen.getByRole('button', { name: /Loop Verse 1/ }), { detail: 1 });
    await act(async () => vi.advanceTimersByTime(350));

    const rename = screen.getByRole('button', { name: 'Rename Night bus home' });
    rename.focus();
    fireEvent.click(rename, { detail: activation === 'Enter' ? 0 : 1 });
    const dialog = screen.getByRole('dialog', { name: 'Rename song' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(library.rename).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /Loop Verse 2/ }), { detail: 1 });
    expect(screen.getByRole('slider', { name: 'Loop start A' }).getAttribute('aria-valuenow')).toBe('74');
    expect(screen.getByRole('slider', { name: 'Loop end B' }).getAttribute('aria-valuenow')).toBe('98');
  });

  it('adds times to repeated own mark names and retains the existing names for other marks', async () => {
    vi.useFakeTimers();
    await setupYoutube({
      song: {
        sections: [
          { id: 'a', name: 'Verse 1', startSec: 20, endSec: 30 },
          { id: 'b', name: 'Verse 1', startSec: 60, endSec: 70 },
          { id: 'c', name: 'Intro', startSec: 5, endSec: 10 },
        ].map(({ id, name, startSec, endSec }) => ({
          id, name, range: { kind: 'time', startSec, endSec },
          bestCleanPercent: null, exerciseId: null, fromFile: false,
        })),
      },
    });

    const own = within(screen.getByRole('group', { name: 'My sections' }));
    expect(own.getAllByRole('button').map((button) => button.getAttribute('aria-label')).sort()).toEqual([
      'Loop Intro',
      'Loop Verse 1, 0:20 to 0:30',
      'Loop Verse 1, 1:00 to 1:10',
    ]);
    const found = within(screen.getByRole('group', { name: 'Sections of the song' }));
    expect(found.getByRole('button', { name: 'Loop Verse 1, 0:14 to 0:38' })).toBeTruthy();
    expect(found.getByRole('button', { name: 'Loop Intro, 0:00 to 0:14' })).toBeTruthy();
  });

  it('A6: Stop loop in the section popover turns the loop off, while tapping the mark itself still keeps it looping', async () => {
    vi.useFakeTimers({ now: 10_000 });
    await setupYoutube();
    const verse1 = screen.getByRole('button', { name: /Loop Verse 1/ });
    const loopCheckbox = () => screen.getByRole('checkbox', { name: 'Loop' }) as HTMLInputElement;

    // Tap Verse 1 -> looping. Tap again -> still looping.
    fireEvent.click(verse1, { detail: 1 });
    expect(loopCheckbox().checked).toBe(true);
    await act(async () => vi.advanceTimersByTime(400));
    fireEvent.click(verse1, { detail: 1 });
    expect(loopCheckbox().checked).toBe(true);

    // Open popover with ArrowDown and press Stop loop -> loop turns OFF.
    fireEvent.keyDown(verse1, { key: 'ArrowDown' });
    const popover = screen.getByRole('dialog', { name: 'Verse 1' });
    fireEvent.click(within(popover).getByRole('button', { name: 'Stop loop' }));
    expect(loopCheckbox().checked).toBe(false);
    expect(verse1.getAttribute('aria-pressed')).toBe('false');
  });

  it('A8: Sections sheet uses aria-pressed for loop membership, aria-current only for playing section, and includes time when own and found share a title', async () => {
    vi.useFakeTimers({ now: 10_000 });
    const { player } = await setupYoutube({
      song: {
        sections: [
          {
            id: 'own-dup',
            name: 'Verse 1',
            range: { kind: 'time', startSec: 20, endSec: 30 },
            bestCleanPercent: null,
            exerciseId: null,
            fromFile: false,
          },
        ],
      },
    });
    // Put playback inside Verse 1 (22 s -> found Verse 1 is 14..38, own Verse 1 is 20..30; found wins for sectionNow).
    player.t = 22;
    await act(async () => vi.advanceTimersByTime(20));

    fireEvent.click(screen.getByRole('button', { name: 'Song options' }));
    fireEvent.click(screen.getByRole('button', { name: /Sections/ }));
    const dialog = screen.getByRole('dialog', { name: 'Sections' });

    // Own and found "Verse 1" are distinguished by their times in their accessible names.
    const foundVerse1 = within(dialog).getByRole('button', { name: 'Loop Verse 1, 0:14\u20130:38' });
    const ownVerse1 = within(dialog).getByRole('button', { name: 'Loop Verse 1, 0:20\u20130:30' });
    const introBtn = within(dialog).getByRole('button', { name: 'Loop Intro' });
    const chorusBtn = within(dialog).getByRole('button', { name: 'Loop Chorus 1' });

    // Loop Intro through Chorus 1.
    fireEvent.click(introBtn, { detail: 1 });
    await act(async () => vi.advanceTimersByTime(400));
    fireEvent.click(chorusBtn, { detail: 1 });

    // Move playback inside Verse 1 (22 s -> found Verse 1 is 14..38, own Verse 1 is 20..30; found wins for sectionNow).
    player.t = 22;
    await act(async () => vi.advanceTimersByTime(20));

    // All looped rows have aria-pressed="true".
    expect(introBtn.getAttribute('aria-pressed')).toBe('true');
    expect(foundVerse1.getAttribute('aria-pressed')).toBe('true');
    expect(ownVerse1.getAttribute('aria-pressed')).toBe('true');
    expect(chorusBtn.getAttribute('aria-pressed')).toBe('true');

    // Only the section currently playing (found Verse 1 at 22 s) has aria-current="true".
    expect(foundVerse1.getAttribute('aria-current')).toBe('true');
    expect(introBtn.getAttribute('aria-current')).toBeNull();
    expect(ownVerse1.getAttribute('aria-current')).toBeNull();
    expect(chorusBtn.getAttribute('aria-current')).toBeNull();
  });

  it('May-wait: Space still toggles playback on a mouse-focused button after a tempo nudge with ArrowUp', async () => {
    vi.useFakeTimers({ now: 10_000 });
    const { player } = await setupYoutube();
    const speedBtn = screen.getByRole('button', { name: /^Speed/ });

    // Mouse-focus Speed button, then nudge tempo with ArrowUp, then press Space.
    fireEvent.pointerDown(speedBtn);
    speedBtn.focus();
    fireEvent.keyDown(speedBtn, { key: 'ArrowUp' });
    fireEvent.keyDown(speedBtn, { key: ' ' });
    expect(player.play).toHaveBeenCalledTimes(1);
  });

  it('B2 integration: plain PageUp/PageDown on a focused bracket toggles playback for the pedal, while Shift+PageUp steps borders without toggling playback', async () => {
    vi.useFakeTimers({ now: 10_000 });
    const { player } = await setupYoutube({
      song: { loop: { kind: 'time', startSec: 5, endSec: 60 } },
    });
    const bracketA = screen.getByRole('slider', { name: 'Loop start A' });
    bracketA.focus();

    // Plain PageUp reaches useKeyboardTransport and starts playback without moving bracket A.
    fireEvent.keyDown(bracketA, { key: 'PageUp' });
    expect(player.play).toHaveBeenCalledTimes(1);
    expect(bracketA.getAttribute('aria-valuenow')).toBe('5');

    // Shift+PageUp steps bracket A to the next section start (Verse 1 at 14 s) without toggling playback.
    player.play.mockClear();
    player.pause.mockClear();
    fireEvent.keyDown(bracketA, { key: 'PageUp', shiftKey: true });
    expect(bracketA.getAttribute('aria-valuenow')).toBe('14');
    expect(player.play).not.toHaveBeenCalled();
    expect(player.pause).not.toHaveBeenCalled();
  });
});
