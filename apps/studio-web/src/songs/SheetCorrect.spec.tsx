import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Hit } from '@tempodojo/core-drumsheet';
import type { SheetView } from '@tempodojo/notation';
import type { SheetRepository, StoredSheet } from '@tempodojo/storage';
import { FakeEngine } from '../metronome/test-utils';
import { FakeSplitPlayer, fakeStem } from '../stem/test-utils';
import { useDrumSheet } from '../stem/useDrumSheet';
import { fakeFactories, songRow } from './test-utils';
import { YoutubePlayerScreen } from './YoutubePlayerScreen';

// These walk through whole corrections by role, which takes seconds on a busy PC.
vi.setConfig({ testTimeout: 20_000 });

const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;
const click = (name: string | RegExp) => fireEvent.click(button(name));
const tick = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const pressed = (name: string) => button(name).getAttribute('aria-pressed') === 'true';
const reset = "Back to STEM's draft";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// Use the real offline mark and undo paths. Split time 0 is video time 3.
async function setup(hits: Hit[] = [], { pickup = false, loop = false, drums = false, strict = false, percent = 100 } = {}) {
  const song = songRow('local', {
    kind: 'youtube', youtubeId: 'dQw4w9WgXcQ', stem: { id: 'split', drums, ready: true },
    bpm: 120, lastPercent: percent, loop: { kind: 'time', startSec: 5, endSec: 7 },
    trainer: { startPercent: 50, targetPercent: 100, stepPercent: 25, everyPasses: 1 },
    mix: { levels: { drums: 0, guitar: 75 }, click: false, clickLevel: 50 },
  });
  const library = {
    loaded: true, songs: [song], rename: vi.fn(), update: vi.fn(), touch: vi.fn(), remove: vi.fn(),
    file: vi.fn(), importFile: vi.fn(), addYoutube: vi.fn(),
  };
  const stem = fakeStem({ access: { kind: 'off' } });
  let row: StoredSheet | undefined = {
    songId: song.id, duration: 8, unsent: [],
    beats: Array.from({ length: 16 }, (_, i) => [i / 2, i % 4 === (pickup ? 1 : 0) ? 1 : 0]),
    answer: { state: 'ready', run: 'a', marksAt: 0, hits, marks: [], doubt: null },
  };
  const sheets: SheetRepository = {
    get: async () => row,
    all: async () => row ? [row] : [],
    async update(_, change) { row = change(row); },
  };
  const player = new FakeSplitPlayer();
  player.t = 3;
  player.length = 11;
  const split = {
    open: () => player, shift: 3, drums, onNormal: vi.fn(), onDrums: vi.fn(), onLost: vi.fn(), onEnterCode: vi.fn(),
  };
  const view = {
    show: vi.fn(), follow: vi.fn(), setLoop: vi.fn(), setLayout: vi.fn(), setBar: vi.fn(),
    onTap: vi.fn<SheetView['onTap']>(() => vi.fn()), destroy: vi.fn(),
  };
  const players = {
    ...fakeFactories().factories,
    async sheet(el: HTMLElement) {
      el.append(document.createElement('canvas'));
      return { ...view, destroy: () => { view.destroy(); el.replaceChildren(); } };
    },
  };
  const engine = new FakeEngine();
  const onTransport = vi.fn();
  const onBack = vi.fn();
  function Page() {
    const tools = useDrumSheet(song, stem, null, false, sheets);
    return (
      <YoutubePlayerScreen
        song={song} library={library} players={players} engine={engine} exercises={[]} onBack={onBack}
        onOpenExercise={vi.fn()} onTransport={onTransport} split={split} tools={tools}
      />
    );
  }
  const page = render(<Page />, { reactStrictMode: strict });
  await tick(250);
  if (loop) fireEvent.click(screen.getByRole('checkbox', { name: 'Loop' }));
  click('Sheet');
  await tick();
  click('Correct');
  return { ...page, player, view, split, library, onTransport, marks: () => row?.unsent ?? [] };
}

