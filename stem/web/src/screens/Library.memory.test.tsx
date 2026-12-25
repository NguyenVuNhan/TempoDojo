// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Song, WorkerState } from '../types';

type SongList = { songs: Song[]; worker: WorkerState };
const FakeSignedOut = vi.hoisted(() => class SignedOut extends Error {});
const mockApi = vi.hoisted(() => ({
  listSongs: vi.fn<(signal?: AbortSignal) => Promise<SongList>>(),
  rename: vi.fn<(id: string, patch: { title: string; artist: string }) => Promise<Song>>(),
  remove: vi.fn<(id: string) => Promise<void>>(),
  retry: vi.fn<(id: string) => Promise<Song>>(),
}));
const mockKeep = vi.hoisted(() => ({
  onlyThese: vi.fn<(ids: string[]) => Promise<void>>().mockResolvedValue(undefined),
}));
vi.mock('../api', () => ({ api: mockApi, SignedOut: FakeSignedOut }));
vi.mock('../audio/keep', () => ({ keptAudio: mockKeep }));

import { createLibraryMemory, type LibraryMemory } from '../libraryMemory';
import { Library } from './Library';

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

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function titlesIn(element: Element): string[] {
  return [...element.querySelectorAll('.song-title')].map((node) => node.textContent ?? '');
}

function renderLibrary(memory: LibraryMemory, onOpen = vi.fn()) {
  return render(
    <Library
      me={{ name: 'Alice', owner: true }}
      menu={<button type="button">Alice</button>}
      onOpen={onOpen}
      memory={memory}
    />,
  );
}

describe('Library memory and sticky header', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockKeep.onlyThese.mockResolvedValue(undefined);
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  test('restores list, search, and scroll without a loading state, and still calls keptAudio.onlyThese on refresh', async () => {
    const user = userEvent.setup();
    const memory = createLibraryMemory();
    const songs = makeNineSongs({ 3: { title: 'Blue Train' } });
    mockApi.listSongs.mockResolvedValueOnce({ songs, worker: 'away' });

    const first = renderLibrary(memory);
    const search = await screen.findByRole('searchbox', { name: 'Search songs' });
    await user.type(search, 'blue');
    expect(mockKeep.onlyThese).toHaveBeenCalledTimes(1);

    Object.defineProperty(window, 'scrollY', { value: 240, configurable: true });
    fireEvent.scroll(window);
    expect(first.container.querySelector('header.library-header')?.classList.contains('library-header-scrolled')).toBe(true);
    first.unmount();

    const pending = deferred<SongList>();
    mockApi.listSongs.mockReturnValueOnce(pending.promise);
    vi.useFakeTimers();
    const second = renderLibrary(memory);
    expect(screen.getByText('Blue Train')).toBeTruthy();
    expect(screen.getByRole<HTMLInputElement>('searchbox', { name: 'Search songs' }).value).toBe('blue');
    expect(window.scrollTo).toHaveBeenCalledWith(0, 240);
    expect(second.container.querySelector('header.library-header')?.classList.contains('library-header-scrolled')).toBe(true);

    await act(async () => vi.advanceTimersByTimeAsync(500));
    expect(screen.queryByText('Loading songs…')).toBeNull();

    await act(async () => pending.resolve({ songs, worker: 'ok' }));
    expect(mockKeep.onlyThese).toHaveBeenCalledTimes(2);
  });

  test('focuses the opened song with preventScroll and puts it first in Recently practised without reshuffling on refresh', async () => {
    const user = userEvent.setup();
    const memory = createLibraryMemory();
    const initial = makeNineSongs({
      2: { openedAt: 100 },
      5: { openedAt: 300 },
      8: { openedAt: 200 },
      9: { openedAt: null },
    });
    const refreshed = makeNineSongs({
      1: { openedAt: 999 },
      2: { openedAt: 100 },
      5: { openedAt: 300 },
      8: { openedAt: 200 },
      9: { openedAt: 500 },
    });
    const onOpen = vi.fn();
    mockApi.listSongs.mockResolvedValueOnce({ songs: initial, worker: 'ok' });

    const first = renderLibrary(memory, onOpen);
    await screen.findByText('Song 9');
    await user.click(screen.getByRole('button', { name: /^Song 9/ }));
    expect(onOpen).toHaveBeenCalledWith('song-9');
    first.unmount();

    const pending = deferred<SongList>();
    mockApi.listSongs.mockReturnValueOnce(pending.promise);
    const focusSpy = vi.spyOn(HTMLElement.prototype, 'focus');
    const second = renderLibrary(memory);

    const headings = screen.getAllByRole('heading', { level: 2 });
    expect(headings.map((h) => h.textContent)).toEqual(['Recently practised', 'Other songs']);
    const lists = second.container.querySelectorAll('ul.library-list');
    expect(titlesIn(lists[0])).toEqual(['Song 9', 'Song 5', 'Song 8']);
    expect(titlesIn(lists[1])).not.toContain('Song 9');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Song 9/ }));
    expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true });

    await act(async () => pending.resolve({ songs: refreshed, worker: 'ok' }));
    const listsAfter = second.container.querySelectorAll('ul.library-list');
    expect(titlesIn(listsAfter[0])).toEqual(['Song 9', 'Song 5', 'Song 8']);
  });

  test('clearing memory gives a normal first load', async () => {
    vi.useFakeTimers();
    const memory = createLibraryMemory();
    const songs = makeNineSongs();
    mockApi.listSongs.mockResolvedValueOnce({ songs, worker: 'ok' });

    const first = renderLibrary(memory);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByText('Song 1')).toBeTruthy();
    first.unmount();

    memory.clear();
    const pending = deferred<SongList>();
    mockApi.listSongs.mockReturnValueOnce(pending.promise);
    renderLibrary(memory);
    expect(screen.queryByText('Song 1')).toBeNull();
    expect(screen.queryByRole('searchbox', { name: 'Search songs' })).toBeNull();

    await act(async () => vi.advanceTimersByTimeAsync(300));
    expect(screen.getByText('Loading songs…')).toBeTruthy();

    await act(async () => pending.resolve({ songs, worker: 'ok' }));
    expect(screen.queryByText('Loading songs…')).toBeNull();
    expect(within(screen.getByRole('list')).getByText('Song 1')).toBeTruthy();
  });
});
