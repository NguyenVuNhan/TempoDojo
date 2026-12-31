import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { Hit, SheetMark } from '@tempodojo/core-drumsheet';
import type { SheetRepository, StoredSheet } from '@tempodojo/storage';
import { fakeStem, fakeStemApi, stemSong } from '../stem/test-utils';
import { useDrumSheet } from '../stem/useDrumSheet';
import { SheetCorrect, type Correction } from './SheetCorrect';
import { songRow } from './test-utils';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const button = (name: string) => screen.getByRole('button', { name });
const tap = (name: string) => fireEvent.click(button(name));
const panel = () => within(screen.getByRole('region'));
const choose = (name: string) => fireEvent.click(panel().getByRole('button', { name }));
const bar = [0, 2];
const menu = (name: string) => fireEvent.contextMenu(button(name));

async function setup(hits: Hit[] = [], writes = true, marks: SheetMark[] = []) {
  vi.useFakeTimers();
  const song = songRow('local', { kind: 'youtube', stem: { id: 'split', drums: true, ready: true } });
  const news = { state: 'ready', run: 'a', marksAt: 1, ...(writes && { writes: 2 }) } as const;
  const beats: StoredSheet['beats'] = Array.from({ length: 32 }, (_, i) => [i / 2, i % 4 ? 0 : 1]);
  const loaded = stemSong({ id: 'split', duration: 16, beats, sheet: news });
  const api = fakeStemApi(loaded);
  const stem = fakeStem({ api });
  api.sheet.mockResolvedValue({ ...news, hits, marks, doubt: null });
  let row: StoredSheet | undefined;
  const sheets: SheetRepository = {
    get: async () => row,
    all: async () => row ? [row] : [],
    async update(_, change) { row = change(row); },
  };
  function Editor() {
    const tools = useDrumSheet(song, stem, loaded, false, sheets);
    const [at, change] = useState<Correction | null>({
      bar: 0, beat: 0, hearing: null, rate: 1, songRate: 1, onlyDrums: false,
    });
    return at && tools.sheet && <SheetCorrect sheet={tools.sheet} tools={tools} at={at} time={() => 0} onChange={change} />;
  }
  await act(async () => { render(<Editor />); });
  return () => (row?.unsent ?? []).map(mark => {
    const { id, at, base, ...value } = mark;
    expect([id, at, base]).toEqual([expect.any(String), expect.any(Number), 'a']);
    return value;
  });
}

it.each([
  ['Cymbal', 'Crash 1', 'cymbal.crash', 'C1'],
  ['Cymbal', 'Crash 2', 'cymbal.crashtwo', 'C2'],
  ['Cymbal', 'Ride', 'cymbal.ride', 'R'],
  ['Cymbal', 'Ride bell', 'cymbal.bell', 'B'],
  ['Hi-hat', 'Closed', 'hihat.closed', '+'],
  ['Hi-hat', 'Open', 'hihat.open', 'o'],
  ['Hi-hat', 'Pedal', 'hihat.pedal', 'P'],
  ['Tom', 'High', 'tom.high', 'H'],
  ['Tom', 'Middle', 'tom.mid', 'M'],
  ['Tom', 'Low', 'tom.low', 'L'],
  ['Snare', 'Normal', 'snare', ''],
  ['Snare', 'Rimshot', 'snare.rim', 'RS'],
  ['Snare', 'Cross-stick', 'snare.cross', 'X'],
])('remembers the %s row choice %s across bars and undoes the tap', async (name, choice, kind, letter) => {
  const queued = await setup();
  fireEvent.click(screen.getByRole('button', { name: new RegExp('^' + name + ', a tap writes') }));
  expect(screen.getByRole('heading').textContent).toBe(name + ': a tap writes');
  choose(choice);
  expect(document.activeElement).toBe(button(name + ', a tap writes ' + choice));
  tap('Next bar');
  tap(name + ', 1 and');
  expect(queued()).toEqual([{ say: 'is', kind, signs: [], t: 2.25, bar: [2, 4] }]);
  expect(button(name + ', 1 and').textContent).toBe(letter);
  tap('Undo');
  expect(button(name + ', 1 and').getAttribute('aria-pressed')).toBe('false');
});