it('keeps the visible score when a late Strict Mode view clears its drawing area', async () => {
  const { view } = await setup([], { strict: true });
  expect(view.destroy).toHaveBeenCalledOnce();
  expect(document.querySelectorAll('.gp-score canvas')).toHaveLength(1);
});

it('opens the playing beat from the precise clock and keeps sheet taps inside the editor', async () => {
  const { player, view } = await setup();
  click('Done');
  click('Play');
  player.t = 6.52;
  click('Correct');
  expect(view.setBar).toHaveBeenLastCalledWith({ bar: 1, beat: 3 });
  expect(document.activeElement).toBe(button('Done'));
  act(() => view.onTap.mock.calls[0][0](2.5));
  expect(view.setBar).toHaveBeenLastCalledWith({ bar: 1, beat: 1 });
  expect(player.time()).toBe(6.52);
});

it('adds and removes a note immediately offline, and undoes each tap', async () => {
  const { marks, view } = await setup();
  expect(button('Undo').disabled).toBe(true);
  click('Beat 2');
  expect(view.setBar).toHaveBeenLastCalledWith({ bar: 0, beat: 1 });
  click('Snare, 2 and');
  expect(pressed('Snare, 2 and')).toBe(true);
  click('Snare, 2 and');
  expect(pressed('Snare, 2 and')).toBe(false);
  expect(marks()).toMatchObject([
    { say: 'is', t: 0.75, kind: 'snare', bar: [0, 2] },
    { say: 'not', t: 0.75, kind: 'snare', bar: [0, 2] },
  ]);
  click('Undo');
  expect(pressed('Snare, 2 and')).toBe(true);
  click('Undo');
  expect(pressed('Snare, 2 and')).toBe(false);
  expect(button('Undo').disabled).toBe(true);
});

it('confirms and removes a late grey hit at its own time, with the drum family', async () => {
  const { marks } = await setup([[0.06, 'tom.high', 1, 0.3]]);
  expect(button('Beat 1, 1 unsure').textContent).toContain('•');
  expect(button('Tom, 1, unsure').textContent).toBe('?');
  click('Tom, 1, unsure');
  expect(pressed('Tom, 1')).toBe(true);
  click('Tom, 1');
  expect(pressed('Tom, 1')).toBe(false);
  expect(marks()).toMatchObject([
    { say: 'is', kind: 'tom', t: 0.06 },
    { say: 'not', kind: 'tom', t: 0.06 },
  ]);
  click('Undo');
  expect(pressed('Tom, 1')).toBe(true);
  click('Undo');
  expect(pressed('Tom, 1, unsure')).toBe(true);
});

it('uses indexes for a pickup, bounds the arrows and can approve a bar with no notes', async () => {
  const { marks, view } = await setup([], { pickup: true });
  expect(document.querySelector('.correct-bar strong')?.textContent).toBe('Bar 0');
  expect(button('Previous bar').disabled).toBe(true);
  expect(view.setBar).toHaveBeenLastCalledWith({ bar: 0, beat: 0 });
  click('Bar is right');
  expect(marks()[0]).toMatchObject({ say: 'right', notes: [], bar: [0, 0.5] });
  expect(screen.getByText('No grey notes left.')).toBeTruthy();
  click('Undo');
  expect(marks()[1]).toMatchObject({ say: 'undo', of: marks()[0].id });
  for (let i = 0; i < 4; i++) click('Next bar');
  expect(button('Next bar').disabled).toBe(true);
  click('Previous bar');
  expect(view.setBar).toHaveBeenLastCalledWith({ bar: 3, beat: 0 });
});

