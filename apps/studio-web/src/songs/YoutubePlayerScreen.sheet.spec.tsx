import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { DrumSheet } from '@tempodojo/core-drumsheet';
import type { SheetView } from '@tempodojo/notation';
import { FakeEngine } from '../metronome/test-utils';
import { FakeSplitPlayer, fakeStem, fakeStemApi, stemSong } from '../stem/test-utils';
import { StemSongScreen } from '../stem/StemSongScreen';
import type { SheetTools } from '../stem/useDrumSheet';
import { fakeFactories, songRow } from './test-utils';
import type { PlayerFactories, StemLibrary } from './types';
import { YoutubePlayerScreen } from './YoutubePlayerScreen';

const sheet: DrumSheet = {
  unit: 4,
  bars: [0, 2, 4, 6].map((from, i) => ({
    number: 25 + i, from, to: from + 2, steady: true,
    beats: [0, 0.5, 1, 1.5].map(t => ({ t: from + t, places: [{ notes: [] }] })),
  })),
};
const song = songRow('local', {
  kind: 'youtube', youtubeId: 'dQw4w9WgXcQ', stem: { id: 'split', drums: false, ready: true },
  bpm: 120, loop: { kind: 'time', startSec: 5, endSec: 7 },
});

function fakes() {
  const library: StemLibrary = {
    loaded: true, songs: [song], rename: vi.fn(), update: vi.fn(), touch: vi.fn(), remove: vi.fn(), file: vi.fn(),
    fill: vi.fn().mockResolvedValue(undefined), setStem: vi.fn(), setFound: vi.fn(),
    importFile: vi.fn(), addYoutube: vi.fn(),
  };
  const { factories } = fakeFactories();
  const player = new FakeSplitPlayer();
  const open = vi.fn(() => player);
  const view = {
    show: vi.fn(), follow: vi.fn(), setLoop: vi.fn(), setLayout: vi.fn(), setBar: vi.fn(),
    onTap: vi.fn<SheetView['onTap']>(() => vi.fn()), destroy: vi.fn(),
  };
  const create = vi.fn<NonNullable<PlayerFactories['sheet']>>(async () => view);
  const engine = new FakeEngine();
  const props = {
    song, library, players: { ...factories, split: open, sheet: create }, engine,
    exercises: [], onBack: vi.fn(), onOpenExercise: vi.fn(),
  };
  return { props, engine, player, open, create, view };
}

async function setup(patch: Partial<SheetTools> = {}, normal = false) {
  const f = fakes();
  const tools: SheetTools = {
    writes: false,
    state: 'ready', doubt: null, sheet, marks: [], sheetWith: () => sheet, grey: 0, canUndo: false,
    look: vi.fn(), say: vi.fn(), undo: vi.fn(), ...patch,
  };
  const split = {
    open: f.open, shift: 3, drums: false,
    onNormal: vi.fn(), onDrums: vi.fn(), onLost: vi.fn(), onEnterCode: vi.fn(),
  };
  const finding = {
    found: {
      state: 'ready' as const, run: 'a', shift: 3, duration: 8, beats: [], mine: null,
      list: [{ id: 'one', start: 0, kind: 'chorus' as const, name: 'Chorus 1' }],
      unsent: [], undo: [], drums: { changes: [], fills: [] },
    },
    change: vi.fn(), undo: vi.fn(), right: vi.fn(), look: vi.fn(),
  };
  const tree = (next: SheetTools) => (
    <YoutubePlayerScreen {...f.props} split={normal ? undefined : split} finding={finding} tools={next} />
  );
  const page = render(tree(tools));
  await tick(250);
  const box = page.container.querySelector('.yt-video-box') as HTMLElement;
  return { ...f, ...page, box, tools, change: (next: Partial<SheetTools>) => page.rerender(tree({ ...tools, ...next })) };
}