it('opens at 400 ms, ignores the release click, cancels after movement or pointercancel, then accepts taps', async () => {
  const queued = await setup();
  const field = button('Kick, 1');
  const start = () => fireEvent.pointerDown(field, { button: 0, clientX: 10, clientY: 10, pointerId: 1 });
  start();
  fireEvent.pointerMove(field, { clientX: 18, clientY: 18, pointerId: 1 });
  act(() => vi.advanceTimersByTime(450));
  fireEvent.pointerUp(field);
  fireEvent.click(field);
  start();
  fireEvent.pointerCancel(field);
  act(() => vi.advanceTimersByTime(450));
  expect(queued()).toEqual([]);
  start();
  fireEvent.pointerMove(field, { clientX: 16, clientY: 18, pointerId: 1 });
  act(() => vi.advanceTimersByTime(399));
  expect(screen.queryByRole('heading')).toBeNull();
  act(() => vi.advanceTimersByTime(1));
  fireEvent.pointerUp(field);
  fireEvent.click(field);
  expect(queued()).toEqual([{ say: 'is', kind: 'kick', bar, t: 0, signs: [] }]);
  choose('Accent');
  expect(queued().at(-1)).toEqual({ say: 'is', kind: 'kick', bar, t: 0, signs: ['accent'] });
  choose('Done');
  start();
  fireEvent.pointerUp(field);
  fireEvent.click(field);
  expect(queued().at(-1)).toEqual({ say: 'not', bar, t: 0, kind: 'kick' });
  tap('Undo');
  expect(field.textContent).toBe('>');
});