it('keeps early hits and details in right, skips white bars, wraps and reports the last grey note', async () => {
  const { marks, view } = await setup([
    [0, 'kick', 1, 0.3], [1.98, 'cymbal.ride', 1, 0.1], [2.5, 'hihat.open', 1, 1], [7, 'snare', 1, 0.2],
  ]);
  click('Next bar');
  click('Bar is right');
  expect(marks()[0]).toMatchObject({ say: 'right', bar: [2, 4], notes: [[1.98, 'cymbal.ride'], [2.5, 'hihat.open']] });
  expect(view.setBar).toHaveBeenLastCalledWith({ bar: 3, beat: 2 });
  click('Bar is right');
  expect(view.setBar).toHaveBeenLastCalledWith({ bar: 0, beat: 0 });
  click('Bar is right');
  expect(screen.getByText('No grey notes left.')).toBeTruthy();
  expect(pressed('Kick, 1')).toBe(true);
  click('Undo');
  expect(pressed('Kick, 1, unsure')).toBe(true);
});

it.each([3, 6, 8])('offers %i places without saving a division and undoes a new note', async division => {
  const { marks } = await setup();
  for (const count of [4, 6, 8]) {
    if (count === division) break;
    click(`Notes ${count}`);
  }
  expect(button(`Notes ${division}`)).toBeTruthy();
  expect(marks()).toEqual([]);
  const row = screen.getAllByRole('button', { name: /^Kick,/ });
  expect(row).toHaveLength(division);
  fireEvent.click(row[1]);
  expect(marks()[0]).toMatchObject({ say: 'is', t: 0.5 / division, kind: 'kick' });
  expect(row[1].getAttribute('aria-pressed')).toBe('true');
  click('Undo');
  expect(row[1].getAttribute('aria-pressed')).toBe('false');
});

it('takes back several notes in one step when the displayed grid groups them', async () => {
  const { marks } = await setup([[0, 'kick', 1, 1], [0.0625, 'kick', 1, 1], [0.1875, 'snare', 1, 1]]);
  click('Notes 8');
  click('Kick, 1');
  expect(marks()).toHaveLength(2);
  expect(marks()[0].at).toBe(marks()[1].at);
  click('Undo');
  click('Notes 3');
  click('Notes 4');
  click('Notes 6');
  expect(pressed('Kick, 1 place 1 of 8')).toBe(true);
  expect(pressed('Kick, 1 place 2 of 8')).toBe(true);
});

it('moves through cells with arrows and Space presses the focused button without playing', async () => {
  const { player } = await setup();
  vi.useRealTimers();
  const user = userEvent.setup();
  button('Kick, 1').focus();
  await user.keyboard('{ArrowUp}{ArrowRight}{ArrowRight} ');
  expect(document.activeElement).toBe(button('Snare, 1 and'));
  expect(pressed('Snare, 1 and')).toBe(true);
  expect(player.play).not.toHaveBeenCalled();
});

it('asks before returning to the whole split draft and lets Undo restore the correction', async () => {
  const { marks } = await setup();
  click('Done');
  click('Song options');
  expect(screen.queryByText(reset)).toBeNull();
  click('Done');
  click('Correct');
  click('Kick, 1');
  click('Done');
  click('Song options');
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  click(reset);
  expect(marks()).toHaveLength(1);
  click(reset);
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(marks()[1]).toMatchObject({ say: 'draft', bar: [0, 8] });
  click('Correct');
  expect(pressed('Kick, 1')).toBe(false);
  click('Undo');
  expect(pressed('Kick, 1')).toBe(true);
});

