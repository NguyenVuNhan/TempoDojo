import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Hit, SheetMark } from '@tempodojo/core-drumsheet';
import type { SheetRepository, StoredSheet } from '@tempodojo/storage';
import { fakeStem, fakeStemApi, stemSong } from '../stem/test-utils';
import { useDrumSheet } from '../stem/useDrumSheet';
import type { Correction } from './SheetCorrect';
import { SheetStage } from './SheetStage';
import { songRow } from './test-utils';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;
const tap = (name: string | RegExp) => fireEvent.click(button(name));
const pressed = (name: string | RegExp) => button(name).getAttribute('aria-pressed') === 'true';
const open = () => tap('Louder, softer');
const escape = () => fireEvent.keyDown(window, { key: 'Escape' });
const status = () => screen.getByRole('status').textContent;
const first = 'Tap the note where it starts.';
const marked = 'Tap where it starts, or a marked one.';
const second = 'Now tap where it ends. ‹ › change bar.';
const same = 'Start and end need two notes.';
const existing: SheetMark = {
  say: 'swell', at: 1, base: 'a', id: 's', t: 0.125, to: 0.375, bar: [0, 2], way: 'softer',
};

async function setup(marks: SheetMark[] = [], hits: Hit[] = [], writes = true) {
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
  const view = {
    show: vi.fn(), follow: vi.fn(), setBar: vi.fn(), setLoop: vi.fn(), setLayout: vi.fn(),
    setSwell: vi.fn(), onTap: () => vi.fn(), destroy: vi.fn(),
  };
  const create = async () => view;
  function Editor({ remote = false }) {
    const tools = useDrumSheet(song, stem, remote ? newer : loaded, false, sheets);
    const [editing, onEdit] = useState<Correction | null>({
      bar: 0, beat: 0, hearing: null, rate: 1, songRate: 1, onlyDrums: false,
    });
    return <SheetStage {...{ tools, editing, onEdit, create }} count={null} anyway turned={false}
      time={() => 0} playing={false} loop={null} sectionAt={() => undefined}
      onTap={vi.fn()} onReady={vi.fn()} onShow={vi.fn()} onVideo={vi.fn()} />;
  }
  const newer = { ...loaded, sheet: { ...news, marksAt: 2 } };
  const page = render(<Editor />);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  return {
    async remote(mark: SheetMark) {
      api.sheet.mockResolvedValue({ ...newer.sheet, hits, marks: [...marks, mark], doubt: null });
      await act(async () => page.rerender(<Editor remote />));
    },
    selection: () => view.setSwell.mock.lastCall?.[0],
    swells: () => view.show.mock.lastCall?.[0].swells,
    queued: () => row?.unsent ?? [],
  };
}

it('opens only for a server that accepts wedges', async () => {
  await setup([], [], false);
  expect(screen.queryByText('Louder, softer')).toBeNull();
  expect(button('Bar is right')).toBeTruthy();
});

it('chooses a moment across the kit, rejects equal ends and cancels without writing a drum', async () => {
  const { selection, queued } = await setup([], [[0, 'kick', 1, 1], [0, 'snare', 1, 1]]);
  open();
  expect(status()).toBe(first);
  expect(pressed('Louder')).toBe(true);
  expect(button(/^Start/).disabled).toBe(true);
  expect(button(/^End/).disabled).toBe(true);
  expect(screen.queryByText('Bar is right')).toBeNull();
  expect(screen.queryByRole('button', { name: /^Kick/ })).toBeNull();
  tap('bar 1, 1');
  expect(selection()).toEqual({ from: 0 });
  expect(status()).toBe(second);
  tap('bar 1, 1, starts here');
  expect(status()).toBe(same);
  tap('Cancel');
  expect(selection()).toBeNull();
  expect(pressed('Kick, 1')).toBe(true);
  expect(pressed('Snare, 1')).toBe(true);
  expect(queued()).toEqual([]);
});

