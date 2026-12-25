// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Song, WorkerState } from '../types';

type SongList = { songs: Song[]; worker: WorkerState };
const FakeSignedOut = vi.hoisted(() => class SignedOut extends Error {});
const mockApi = vi.hoisted(() => ({
  listSongs: vi.fn<(signal?: AbortSignal) => Promise<SongList>>(),
  addSong: vi.fn<(file: File, progress: (fraction: number) => void, signal: AbortSignal) => Promise<Song>>(),
  rename: vi.fn<(id: string, patch: { title: string; artist: string }) => Promise<Song>>(),
  remove: vi.fn<(id: string) => Promise<void>>(),
  retry: vi.fn<(id: string) => Promise<Song>>(),
}));
vi.mock('../api', () => ({ api: mockApi, SignedOut: FakeSignedOut }));

import { createUploads } from '../uploads';
import { Library } from './Library';
import { Menu } from './Menu';

function makeSong(index: number, overrides: Partial<Song> = {}): Song {
  return {
    id: `song-${index}`,
    title: `Song ${index}`,
    artist: `Artist ${index}`,
    duration: 180,
    frames: 180 * 44100,
    status: 'ready',
    progress: 100,
    error: null,
    addedAt: `2026-12-${String(23 - Math.min(index, 22)).padStart(2, '0')}T00:00:00Z`,
    openedAt: null,
    ...overrides,
  };
}

function makeNineSongs(overrides: Record<number, Partial<Song>> = {}): Song[] {
  return Array.from({ length: 9 }, (_, i) => makeSong(i + 1, overrides[i + 1]));
}

function renderLibrary({
  phone = false,
  uploads,
  menu = <Menu me={{ name: 'Alice', owner: true }} onPeople={vi.fn()} onSignOut={vi.fn()} />,
}: {
  phone?: boolean;
  uploads?: ReturnType<typeof createUploads>;
  menu?: import('react').ReactNode;
} = {}) {
  return render(
    <Library
      me={{ name: 'Alice', owner: true }}
      menu={menu}
      onOpen={vi.fn()}
      phone={phone}
      uploads={uploads}
    />,
  );
}

function titlesIn(element: Element): string[] {
  return [...element.querySelectorAll('.song-title')].map((node) => node.textContent ?? '');
}