it.each(['Done', 'Escape', 'Back', 'Video', 'Fill screen', 'ended', 'error', 'lost', 'unmount'])(
  'restores the trainer loop and muted drums on %s without logging practice',
  async exit => {
    const { player, view, library, onTransport, split, unmount } = await setup([], { loop: true });
    expect(view.setBar).toHaveBeenLastCalledWith({ bar: 1, beat: 0 });
    click('Next bar');
    click('▶ Bar');
    expect(player.setLoop).toHaveBeenLastCalledWith({ a: 7, b: 9 });
    expect(player.setDrums).toHaveBeenLastCalledWith(true);
    expect(player.setLevels).toHaveBeenLastCalledWith({ drums: 100, guitar: 75 });
    expect(player.seek).toHaveBeenLastCalledWith(7);
    expect(player.play).toHaveBeenCalledOnce();
    act(() => player.emitLoopPass());
    await tick(500);
    expect(player.seek).toHaveBeenLastCalledWith(7);
    expect(player.setRate).toHaveBeenLastCalledWith(0.5);
    click('Only drums');
    click('Speed 50%');
    expect(player.setRate).toHaveBeenLastCalledWith(1);
    if (exit === 'Escape') fireEvent.keyDown(window, { key: 'Escape' });
    else if (exit === 'ended') act(() => player.emitEnded());
    else if (exit === 'error') act(() => player.emitError());
    else if (exit === 'lost') act(() => player.emitState({ lost: 'broken' }));
    else if (exit === 'unmount') unmount();
    else click(exit);
    expect(player.setLoop).toHaveBeenLastCalledWith({ a: 5, b: 7 });
    expect(player.setDrums).toHaveBeenLastCalledWith(false);
    expect(player.setLevels).toHaveBeenLastCalledWith({ drums: 0, guitar: 75 });
    expect(player.time()).toBe(5);
    expect(player.setRate).toHaveBeenLastCalledWith(0.5);
    expect(split.onDrums).not.toHaveBeenCalled();
    expect(onTransport).not.toHaveBeenCalled();
    expect(library.update).not.toHaveBeenCalled();
    if (exit === 'Done' || exit === 'Escape') {
      expect(document.activeElement).toBe(button('Correct'));
      expect(view.setBar).toHaveBeenLastCalledWith(null);
      act(() => player.emitLoopPass());
      expect(player.setRate).toHaveBeenLastCalledWith(0.75);
    }
  },
);

it('follows bar changes while listening, then restores an inactive loop and enabled drums', async () => {
  const { player } = await setup([], { drums: true });
  click('▶ Bar');
  expect(player.setLoop).toHaveBeenLastCalledWith({ a: 3, b: 5 });
  click('Next bar');
  expect(player.setLoop).toHaveBeenLastCalledWith({ a: 5, b: 7 });
  click('❚❚ Bar');
  expect(player.setLoop).toHaveBeenLastCalledWith(null);
  expect(player.setDrums).toHaveBeenLastCalledWith(true);
  expect(pressed('▶ Bar')).toBe(false);
});

it.each([[320, 568], [390, 844], [844, 390]])('keeps every field 48 px high at %ix%i', async (width, height) => {
  vi.stubGlobal('innerWidth', width);
  vi.stubGlobal('innerHeight', height);
  const style = document.createElement('style');
  style.textContent = readFileSync(resolve(import.meta.dirname, 'sheet-correct.css'), 'utf8');
  document.head.append(style);
  try {
    await setup();
    click('Notes 4');
    click('Notes 6');
    const cells = document.querySelectorAll('.beat-row button');
    expect(cells).toHaveLength(40);
    for (const cell of cells) expect(getComputedStyle(cell).height).toBe('48px');
  } finally {
    style.remove();
  }
});