it.each([true, false])('stores one wedge across a bar line, forward = %s, and jumps to either end', async forward => {
  const { selection, queued } = await setup();
  open();
  tap('Softer');
  if (!forward) tap('Next bar');
  else tap('Beat 4');
  tap(forward ? 'bar 1, 4 &' : 'bar 2, 1 e');
  expect(queued()).toEqual([]);
  tap(forward ? 'Next bar' : 'Previous bar');
  if (!forward) tap('Beat 4');
  tap(forward ? 'bar 2, 1 e' : 'bar 1, 4 &');
  expect(queued()).toEqual([expect.objectContaining({
    say: 'swell', t: 1.75, to: 2.125, bar: [0, 2], way: 'softer',
  })]);
  expect(selection()).toEqual({ from: 1.75, to: 2.125 });
  expect(status()).toBe('Tap a note to move the end.');
  tap('Start bar 1, 4 &');
  expect(status()).toBe('Tap a note to move the start.');
  expect(pressed('Beat 4')).toBe(true);
  expect(button('bar 1, 4 &, starts here')).toBeTruthy();
  tap('End bar 2, 1 e');
  expect(button('bar 2, 1 e, ends here')).toBeTruthy();
  tap('Undo');
  expect(status()).toBe(first);
  expect(selection()).toBeNull();
});

it('moves either end past the other, keeping the moving endpoint active, and turns in one undo', async () => {
  const { queued, swells } = await setup();
  open();
  tap('bar 1, 1 e');
  tap('bar 1, 1 &');
  tap('bar 1, 1 e, starts here');
  expect(status()).toBe(same);
  expect(queued()).toHaveLength(1);
  tap('bar 1, 1');
  expect(pressed('Start bar 1, 1')).toBe(true);
  expect(swells()).toEqual([{ from: 0, to: 0.125, way: 'louder' }]);
  tap('bar 1, 1 a');
  expect(pressed('End bar 1, 1 a')).toBe(true);
  expect(swells()).toEqual([{ from: 0.125, to: 0.375, way: 'louder' }]);
  tap('Softer');
  expect(swells()).toEqual([{ from: 0.125, to: 0.375, way: 'softer' }]);
  expect(queued().map(m => m.say === 'swell' && m.way)).toEqual([
    'louder', 'none', 'louder', 'none', 'louder', 'none', 'softer',
  ]);
  tap('Undo');
  expect(swells()).toEqual([{ from: 0.125, to: 0.375, way: 'louder' }]);
  expect(status()).toBe(marked);
  tap('Undo');
  expect(swells()).toEqual([{ from: 0, to: 0.125, way: 'louder' }]);
});

it('selects an interior column, removes the wedge and lets Undo restore it', async () => {
  const { queued, swells } = await setup([existing]);
  open();
  expect(status()).toBe(marked);
  tap('bar 1, 1 &');
  expect(pressed('Softer')).toBe(true);
  expect(queued()).toEqual([]);
  tap('Remove');
  expect(status()).toBe('Removed. Undo brings it back.');
  expect(swells()).toEqual([]);
  expect(queued()).toEqual([expect.objectContaining({ say: 'swell', t: 0.125, to: 0.375, way: 'none' })]);
  tap('Undo');
  expect(status()).toBe(marked);
  expect(swells()).toHaveLength(1);
  tap('bar 1, 1 a');
  expect(status()).toBe(second);
  tap('Beat 2');
  tap('bar 1, 2');
  expect(swells()).toHaveLength(2);
});

it('covers another, restores it with Undo and clears a pending start on Undo', async () => {
  const { swells, selection } = await setup([existing]);
  open();
  tap('bar 1, 1');
  tap('Beat 2');
  tap('bar 1, 2');
  expect(swells()).toEqual([{ from: 0, to: 0.5, way: 'louder' }]);
  tap('Undo');
  expect(swells()).toEqual([{ from: 0.125, to: 0.375, way: 'softer' }]);
  tap('bar 1, 2');
  tap('Undo');
  expect(selection()).toBeNull();
  expect(status()).toBe(first);
});

it('drops the selection when another phone replaces the wedge', async () => {
  const { remote, selection, queued } = await setup([existing]);
  open();
  tap('bar 1, 1 e');
  await remote({ ...existing, id: 'r', at: 2, way: 'none' });
  expect(status()).toBe(first);
  expect(selection()).toBeNull();
  expect(queued()).toEqual([]);
});

