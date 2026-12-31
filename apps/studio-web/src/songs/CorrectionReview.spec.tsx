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

function hold(field: HTMLElement) {
  fireEvent.pointerDown(field, { button: 0, pointerType: 'touch', pointerId: 1 });
  act(() => vi.advanceTimersByTime(430));
  fireEvent.pointerUp(field);
}

it('swallows the release click even when a panel choice appears under the finger', async () => {
  const queued = await setup();
  hold(button('Kick, 1'));
  choose('Accent');
  expect(queued()).toHaveLength(1);
  const accent = panel().getByRole('button', { name: 'Accent' });
  fireEvent.pointerDown(accent);
  fireEvent.click(accent);
  expect(queued().at(-1)).toMatchObject({ signs: ['accent'] });
});

it('keeps the last eighth in its bar on the eight-place grid when applying a shared change', async () => {
  const queued = await setup([[0, 'kick', 1, 1], [2, 'kick', 1, 1]]);
  menu('Kick, 1');
  choose('Accent');
  choose('Done');
  tap('Beat 4');
  tap('Notes 4');
  tap('Notes 6');
  menu('Tom, 4 place 8 of 8');
  choose('Low');
  choose('Flam');
  choose('Done');
  tap('Choose bars');
  tap('Change 1 bar');
  expect(queued().slice(-3)).toContainEqual({
    say: 'is', bar, t: 1.9375, kind: 'tom.high', also: ['tom.low'], signs: ['flam'],
  });
  expect(button('Notes 8')).toBeTruthy();
  expect(button('Tom, 4 place 8 of 8').textContent).toBe('H+Lfl');
});

it('explains a blocked empty field without changing its neighbour or consuming another tap', async () => {
  const queued = await setup([], true, [
    { say: 'is', kind: 'snare.rim', signs: ['flam'], t: 0.02, bar: [0, 2], base: 'a', at: 1, id: 'rim' },
  ]);
  tap('Notes 4');
  tap('Notes 6');
  const blocked = button('Snare, 1 place 2 of 8');
  blocked.focus();
  expect(document.activeElement).toBe(blocked);
  fireEvent.click(blocked);
  expect(queued()).toEqual([]);
  expect(blocked.getAttribute('aria-disabled')).toBe('true');
  expect(screen.getByRole('status').textContent).toBe('Too close to the note next to it.');
  hold(blocked);
  fireEvent.click(blocked);
  expect(queued()).toEqual([]);
  expect(button('Snare, 1 place 1 of 8').textContent).toBe('RSfl');
  tap('Snare, 1 place 3 of 8');
  expect(queued()).toEqual([{ say: 'is', kind: 'snare', signs: [], t: 0.125, bar }]);
  expect(screen.queryByText('Too close to the note next to it.')).toBeNull();
});

it('ignores a cancelled swipe and accepts the next touch', async () => {
  const queued = await setup();
  const field = button('Kick, 1');
  fireEvent.pointerDown(field, { button: 0, pointerType: 'touch' });
  fireEvent.pointerCancel(field);
  act(() => vi.advanceTimersByTime(500));
  fireEvent.click(field);
  expect(queued()).toEqual([]);
  fireEvent.pointerDown(field, { button: 0, pointerType: 'touch' });
  fireEvent.pointerUp(field);
  fireEvent.click(field);
  expect(queued()).toHaveLength(1);
});

it('does not offer a snare changed to rimshot and back to normal', async () => {
  await setup([[1, 'snare', 1, 1], [3, 'snare.cross', 1, 1]]);
  tap('Beat 3');
  menu('Snare, 3');
  choose('Rimshot');
  expect(button('Choose bars')).toBeTruthy();
  fireEvent.click(panel().getAllByRole('button', { name: 'Normal' })[0]);
  choose('Done');
  expect(screen.queryByText('Choose bars')).toBeNull();
});

it('accepts the first field tap after keyboard Undo removes the open note', async () => {
  const queued = await setup();
  menu('Tom, 1');
  expect(screen.getByRole('heading', { name: 'Tom at 1' })).toBeTruthy();
  button('Undo').focus();
  fireEvent.click(button('Undo'), { detail: 0 });
  expect(screen.queryByRole('heading')).toBeNull();
  tap('Kick, 1');
  expect(queued().at(-1)).toMatchObject({ say: 'is', kind: 'kick' });
});

it('suppresses the native menu event delivered to the newly focused heading', async () => {
  await setup();
  fireEvent.keyDown(button('Kick, 1'), { key: 'ContextMenu' });
  const heading = screen.getByRole('heading', { name: 'Kick at 1' });
  expect(document.activeElement).toBe(heading);
  expect(fireEvent.contextMenu(heading)).toBe(false);
});

it('returns to the engraved grid after adding a 32nd to hand-made triplets', async () => {
  await setup([], true, [0, 1, 2].map(i => ({
    say: 'is', kind: 'snare', t: i / 6, bar: [0, 2], base: 'a', at: i, id: String(i),
  })));
  tap('Notes 3');
  tap('Notes 4');
  tap('Notes 6');
  tap('Tom, 1 place 4 of 8');
  expect(button('Tom, 1 trip').textContent).toBe('H');
  expect(button('Snare, 1 trip').getAttribute('aria-pressed')).toBe('true');
});

it('keeps the original times when approving two toms printed on one stem', async () => {
  const notes: [number, string][] = [[0.18, 'tom.low'], [0.1875, 'tom.high']];
  const queued = await setup([], true, [
    { say: 'right', notes, bar: [0, 2], base: 'a', at: 1, id: 'bar' },
  ]);
  expect(button('Tom, 1 place 4 of 8').textContent).toBe('H+L');
  tap('Bar is right');
  expect(queued().at(-1)).toEqual({ say: 'right', bar, notes: [...notes].reverse(), signs: [] });
});

const triplet: Hit[] = [0, 0.19, 0.3].map(t => [t, 'snare', 1, 0.4]);

it('keeps STEM triplets after confirming the grey middle note', async () => {
  await setup(triplet);
  expect(button('Notes 3')).toBeTruthy();
  tap('Snare, 1 trip, unsure');
  expect(button('Notes 3')).toBeTruthy();
});

it('keeps STEM triplets after "Bar is right"', async () => {
  await setup(triplet);
  tap('Bar is right');
  tap('Previous bar');
  expect(button('Notes 3')).toBeTruthy();
});