it('moves a shifted beat loop directly, including the final beat, and leaves edits uninterrupted', async () => {
  const { player, view } = await setup([], { percent: 50 });
  player.t = 3.21;
  click('▶ Bar');
  player.seek.mockClear();
  player.setLoop.mockClear();
  click('Beat 2');
  expect(player.seek).not.toHaveBeenCalled();
  click('▶ Beat 2');
  expect(pressed('▶ Bar')).toBe(false);
  act(() => view.onTap.mock.calls[0][0](1.5));
  expect(player.setLoop.mock.calls).toEqual([[{ a: 3.5, b: 4 }], [{ a: 4.5, b: 5 }]]);
  expect(player.seek.mock.calls).toEqual([[3.5], [4.5]]);
  player.play.mockClear();
  player.pause.mockClear();
  click('Kick, 4');
  click('Speed 50%');
  click('Only drums');
  expect(player.play).not.toHaveBeenCalled();
  expect(player.pause).not.toHaveBeenCalled();
  expect(player.seek).toHaveBeenCalledTimes(2);
  expect(player.setLevels).toHaveBeenLastCalledWith({ drums: 100, bass: 0, guitar: 0, piano: 0, other: 0, vocals: 0 });
  click('❚❚ Beat 4');
  expect(player.time()).toBe(3.21);
  click('▶ Bar');
  expect(player.setRate).toHaveBeenLastCalledWith(1);
  expect(pressed('Only drums')).toBe(true);
  click('Only drums');
  expect(player.setLevels).toHaveBeenLastCalledWith({ drums: 100, guitar: 75 });
  click('Done');
  click('Correct');
  expect(pressed('Only drums')).toBe(false);
  expect(button('Speed 50%')).toBeTruthy();
});

it('includes a nonstandard starting speed in the round without changing the song', async () => {
  const { player, library } = await setup([], { percent: 125 });
  for (const percent of [125, 100, 75, 50]) click(`Speed ${percent}%`);
  click('▶ Beat 1');
  expect(player.setRate).toHaveBeenLastCalledWith(1.25);
  expect(button('Speed 125%')).toBeTruthy();
  expect(library.update).not.toHaveBeenCalled();
});

it('tracks the split clock on the score and only frames the selected beat', async () => {
  const { player, view } = await setup();
  const cell = button('Kick, 1');
  click('▶ Bar');
  player.t = 3.26;
  await tick(64);
  expect(view.follow).toHaveBeenLastCalledWith(player.t - 3, true);
  const frame = document.querySelector<HTMLElement>('.beat-frame');
  expect(frame?.style.gridColumn).toBe('4 / 5');
  click('Notes 4');
  await tick(64);
  expect(frame?.style.gridColumn).toBe('5 / 6');
  player.t = 3.5;
  await tick(64);
  expect(frame?.hidden).toBe(true);
  expect(button('Kick, 1 place 1 of 6')).toBe(cell);
  expect(pressed('Beat 1')).toBe(true);
  click('❚❚ Bar');
  expect(document.querySelector('.beat-frame')).toBeNull();
});

const groove: Hit[] = [0, 2, 4, 6].map(t => [t, 'kick', 1, 1]);

it('previews a choice with the same mix and speed, and Escape returns to the original beat before closing', async () => {
  const { marks, player, view } = await setup(groove);
  click('Beat 2');
  click('Speed 100%');
  click('Only drums');
  click('Tom, 2 a');
  expect(screen.getByText('3 bars look like this one.')).toBeTruthy();
  click('Choose bars');
  expect(screen.getByText('Tom added at beat 2 a')).toBeTruthy();
  expect(screen.queryByText('Bar is right')).toBeNull();
  for (const bar of [2, 3, 4]) {
    click(`Bar ${bar}, chosen`);
    expect(view.setBar).toHaveBeenLastCalledWith({ bar: bar - 1, beat: 0 });
    expect(player.setLoop).toHaveBeenLastCalledWith({ a: bar * 2 + 1, b: bar * 2 + 3 });
    click('Leave out');
    expect(pressed(`Bar ${bar}, not chosen`)).toBe(false);
  }
  expect(player.setRate).toHaveBeenLastCalledWith(0.75);
  expect(player.setLevels).toHaveBeenLastCalledWith({ drums: 100, bass: 0, guitar: 0, piano: 0, other: 0, vocals: 0 });
  expect(button('Change 0 bars').disabled).toBe(true);
  click('Take in');
  expect(pressed('Bar 4, chosen')).toBe(true);
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(view.setBar).toHaveBeenLastCalledWith({ bar: 0, beat: 1 });
  expect(player.setLoop).toHaveBeenLastCalledWith(null);
  expect(pressed('Only drums')).toBe(true);
  click('Choose bars');
  click('Cancel');
  expect(marks()).toHaveLength(1);
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(view.setBar).toHaveBeenLastCalledWith(null);
});