const button = (name: string) => screen.getByRole('button', { name });
const click = (name: string) => fireEvent.click(button(name));
const tick = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('Drum sheet on the song page', () => {
  it('offers no sheet with normal video or an absent draft', async () => {
    const normal = await setup({}, true);
    expect(screen.queryByRole('button', { name: 'Sheet' })).toBeNull();
    normal.unmount();
    await setup({ state: 'absent', sheet: null });
    expect(screen.queryByRole('button', { name: 'Sheet' })).toBeNull();
    click('Fill screen');
    expect(screen.queryByRole('button', { name: 'Sheet' })).toBeNull();
  });

  it.each([false, true])('pauses the picture before hiding it, keeps the same player and focus (playing %s)', async playing => {
    const { player, open, box, create, view } = await setup();
    const slot = box.firstElementChild;
    const calls: boolean[] = [];
    player.showPicture.mockImplementation(() => calls.push(Boolean(box.hidden)));
    expect(create).not.toHaveBeenCalled();
    if (playing) click('Play');
    player.t = 5.25;
    click('Sheet');
    expect(box.hidden).toBe(true);
    expect(document.activeElement).toBe(button('Video'));
    await tick();
    await tick(32);
    expect(view.show).toHaveBeenCalledWith(sheet);
    expect(view.follow).toHaveBeenCalledWith(2.25, playing);
    expect(screen.getByText('Bar 26').parentElement?.textContent).toBe('Bar 26 · Chorus 1');
    expect(button('Correct')).toBeTruthy();
    player.t = 7.125;
    await tick(80);
    expect(view.follow).toHaveBeenLastCalledWith(4.125, playing);
    expect(screen.getByText('Bar 27')).toBeTruthy();
    click('Video');
    expect(box.hidden).toBe(false);
    expect(box.firstElementChild).toBe(slot);
    expect(document.activeElement).toBe(button('Sheet'));
    expect(player.showPicture.mock.calls).toEqual([[false], [true]]);
    expect(calls).toEqual([false, false]);
    expect(player.play).toHaveBeenCalledTimes(playing ? 1 : 0);
    expect(player.pause).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledTimes(1);
    expect(view.destroy).toHaveBeenCalledOnce();
    view.follow.mockClear();
    await tick(100);
    expect(view.follow).not.toHaveBeenCalled();
  });

  it('uses split times for the tint and taps, dropping the loop at B or before A', async () => {
    const { view, player } = await setup();
    click('Sheet');
    await tick();
    expect(view.setLoop).toHaveBeenLastCalledWith(null);
    const loop = screen.getByRole('checkbox', { name: 'Loop' });
    fireEvent.click(loop);
    expect(view.setLoop).toHaveBeenLastCalledWith({ a: 2, b: 4 });
    const tap = view.onTap.mock.calls[0][0];
    act(() => tap(2.5));
    expect(player.seek).toHaveBeenLastCalledWith(5.5);
    expect(player.setLoop).toHaveBeenLastCalledWith({ a: 5, b: 7 });
    act(() => tap(4));
    expect(player.seek).toHaveBeenLastCalledWith(7);
    expect(view.setLoop).toHaveBeenLastCalledWith(null);
    fireEvent.click(loop);
    act(() => tap(1));
    expect(player.seek).toHaveBeenLastCalledWith(4);
    expect(player.setLoop).toHaveBeenLastCalledWith(null);
  });

  it('keeps the sheet through fullscreen and rotation and wakes the timeline the same way in both views', async () => {
    const { player, create, box } = await setup();
    click('Sheet');
    await tick();
    click('Fill screen');
    expect(button('Video').closest('.fill-right')).toBeTruthy();
    fireEvent(window, new Event('orientationchange'));
    click('Play');
    await tick(3100);
    const strip = document.querySelector('.fill-left');
    expect(strip?.getAttribute('data-dimmed')).toBe('true');
    // Nothing of ours lies over the notes: a press on them wakes.
    expect(document.querySelector('.fill-touch')).toBeNull();
    fireEvent.pointerDown(document.querySelector('.sheet-stage') as HTMLElement);
    expect(strip?.getAttribute('data-dimmed')).toBeNull();
    click('Exit fill screen');
    expect(button('Video').closest('.song-head')).toBeTruthy();
    expect(create).toHaveBeenCalledOnce();
    expect(box.hidden).toBe(true);
    click('Fill screen');
    click('Video');
    await tick(3100);
    expect(document.querySelector('.fill-left')?.getAttribute('data-dimmed')).toBe('true');
    expect(box.hidden).toBe(false);
    expect(player.showPicture).toHaveBeenLastCalledWith(true);
  });

  it('taps the first and last beats of a scrolled row when fullscreen turns the phone', async () => {
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('innerHeight', 844);
    const { create, player, view } = await setup();
    click('Sheet');
    await tick();
    click('Fill screen');
    expect(screen.getByRole('main').getAttribute('data-turned')).toBe('true');

    // Stand in for alphaTab's press and release relative to its full drawing surface.
    const canvas = document.createElement('div');
    canvas.className = 'at-surface';
    create.mock.calls[0][0].append(canvas);
    const rect = new DOMRect(-1410, 64, 2000, 716);
    canvas.getBoundingClientRect = () => rect;
    const tap = view.onTap.mock.calls[0][0];
    canvas.addEventListener('mousedown', () => {
      document.addEventListener('mouseup', (e) => {
        expect(e.pageY - rect.top).toBe(280);
        const beat = Math.floor((e.pageX - rect.left - 38) / 80);
        tap(beat / 2);
      }, { once: true, capture: true });
    }, true);
    for (const beat of [0, 7]) {
      const point = { clientX: 310, clientY: 64 + 38 + (beat + 0.5) * 80 };
      fireEvent.mouseDown(canvas, point);
      fireEvent.mouseUp(canvas, point);
      fireEvent.click(canvas, point);
    }
    expect(player.seek.mock.calls).toEqual([[3], [6.5]]);
  });

  it('keeps Space for playback after a pointer switch and for the button after Tab', async () => {
    const { player } = await setup();
    fireEvent.pointerDown(button('Sheet'));
    click('Sheet');
    await tick();
    const target = button('Video');
    expect(fireEvent.keyDown(target, { key: ' ' })).toBe(false);
    fireEvent.keyUp(target, { key: ' ' });
    expect(player.play).toHaveBeenCalledOnce();
    fireEvent.keyDown(target, { key: 'Tab' });
    expect(fireEvent.keyDown(target, { key: ' ' })).toBe(true);
    expect(player.pause).not.toHaveBeenCalled();
    fireEvent.pointerDown(target);
  });

  it('shows the large count over the sheet, including in fullscreen', async () => {
    const { player, engine } = await setup();
    click('Sheet');
    await tick();
    click('Song options');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Count-in' }));
    click('Done');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Loop' }));
    click('Play');
    await tick(250);
    player.t = 7;
    await tick(250);
    act(() => engine.emit({ bar: 0, pulse: 2, sub: 0 }));
    expect(document.querySelector('.sheet-stage .stage-count')?.textContent).toBe('3');
    click('Fill screen');
    expect(document.querySelector('.sheet-stage .stage-count')?.textContent).toBe('3');
    expect(document.querySelector('.fill-count')).toBeNull();
  });

  it('checks while waiting and draws a newly arrived draft without another press', async () => {
    const { tools, change, view, create } = await setup({ state: 'waiting', sheet: null });
    click('Sheet');
    expect(screen.getByText("The drum sheet isn't written yet.")).toBeTruthy();
    expect(tools.look).toHaveBeenCalledOnce();
    await tick(30_000);
    expect(tools.look).toHaveBeenCalledTimes(2);
    expect(create).not.toHaveBeenCalled();
    change({ state: 'ready', sheet });
    await tick();
    expect(view.show).toHaveBeenCalledWith(sheet);
    await tick(30_000);
    expect(tools.look).toHaveBeenCalledTimes(2);
  });

  it('explains a failed draft and restores focus on Back to the video', async () => {
    const { box } = await setup({ state: 'none', sheet: null });
    click('Sheet');
    expect(screen.getByText("STEM couldn't write this drum sheet.")).toBeTruthy();
    expect(screen.queryByText('Show it anyway')).toBeNull();
    click('Back to the video');
    expect(box.hidden).toBe(false);
    expect(document.activeElement).toBe(button('Sheet'));
  });

  it.each(['soft', 'few', 'bars'] as const)('explains %s and remembers Show it anyway for this visit', async doubt => {
    const { create, unmount } = await setup({ state: 'doubtful', doubt });
    click('Sheet');
    expect(screen.getByText(doubt === 'bars'
      ? "STEM can't find steady bars in this song."
      : 'No drum sheet for this song.')).toBeTruthy();
    expect(create).not.toHaveBeenCalled();
    click('Show it anyway');
    await tick();
    click('Video');
    click('Sheet');
    await tick();
    expect(create).toHaveBeenCalledTimes(2);
    unmount();
    await setup({ state: 'doubtful', doubt });
    click('Sheet');
    expect(button('Show it anyway')).toBeTruthy();
  });

  it('offers retry and a way back on a failed import and destroys a late view', async () => {
    const { create, view } = await setup();
    create.mockRejectedValueOnce(new Error('Unavailable'));
    click('Sheet');
    expect(screen.getByText('Loading the sheet…')).toBeTruthy();
    await tick();
    expect(screen.getByText('The sheet could not be loaded.')).toBeTruthy();
    expect(button('Back to the video')).toBeTruthy();
    click('Try again');
    await tick();
    expect(view.show).toHaveBeenCalledOnce();
    click('Video');
    click('Sheet');
    click('Video');
    await tick();
    expect(view.destroy).toHaveBeenCalledTimes(2);
    expect(view.show).toHaveBeenCalledOnce();
  });

  it('reads colours on creation and again on a theme change, without reopening the split', async () => {
    const { create, open, unmount } = await setup();
    const root = document.documentElement;
    const style = document.createElement('style');
    style.textContent = ':root{--fg:white;--fg-dim:grey;--staff-line:black;--amber:orange;--lime:lime}:root[data-theme="day"]{--fg:navy}';
    document.head.append(style);
    try {
      click('Sheet');
      await tick();
      expect(create.mock.calls[0][1].colors).toMatchObject({
        note: 'white', barNumber: 'white', barLine: 'white', grey: 'grey', staffLine: 'black',
        cursor: 'orange', frame: 'lime', loop: expect.stringContaining('lime'), playingBar: expect.stringContaining('lime'),
      });
      await act(async () => { root.dataset.theme = 'day'; });
      expect(create.mock.calls[1][1].colors.note).toBe('navy');
      expect(open).toHaveBeenCalledOnce();
    } finally {
      unmount();
      style.remove();
      delete root.dataset.theme;
    }
  });
});

