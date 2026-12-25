// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { SONG_LIMIT_TEXT } from '../songFiles';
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

import { Library } from './Library';

function makeSong(id: string, overrides: Partial<Song> = {}): Song {
  return {
    id,
    title: id,
    artist: 'Band',
    duration: 180,
    frames: 180 * 44100,
    status: 'ready',
    progress: 100,
    error: null,
    addedAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(),
    openedAt: null,
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function renderLibrary(phone = false) {
  return render(
    <Library
      me={{ name: 'Alice', owner: true }}
      menu={<button type="button">Alice</button>}
      onOpen={vi.fn()}
      phone={phone}
    />,
  );
}

describe('Library finishing touches', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    document.title = 'StemApp';
    mockApi.listSongs.mockResolvedValue({ songs: [], worker: 'ok' });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.title = 'StemApp';
  });

  test('shows full-window drop overlay only while dragging files on PC and never on phones', async () => {
    const pc = renderLibrary(false);
    await screen.findByRole('heading', { level: 2, name: 'Add a song to get started.' });
    const overlay = pc.container.querySelector('.drop-overlay')!;
    expect(overlay).toBeTruthy();
    expect(overlay.getAttribute('aria-hidden')).toBe('true');
    expect(overlay.classList.contains('drop-overlay-on')).toBe(false);
    expect(within(overlay as HTMLElement).getByText('Drop to add')).toBeTruthy();
    expect(within(overlay as HTMLElement).getByText(SONG_LIMIT_TEXT)).toBeTruthy();

    fireEvent.dragEnter(window, { dataTransfer: { types: ['text/plain'] } });
    expect(overlay.classList.contains('drop-overlay-on')).toBe(false);

    fireEvent.dragEnter(window, { dataTransfer: { types: ['Files'] } });
    expect(overlay.classList.contains('drop-overlay-on')).toBe(true);

    fireEvent.dragLeave(window, { dataTransfer: { types: ['Files'] } });
    expect(overlay.classList.contains('drop-overlay-on')).toBe(false);
    pc.unmount();

    const phone = renderLibrary(true);
    await screen.findByRole('heading', { level: 2, name: 'Add a song to get started.' });
    fireEvent.dragEnter(window, { dataTransfer: { types: ['Files'] } });
    expect(phone.container.querySelector('.drop-overlay')).toBeNull();
  });

  test('rename Save uses primary style and reads Saving… while saving', async () => {
    const user = userEvent.setup();
    const song = makeSong('track-1', { title: 'Original' });
    const pending = deferred<Song>();
    mockApi.listSongs.mockResolvedValue({ songs: [song], worker: 'ok' });
    mockApi.rename.mockReturnValueOnce(pending.promise);

    renderLibrary();
    await user.click(await screen.findByRole('button', { name: 'Rename Original' }));
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save.classList.contains('primary')).toBe(true);

    await user.click(save);
    expect(save.textContent).toBe('Saving…');
    expect((save as HTMLButtonElement).disabled).toBe(true);

    await act(async () => pending.resolve({ ...song, title: 'Renamed' }));
    expect(screen.getByText('Renamed')).toBeTruthy();
  });

  test('shows New only for ready, unopened (null), recent songs without changing .song-artist', async () => {
    const now = Date.now();
    const songs = [
      makeSong('new-song', { addedAt: new Date(now - 3 * 24 * 60 * 60 * 1000).toISOString(), openedAt: null }),
      makeSong('undefined-opened', { addedAt: new Date(now - 1 * 24 * 60 * 60 * 1000).toISOString(), openedAt: undefined }),
      makeSong('already-opened', { addedAt: new Date(now - 1 * 24 * 60 * 60 * 1000).toISOString(), openedAt: now - 1000 }),
      makeSong('too-old', { addedAt: new Date(now - 8 * 24 * 60 * 60 * 1000).toISOString(), openedAt: null }),
      makeSong('not-ready', { status: 'waiting', addedAt: new Date(now - 1 * 24 * 60 * 60 * 1000).toISOString(), openedAt: null }),
    ];
    mockApi.listSongs.mockResolvedValue({ songs, worker: 'ok' });

    renderLibrary();
    const newRow = (await screen.findByText('new-song')).closest('li')!;
    expect(newRow.querySelector('.song-new')?.textContent).toBe('New');
    expect(newRow.querySelector('.song-artist')?.textContent).toBe('Band');
    expect(newRow.querySelector('.song-open')?.contains(newRow.querySelector('.song-new'))).toBe(true);

    for (const id of ['undefined-opened', 'already-opened', 'too-old', 'not-ready']) {
      expect(screen.getByText(id).closest('li')!.querySelector('.song-new')).toBeNull();
    }
  });

  test('refreshes every 30 s while hidden with pending songs, updates title on ready, and restores it', async () => {
    vi.useFakeTimers();
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const pendingSong = makeSong('late-track', { title: 'Late Track', status: 'splitting', progress: 50 });
    const readySong = { ...pendingSong, status: 'ready' as const, progress: 100 };

    mockApi.listSongs
      .mockResolvedValueOnce({ songs: [pendingSong], worker: 'ok' })
      .mockResolvedValueOnce({ songs: [pendingSong], worker: 'ok' })
      .mockResolvedValueOnce({ songs: [readySong], worker: 'ok' })
      .mockResolvedValue({ songs: [readySong], worker: 'ok' });

    const view = renderLibrary();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockApi.listSongs).toHaveBeenCalledTimes(1);

    visibility.mockReturnValue('hidden');
    await act(async () => document.dispatchEvent(new Event('visibilitychange')));

    await act(async () => vi.advanceTimersByTimeAsync(29999));
    expect(mockApi.listSongs).toHaveBeenCalledTimes(1);
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(mockApi.listSongs).toHaveBeenCalledTimes(2);
    expect(document.title).toBe('StemApp');

    await act(async () => vi.advanceTimersByTimeAsync(30000));
    expect(mockApi.listSongs).toHaveBeenCalledTimes(3);
    expect(document.title).toBe('Ready: Late Track');

    // No more hidden requests now that nothing is pending.
    await act(async () => vi.advanceTimersByTimeAsync(60000));
    expect(mockApi.listSongs).toHaveBeenCalledTimes(3);

    visibility.mockReturnValue('visible');
    await act(async () => document.dispatchEvent(new Event('visibilitychange')));
    expect(document.title).toBe('StemApp');
    expect(mockApi.listSongs).toHaveBeenCalledTimes(4);

    // Also restores on unmount when still hidden.
    view.unmount();
  });
});