it.each(['Undo all', 'Undo'])('groups only live edits since opening, preserving the first bar and earlier edits through %s', async undo => {
  const { marks, view } = await setup([...groove, [0.26, 'hihat.open', 1, 0.3]]);
  click('Cymbal, 1');
  click('Done');
  click('Correct');
  click('Snare, 1');
  click('Undo');
  click('Hi-hat, 1 and, unsure');
  click('Next bar');
  click('Previous bar');
  click('Tom, 1 a');
  const before = view.show.mock.lastCall?.[0].bars[0];
  click('Choose bars');
  click('Bar 4, chosen');
  click('Leave out');
  click('Change 2 bars');
  expect(view.show.mock.lastCall?.[0].bars[0]).toEqual(before);
  expect(screen.getByText('3 bars changed')).toBeTruthy();
  const step = marks().slice(5);
  expect(new Set(step.map(m => m.at)).size).toBe(1);
  expect(step).toMatchObject([
    { say: 'undo', of: marks()[3].id }, { say: 'undo', of: marks()[4].id },
    { say: 'is', t: 0.26, kind: 'hihat.open' }, { say: 'is', t: 0.375, kind: 'tom' },
    { say: 'is', t: 2.375, kind: 'tom' }, { say: 'is', t: 4.375, kind: 'tom' },
  ]);
  click(undo);
  expect(pressed('Cymbal, 1')).toBe(true);
  expect(pressed('Hi-hat, 1 and, unsure')).toBe(true);
  expect(pressed('Tom, 1 a')).toBe(false);
  click('Next bar');
  expect(pressed('Tom, 1 a')).toBe(false);
  expect(screen.queryByText('See bars')).toBeNull();
});

it('keeps the offer after right without copying unrelated confirmations, then starts a fresh change', async () => {
  const { view, marks } = await setup([...groove, [0, 'hihat', 1, 0.3], [2, 'hihat', 1, 0.3]]);
  click('Tom, 1 a');
  click('Bar is right');
  const before = view.show.mock.lastCall?.[0].bars[0];
  expect(screen.getByText('Bar 1: 3 bars look like it.')).toBeTruthy();
  click('Choose bars');
  click('Change 3 bars');
  expect(view.show.mock.lastCall?.[0].bars[0]).toEqual(before);
  expect(view.setBar).toHaveBeenLastCalledWith({ bar: 1, beat: 0 });
  expect(pressed('Hi-hat, 1, unsure')).toBe(true);
  expect(marks().slice(2)).toMatchObject([
    { say: 'undo', of: marks()[0].id },
    ...[0, 2, 4, 6].map(t => ({ say: 'is', t: t + 0.375, kind: 'tom' })),
  ]);
  click('Previous bar');
  click('Cymbal, 1');
  click('Choose bars');
  expect(screen.getByText('Cymbal added at beat 1')).toBeTruthy();
  click('Change 3 bars');
  click('Undo');
  expect(pressed('Tom, 1 a')).toBe(true);
  expect(pressed('Cymbal, 1')).toBe(false);
});

it('reopens the shared step, protects later right decisions and keeps other corrections on individual and group restore', async () => {
  await setup(groove);
  click('Tom, 1 a');
  click('Choose bars');
  click('Change 3 bars');
  click('Next bar');
  expect(screen.getByText('Changed together with 3 bars')).toBeTruthy();
  click('Bar is right');
  click('Next bar');
  click('Snare, 1');
  click('Done');
  click('Correct');
  click('See bars');
  expect(screen.getByText('Tom added at beat 1 a')).toBeTruthy();
  click('Bar 2, not chosen');
  expect(screen.getByText('You called bar 2 right.')).toBeTruthy();
  expect(screen.queryByText('Put bar 2 back')).toBeNull();
  click('Bar 3, chosen');
  click('Put bar 3 back');
  expect(pressed('Bar 3, not chosen')).toBe(false);
  click('Change it again');
  expect(pressed('Bar 3, chosen')).toBe(true);
  click('Put all back');
  click('Done');
  expect(pressed('Tom, 1 a')).toBe(false);
  click('Next bar');
  expect(pressed('Tom, 1 a')).toBe(true);
  click('Next bar');
  expect(pressed('Snare, 1')).toBe(true);
  expect(pressed('Tom, 1 a')).toBe(false);
});