describe('Opening a STEM song', () => {
  it.each([false, true])('uses the loaded song and repository (older STEM %s)', async older => {
    const { props, view } = fakes();
    const news = { state: 'ready', run: 'first', marksAt: 0 } as const;
    const api = fakeStemApi(stemSong({
      id: 'split', duration: 16, shift: 3, sheet: older ? undefined : news,
      beats: Array.from({ length: 32 }, (_, i) => [i / 2, i % 4 ? 0 : 1]),
    }));
    api.sheet.mockResolvedValue({ ...news, hits: [[0, 'kick', 1, 0.9]], doubt: null, marks: [] });
    const sheets = { get: vi.fn().mockResolvedValue(undefined), update: vi.fn().mockResolvedValue(undefined), all: vi.fn() };
    render(<StemSongScreen {...props} sheets={sheets} stem={fakeStem({ api })} />);
    await tick();
    await tick();
    expect(api.song).toHaveBeenCalledOnce();
    expect(sheets.get).toHaveBeenCalledWith('local');
    if (older) {
      expect(api.sheet).not.toHaveBeenCalled();
      expect(screen.queryByRole('button', { name: 'Sheet' })).toBeNull();
    } else {
      expect(api.sheet).toHaveBeenCalledWith('split');
      click('Sheet');
      await tick();
      expect(view.show.mock.calls[0][0].bars[0].from).toBe(0);
    }
  });
});