describe('Library search and recently practised', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  test('shows search only when there are more than 8 songs and keeps it while non-empty', async () => {
    const user = userEvent.setup();
    mockApi.listSongs.mockResolvedValue({ songs: makeNineSongs().slice(0, 8), worker: 'ok' });
    const first = renderLibrary();
    await screen.findByText('Song 1');
    expect(screen.queryByRole('searchbox', { name: 'Search songs' })).toBeNull();
    first.unmount();

    const nine = makeNineSongs();
    mockApi.listSongs.mockResolvedValue({ songs: nine, worker: 'ok' });
    mockApi.remove.mockResolvedValue(undefined);
    renderLibrary();
    const search = await screen.findByRole('searchbox', { name: 'Search songs' });
    expect(search.getAttribute('placeholder')).toBe('Search songs');

    await user.type(search, 'Song');
    await user.click(screen.getByRole('button', { name: 'Delete Song 9' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
    expect(screen.getByRole('searchbox', { name: 'Search songs' })).toBe(search);

    await user.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(screen.queryByRole('searchbox', { name: 'Search songs' })).toBeNull();
  });

  test('filters songs, keeps uploads visible, shows no-match text, clears, and handles Escape', async () => {
    const user = userEvent.setup();
    const uploads = createUploads();
    mockApi.addSong.mockReturnValue(new Promise(() => {}));
    mockApi.listSongs.mockResolvedValue({
      songs: makeNineSongs({
        2: { title: 'Lối Nhỏ', artist: 'Đen Vâu' },
        5: { title: 'Blue Train', artist: 'John Coltrane' },
      }),
      worker: 'ok',
    });

    const { container } = renderLibrary({ uploads });
    const search = await screen.findByRole('searchbox', { name: 'Search songs' });
    fireEvent.drop(document.body, {
      dataTransfer: { files: [new File(['a'], 'Incoming.mp3', { type: 'audio/mpeg' })] },
    });
    expect(screen.getByText('Incoming.mp3')).toBeTruthy();

    await user.type(search, 'den vau');
    expect(titlesIn(container)).toEqual(['Incoming.mp3', 'Lối Nhỏ']);
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(search).toHaveProperty('value', '');
    expect(screen.getByText('Blue Train')).toBeTruthy();

    await user.type(search, 'zzz');
    expect(screen.getByText('No songs match "zzz".')).toBeTruthy();
    expect(titlesIn(container)).toEqual(['Incoming.mp3']);
    await user.click(within(container.querySelector('.library-no-match')!).getByRole('button', { name: 'Clear search' }));
    expect(search).toHaveProperty('value', '');

    await user.type(search, 'blue');
    expect(document.activeElement).toBe(search);
    await user.keyboard('{Escape}');
    expect(search).toHaveProperty('value', '');
    expect(document.activeElement).toBe(search);
    await user.keyboard('{Escape}');
    expect(document.activeElement).not.toBe(search);
  });

  test('announces match count politely 500 ms after typing stops', async () => {
    vi.useFakeTimers();
    mockApi.listSongs.mockResolvedValue({
      songs: makeNineSongs({
        1: { title: 'Alpha One' },
        2: { title: 'Alpha Two' },
      }),
      worker: 'ok',
    });
    const { container } = renderLibrary();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const search = screen.getByRole('searchbox', { name: 'Search songs' });
    const live = container.querySelector('[aria-live="polite"]')!;
    expect(live.textContent).toBe('');

    fireEvent.change(search, { target: { value: 'alp' } });
    await act(async () => vi.advanceTimersByTimeAsync(499));
    expect(live.textContent).toBe('');
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(live.textContent).toBe('2 songs match "alp".');

    fireEvent.change(search, { target: { value: 'alpha one' } });
    await act(async () => vi.advanceTimersByTimeAsync(500));
    expect(live.textContent).toBe('1 song matches "alpha one".');

    fireEvent.change(search, { target: { value: 'nope' } });
    await act(async () => vi.advanceTimersByTimeAsync(500));
    expect(live.textContent).toBe('No songs match "nope".');
  });

  test('focuses search on / only on PC when no field, menu, or dialog has focus', async () => {
    const user = userEvent.setup();
    mockApi.listSongs.mockResolvedValue({ songs: makeNineSongs(), worker: 'ok' });
    renderLibrary();
    const search = await screen.findByRole('searchbox', { name: 'Search songs' });

    await user.keyboard('/');
    expect(document.activeElement).toBe(search);

    await user.click(screen.getByRole('button', { name: 'Add from YouTube' }));
    const linkInput = screen.getByLabelText('YouTube link');
    expect(document.activeElement).toBe(linkInput);
    await user.keyboard('/');
    expect(document.activeElement).toBe(linkInput);
    await user.keyboard('{Escape}');

    await user.click(screen.getByRole('button', { name: 'Alice' }));
    const menuItem = screen.getByRole('menuitem', { name: 'People' });
    menuItem.focus();
    await user.keyboard('/');
    expect(document.activeElement).toBe(menuItem);
    await user.keyboard('{Escape}');

    await user.click(screen.getByRole('button', { name: 'Delete Song 1' }));
    const dialog = screen.getByRole('dialog');
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' });
    expect(document.activeElement).toBe(cancel);
    await user.keyboard('/');
    expect(document.activeElement).toBe(cancel);
    await user.keyboard('{Escape}');

    cleanup();
    renderLibrary({ phone: true });
    const phoneSearch = await screen.findByRole('searchbox', { name: 'Search songs' });
    await user.keyboard('/');
    expect(document.activeElement).not.toBe(phoneSearch);
  });

  test('groups up to 3 opened ready songs under Recently practised with no duplicates', async () => {
    const songs = makeNineSongs({
      2: { openedAt: 100 },
      5: { openedAt: 300 },
      6: { status: 'failed', openedAt: 500 },
      7: { status: 'waiting', openedAt: 400 },
      8: { openedAt: 200 },
      9: { openedAt: 50 },
    });
    mockApi.listSongs.mockResolvedValue({ songs, worker: 'ok' });
    const uploads = createUploads();
    mockApi.addSong.mockReturnValue(new Promise(() => {}));

    const { container } = renderLibrary({ uploads });
    await screen.findByText('Song 1');
    fireEvent.drop(document.body, {
      dataTransfer: { files: [new File(['a'], 'Upload.mp3', { type: 'audio/mpeg' })] },
    });

    const headings = screen.getAllByRole('heading', { level: 2 });
    expect(headings.map((h) => h.textContent)).toEqual(['Recently practised', 'Other songs']);
    const lists = container.querySelectorAll('ul.library-list');
    expect(lists).toHaveLength(2);
    expect(titlesIn(lists[0])).toEqual(['Song 5', 'Song 8', 'Song 2']);
    expect(titlesIn(lists[1])).toEqual([
      'Upload.mp3',
      'Song 1',
      'Song 3',
      'Song 4',
      'Song 6',
      'Song 7',
      'Song 9',
    ]);
  });

  test('shows no headings with 8 or fewer songs or when nothing ready has been opened', async () => {
    mockApi.listSongs.mockResolvedValue({
      songs: makeNineSongs({ 1: { openedAt: 100 } }).slice(0, 8),
      worker: 'ok',
    });
    const few = renderLibrary();
    await screen.findByText('Song 1');
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull();
    few.unmount();

    mockApi.listSongs.mockResolvedValue({
      songs: makeNineSongs({ 1: { status: 'failed', openedAt: 100 } }),
      worker: 'ok',
    });
    renderLibrary();
    await screen.findByText('Song 1');
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull();
  });

  test('keeps recent order across refreshes and recomputes when a song is removed, focusing in screen order', async () => {
    const user = userEvent.setup();
    const initial = makeNineSongs({
      2: { openedAt: 100 },
      5: { openedAt: 300 },
      8: { openedAt: 200 },
      9: { openedAt: 50 },
    });
    const refreshed = makeNineSongs({
      1: { openedAt: 999 },
      2: { openedAt: 400 },
      5: { openedAt: 10 },
      8: { openedAt: 200 },
      9: { openedAt: 50 },
    });
    mockApi.listSongs.mockResolvedValueOnce({ songs: initial, worker: 'ok' })
      .mockResolvedValue({ songs: refreshed, worker: 'ok' });
    mockApi.remove.mockResolvedValue(undefined);

    const { container } = renderLibrary();
    await screen.findByText('Song 1');
    const listsBefore = container.querySelectorAll('ul.library-list');
    expect(titlesIn(listsBefore[0])).toEqual(['Song 5', 'Song 8', 'Song 2']);

    await act(async () => window.dispatchEvent(new Event('focus')));
    const listsAfterRefresh = container.querySelectorAll('ul.library-list');
    expect(titlesIn(listsAfterRefresh[0])).toEqual(['Song 5', 'Song 8', 'Song 2']);

    // Delete the last recent song (Song 2); focus moves to the next song on screen (Song 1).
    await user.click(screen.getByRole('button', { name: 'Delete Song 2' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Song 1/ }));
  });
});