it.each([[6, 5 / 12], [8, 7 / 16], [3, 1 / 3]])('uses the chosen %i columns even after changing beats', async (division, t) => {
  const { swells } = await setup();
  for (const n of [4, 6, 8]) {
    if (n === division) break;
    tap('Notes ' + n);
  }
  open();
  const columns = screen.getAllByRole('button', { name: /^bar 1, 1/ });
  expect(columns).toHaveLength(division);
  fireEvent.click(columns[division - 1]);
  tap('Beat 2');
  tap('bar 1, 2');
  expect(swells()).toEqual([{ from: t, to: 0.5, way: 'louder' }]);
  tap(/^Start/);
  expect(screen.getAllByRole('button', { name: /^bar 1, 1/ })).toHaveLength(division);
  tap('Done');
  expect(button('Notes ' + division)).toBeTruthy();
});

it('hides the similar bar offer until Escape, forgets an unfinished start and closes correcting last', async () => {
  const { selection } = await setup([], [[0, 'kick', 1, 1], [2, 'kick', 1, 1]]);
  tap('Snare, 1');
  expect(button('Choose bars')).toBeTruthy();
  open();
  expect(screen.queryByText('Choose bars')).toBeNull();
  tap('bar 1, 1');
  escape();
  expect(selection()).toBeNull();
  expect(button('Choose bars')).toBeTruthy();
  open();
  expect(status()).toBe(first);
  escape();
  escape();
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('preserves the division across a wedge but resets it when leaving the drum grid for another bar', async () => {
  await setup();
  tap('Notes 4');
  open();
  tap('bar 1, 1 place 2 of 6');
  tap('Next bar');
  tap('bar 2, 1');
  tap(/^Start/);
  expect(button('bar 1, 1 place 2 of 6, starts here')).toBeTruthy();
  tap('Done');
  expect(button('Notes 6')).toBeTruthy();
  tap('Next bar');
  tap('Previous bar');
  expect(button('Notes 4')).toBeTruthy();
});

it('swallows a hold release retargeted to the wedge button', async () => {
  const { queued } = await setup([], [[0, 'kick', 1, 1]]);
  const field = button('Kick, 1');
  fireEvent.pointerDown(field, { button: 0, pointerType: 'touch', pointerId: 1 });
  act(() => vi.advanceTimersByTime(400));
  fireEvent.pointerUp(field);
  open();
  expect(screen.getByRole('heading', { name: 'Kick at 1' })).toBeTruthy();
  expect(screen.queryByText(first)).toBeNull();
  expect(queued()).toEqual([]);
});

it('undoes from the open screen and discards a pending start on leaving correction', async () => {
  const { selection, queued } = await setup([existing]);
  open();
  tap('Undo');
  expect(status()).toBe(first);
  tap('bar 1, 1');
  tap('Done correcting');
  expect(selection()).toBeNull();
  expect(queued()).toEqual([expect.objectContaining({ say: 'undo', of: 's' })]);
});

it('keeps keyboard focus in the editor on open, removal and return', async () => {
  await setup([existing]);
  button('Louder, softer').focus();
  open();
  expect(document.activeElement).toBe(button('bar 1, 1'));
  tap('bar 1, 1 e');
  button('Remove').focus();
  tap('Remove');
  expect(document.activeElement).toBe(button('bar 1, 1'));
  tap('Done');
  expect(document.activeElement).toBe(button('Louder, softer'));
});

it('leaves undo untouched when tapping the endpoint already in place', async () => {
  const { queued } = await setup([existing]);
  open();
  tap('bar 1, 1 e');
  tap('bar 1, 1 a, ends here');
  tap(/^Start/);
  tap('bar 1, 1 e, starts here');
  expect(queued()).toEqual([]);
});

it('recognizes a shared count despite rounding between subdivisions', async () => {
  const { queued } = await setup([{ ...existing, t: 0.25 + Number.EPSILON }]);
  open();
  tap('bar 1, 1 &');
  expect(button('Remove')).toBeTruthy();
  expect(button('bar 1, 1 &, starts here')).toBeTruthy();
  tap('bar 1, 1 &, starts here');
  expect(status()).toBe(same);
  tap(/^Start/);
  tap('bar 1, 1 &, starts here');
  expect(queued()).toEqual([]);
});