it('leaves an incompatible bar out entirely, even if some notes fit', async () => {
  const { marks } = await setup([...groove, [2 + 1 / 6, 'hihat', 1, 1]]);
  click('Tom, 1 a');
  click('Snare, 1');
  click('Choose bars');
  click('Bar 2, not chosen');
  click('Take in');
  click('Change 3 bars');
  expect(screen.getByText('Changed 3 bars. Bar 2 has triplets there and was left out.')).toBeTruthy();
  expect(marks().some(mark => mark.bar[0] === 2)).toBe(false);
});

it('shows the newest step still in this bar after putting it back from a later change', async () => {
  await setup(groove);
  click('Tom, 1 a');
  click('Choose bars');
  click('Change 3 bars');
  click('Kick, 1');
  click('Choose bars');
  click('Bar 4, chosen');
  click('Leave out');
  click('Change 2 bars');
  expect(pressed('Kick, 1')).toBe(false);
  click('See bars');
  expect(screen.getByText('Kick removed at beat 1')).toBeTruthy();
  click('Bar 1, chosen');
  click('Put bar 1 back');
  click('Done');
  expect(pressed('Kick, 1')).toBe(true);
  expect(screen.queryByText('Undo all')).toBeNull();
  expect(screen.getByText('Changed together with 3 bars')).toBeTruthy();
  click('See bars');
  expect(screen.getByText('Tom added at beat 1 a')).toBeTruthy();
});

it('keeps only the net edits in a shared step, including after returning from an edit elsewhere', async () => {
  const { marks, view } = await setup(groove);
  click('Tom, 1 a');
  click('Hi-hat, 1');
  click('Hi-hat, 1');
  click('Next bar');
  click('Cymbal, 1');
  click('Previous bar');
  click('Snare, 1 and');
  click('Hi-hat, 1 e');
  const before = view.show.mock.lastCall?.[0].bars[0];
  click('Choose bars');
  expect(screen.getByText('3 changes')).toBeTruthy();
  click('Change 3 bars');
  expect(view.show.mock.lastCall?.[0].bars[0]).toEqual(before);
  const step = marks().slice(6);
  expect(step.filter(m => m.say === 'undo').map(m => m.of)).toEqual(
    [0, 1, 2, 4, 5].map(i => marks()[i].id),
  );
  expect(step.filter(m => m.say === 'is')).toHaveLength(12);
  click('Undo all');
  click('Next bar');
  expect(pressed('Cymbal, 1')).toBe(true);
  expect(pressed('Tom, 1 a')).toBe(false);
});

it('preserves a replaced hit at its new time and kind when replaying a single timestamp', async () => {
  const { view, marks } = await setup([...groove, [0.26, 'hihat.open', 1, 1]]);
  click('Hi-hat, 1 and');
  click('Hi-hat, 1 and');
  click('Tom, 1 a');
  const before = view.show.mock.lastCall?.[0].bars[0];
  click('Choose bars');
  click('Change 3 bars');
  expect(view.show.mock.lastCall?.[0].bars[0]).toEqual(before);
  const first = marks().slice(3).filter(mark => mark.bar[0] === 0 && mark.say !== 'undo');
  expect(first).toMatchObject([
    { say: 'not', t: 0.26 }, { say: 'is', kind: 'hihat', t: 0.25 }, { say: 'is', kind: 'tom', t: 0.375 },
  ]);
  expect(first[0].id < first[1].id).toBe(true);
});