it('only confirms a grey note on a choice or tap, keeps its own time and returns keyboard focus', async () => {
  const queued = await setup([[0.247, 'hihat.open', 1, 0.1]]);
  const field = button('Hi-hat, 1 and, unsure');
  fireEvent.keyDown(field, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(button('Tom, 1 and'));
  fireEvent.keyDown(field, { key: 'ContextMenu' });
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Hi-hat at 1 &' }));
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(document.activeElement).toBe(field);
  expect(queued()).toEqual([]);
  expect(field.textContent).toContain('?');
  fireEvent.click(field);
  expect(queued()).toEqual([{ say: 'is', kind: 'hihat', bar, t: 0.247 }]);
  expect(field.textContent).toBe('o');
  tap('Undo');
  fireEvent.contextMenu(field);
  choose('Pedal');
  expect(queued().at(-1)).toEqual({ say: 'is', kind: 'hihat.pedal', bar, t: 0.247, signs: [] });
  choose('Remove this note');
  expect(screen.queryByRole('heading')).toBeNull();
  expect(field.getAttribute('aria-pressed')).toBe('false');
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(screen.queryByText('Bar is right')).toBeNull();
});

it('chooses several toms, keeps the last, and approves separate drums with the first carrying the signs', async () => {
  const queued = await setup([[0, 'tom', 1, 1], [1, 'snare', 1, 1]]);
  menu('Tom, 1');
  expect(panel().getByRole('button', { name: 'High' }).getAttribute('aria-pressed')).toBe('false');
  choose('Low');
  choose('Middle');
  choose('Flam');
  const pair = { say: 'is', bar, t: 0, kind: 'tom.mid', also: ['tom.low'], signs: ['flam'] };
  expect(queued().at(-1)).toEqual(pair);
  expect(button('Tom, 1').textContent).toBe('M+Lfl');
  choose('Middle');
  expect(queued().at(-1)).toEqual({ say: 'is', bar, t: 0, kind: 'tom.low', signs: ['flam'] });
  choose('Low');
  expect(button('Tom, 1').textContent).toBe('Lfl');
  choose('Middle');
  choose('Done');
  tap('Beat 3');
  menu('Snare, 3');
  choose('Accent');
  choose('Done');
  tap('Bar is right');
  expect(queued().at(-1)).toEqual({
    say: 'right', bar, notes: [[0, 'tom.mid'], [0, 'tom.low'], [1, 'snare']],
    signs: [[0, ['flam']], [2, ['accent']]],
  });
});

it('confirms a grey tom when choosing its only lit drum', async () => {
  const queued = await setup([[0, 'tom.high', 1, 0.2]]);
  menu('Tom, 1, unsure');
  choose('High');
  expect(queued()).toEqual([{ say: 'is', kind: 'tom.high', t: 0, bar, signs: [] }]);
  expect(button('Tom, 1').textContent).toBe('H');
});

it('chooses mutually exclusive strokes and can return a rimshot to normal', async () => {
  const queued = await setup([[0, 'snare', 1, 1]]);
  menu('Snare, 1');
  choose('Rimshot');
  choose('Ghost');
  choose('Drag');
  expect(button('Snare, 1').textContent).toBe('RSdr ( )');
  expect(queued().at(-1)).toEqual({ say: 'is', bar, t: 0, kind: 'snare.rim', signs: ['ghost', 'drag'] });
  choose('Buzz');
  choose('Accent');
  const normal = panel().getAllByRole('button', { name: 'Normal' });
  fireEvent.click(normal[0]);
  expect(queued().at(-1)).toEqual({ say: 'is', bar, t: 0, kind: 'snare.normal', signs: ['accent', 'buzz'] });
  fireEvent.click(normal[1]);
  choose('None');
  expect(queued().at(-1)).toEqual({ say: 'is', bar, t: 0, kind: 'snare.normal', signs: [] });
  choose('Done');
  tap('Undo');
  expect(button('Snare, 1').textContent).toBe('bz');
  tap('Undo');
  expect(button('Snare, 1').textContent).toBe('bz >');
});

it('repeats a stroke on an already sure note, keeps it on the first bar, and puts back one bar', async () => {
  const queued = await setup([[1.25, 'snare', 1, 1], [3.25, 'snare.rim', 1, 1]]);
  tap('Beat 3');
  menu('Snare, 3 and');
  choose('Buzz');
  choose('Done');
  tap('Choose bars');
  expect(screen.getByText('Snare at beat 3 &: Buzz')).toBeTruthy();
  tap('Change 1 bar');
  expect(queued().slice(-2)).toEqual([
    { say: 'is', bar, kind: 'snare', t: 1.25, signs: ['buzz'] },
    { say: 'is', bar: [2, 4], kind: 'snare.rim', t: 3.25, signs: ['buzz'] },
  ]);
  tap('See bars');
  tap('Bar 2, chosen');
  tap('Put bar 2 back');
  tap('Done');
  expect(button('Snare, 3 and').textContent).toBe('bz');
  tap('Next bar');
  tap('Beat 3');
  expect(button('Snare, 3 and').textContent).toBe('RS');
});

it('repeats a second drum and clearing the stroke, including on the original bar', async () => {
  const queued = await setup([[0, 'kick', 1, 1], [2, 'kick', 1, 1], [3.75, 'tom.mid', 1, 1]], true, [
    { say: 'is', base: 'a', id: 't', at: 1, bar: [0, 2], kind: 'tom.mid', signs: ['buzz'], t: 1.75 },
  ]);
  tap('Beat 4');
  menu('Tom, 4 and');
  choose('Low');
  choose('None');
  choose('Done');
  tap('Choose bars');
  expect(screen.getByText('Tom at beat 4 &: Middle + Low')).toBeTruthy();
  tap('Change 1 bar');
  expect(queued().slice(-2)).toEqual([
    { say: 'is', bar, kind: 'tom.mid', also: ['tom.low'], signs: [], t: 1.75 },
    { say: 'is', bar: [2, 4], kind: 'tom.mid', also: ['tom.low'], signs: [], t: 3.75 },
  ]);
});

it('keeps the original controls and statements with an older STEM', async () => {
  const queued = await setup([], false);
  expect(screen.queryByRole('button', { name: /a tap writes/ })).toBeNull();
  menu('Tom, 1');
  expect(screen.queryByRole('heading')).toBeNull();
  tap('Tom, 1');
  tap('Bar is right');
  expect(queued()).toEqual([
    { say: 'is', kind: 'tom', t: 0, bar },
    { say: 'right', bar, notes: [[0, 'tom']] },
  ]);
});

it('can repeat a grey field with simultaneous toms on an older STEM', async () => {
  const queued = await setup([
    [0, 'kick', 1, 1], [0, 'tom.high', 1, 0.2], [0, 'tom.low', 1, 0.2],
    [2, 'kick', 1, 1], [2, 'tom.high', 1, 0.2], [2, 'tom.low', 1, 0.2],
  ], false);
  tap('Tom, 1, unsure');
  tap('Choose bars');
  tap('Change 1 bar');
  expect(queued().slice(-2)).toEqual([
    { say: 'is', bar, t: 0, kind: 'tom' },
    { say: 'is', bar: [2, 4], t: 2, kind: 'tom' },
  ]);
});

it('edits only the nearest note when a coarser division groups two hi-hats', async () => {
  const queued = await setup([[0.0625, 'kick', 1, 1], [0.125, 'hihat.open', 1, 1], [0.1875, 'hihat.closed', 1, 1]]);
  tap('Notes 8');
  menu('Hi-hat, 1 trip');
  choose('Accent');
  expect(queued()).toEqual([{ say: 'is', bar, t: 0.1875, kind: 'hihat.closed', signs: ['accent'] }]);
});

it('dismisses a panel on a field tap without removing an existing note', async () => {
  const queued = await setup([[0, 'cymbal.ride', 1, 1]]);
  tap('Tom, a tap writes High');
  const field = button('Cymbal, 1');
  fireEvent.pointerDown(field, { button: 0, pointerType: 'touch' });
  fireEvent.pointerUp(field);
  fireEvent.click(field);
  expect(screen.queryByRole('heading')).toBeNull();
  expect(queued()).toEqual([]);
  tap('Cymbal, 1');
  expect(queued()).toEqual([{ say: 'not', bar, t: 0, kind: 'cymbal' }]);
});

it('edits the last eighth of an empty beat even when the sheet rounds it into the next beat', async () => {
  const queued = await setup();
  tap('Notes 4');
  tap('Notes 6');
  menu('Tom, 1 place 8 of 8');
  choose('Low');
  choose('Flam');
  choose('Done');
  expect(queued()).toEqual([
    { say: 'is', bar, t: 0.4375, kind: 'tom.high', signs: [] },
    { say: 'is', bar, t: 0.4375, kind: 'tom.high', also: ['tom.low'], signs: [] },
    { say: 'is', bar, t: 0.4375, kind: 'tom.high', also: ['tom.low'], signs: ['flam'] },
  ]);
  expect(button('Tom, 1 place 8 of 8').textContent).toBe('H+Lfl');
  tap('Undo');
  expect(button('Tom, 1 place 8 of 8').textContent).toBe('H+L');
});

it('keeps a late correction when approving the bar even if the printed hit crossed the bar line', async () => {
  const queued = await setup();
  tap('Beat 4');
  tap('Notes 4');
  tap('Notes 6');
  menu('Tom, 4 place 8 of 8');
  choose('Low');
  choose('Flam');
  choose('Done');
  tap('Bar is right');
  expect(queued().at(-1)).toEqual({
    say: 'right', bar, notes: [[1.9375, 'tom.high'], [1.9375, 'tom.low']], signs: [[0, ['flam']]],
  });
  expect(button('Tom, 4 place 8 of 8').textContent).toBe('H+Lfl');
});

it('keeps unknown strokes when editing a pair of cymbals and does not show their names', async () => {
  const queued = await setup([], true, [
    { say: 'is', base: 'a', id: 'c', at: 1, bar: [0, 2], kind: 'cymbal.ride',
      signs: JSON.parse('["future"]'), t: 0 },
  ]);
  menu('Cymbal, 1');
  choose('Crash 2');
  expect(queued()).toEqual([{
    say: 'is', bar, t: 0, kind: 'cymbal.crashtwo', also: ['cymbal.ride'], signs: ['future'],
  }]);
  expect(button('Cymbal, 1').textContent).toBe('C2+R');
});
