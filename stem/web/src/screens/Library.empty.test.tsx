// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Song, WorkerState } from '../types';

type SongList = { songs: Song[]; worker: WorkerState };
const FakeSignedOut = vi.hoisted(() => class SignedOut extends Error {});
const mockApi = vi.hoisted(() => ({
  listSongs: vi.fn<(signal?: AbortSignal) => Promise<SongList>>(),
  addSong: vi.fn<(file: File, progress: (fraction: number) => void, signal: AbortSignal) => Promise<Song>>(),
}));
vi.mock('../api', () => ({ api: mockApi, SignedOut: FakeSignedOut }));

import { createLibraryMemory } from '../libraryMemory';
import { createUploads } from '../uploads';
import { Library } from './Library';

const EXPLANATION =
  'We split it into vocals, drums, bass, guitar, piano and other, so you can mute the part you play, loop the hard bits and slow them down. It usually takes a few minutes.';
const PC_OFF = "The PC is off right now. You can add songs already; they start when it's on.";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function renderLibrary(uploads = createUploads(), memory = createLibraryMemory()) {
  return render(
    <Library
      me={{ name: 'Alice', owner: true }}
      menu={<button type="button">Alice</button>}
      onOpen={vi.fn()}
      uploads={uploads}
      memory={memory}
    />,
  );
}

describe('EmptyLibrary', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockApi.listSongs.mockResolvedValue({ songs: [], worker: 'ok' });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  test('renders heading, explanation, and both buttons, and hides PC-off line when worker is ok or outdated', async () => {
    const first = renderLibrary();
    const heading = await screen.findByRole('heading', { level: 2, name: 'Add a song to get started.' });
    expect(heading.textContent).toBe('Add a song to get started.');
    expect(screen.getByText(EXPLANATION)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Choose a file' }).classList.contains('primary')).toBe(true);
    expect(screen.getByRole('button', { name: 'Paste a YouTube link' })).toBeTruthy();
    expect(screen.queryByText(PC_OFF)).toBeNull();
    first.unmount();

    mockApi.listSongs.mockResolvedValueOnce({ songs: [], worker: 'outdated' });
    renderLibrary();
    await screen.findByRole('heading', { level: 2, name: 'Add a song to get started.' });
    expect(screen.queryByText(PC_OFF)).toBeNull();
  });

  test('shows the PC-off line only when worker is away', async () => {
    mockApi.listSongs.mockResolvedValueOnce({ songs: [], worker: 'away' });
    renderLibrary();
    await screen.findByRole('heading', { level: 2, name: 'Add a song to get started.' });
    expect(screen.getByText(PC_OFF)).toBeTruthy();
  });

  test('Choose a file clicks the file input and Paste a YouTube link opens and focuses the field', async () => {
    const user = userEvent.setup();
    const { container } = renderLibrary();
    await screen.findByRole('heading', { level: 2, name: 'Add a song to get started.' });

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    const clickSpy = vi.spyOn(fileInput, 'click');
    await user.click(screen.getByRole('button', { name: 'Choose a file' }));
    expect(clickSpy).toHaveBeenCalledTimes(1);

    const pasteButton = screen.getByRole('button', { name: 'Paste a YouTube link' });
    await user.click(pasteButton);
    const linkInput = screen.getByLabelText('YouTube link');
    expect(document.activeElement).toBe(linkInput);

    pasteButton.focus();
    expect(document.activeElement).toBe(pasteButton);
    await user.click(pasteButton);
    expect(document.activeElement).toBe(linkInput);
  });

  test('disappears once an upload starts and stays hidden while loading, after failed load, or while searching', async () => {
    vi.useFakeTimers();
    const pending = deferred<SongList>();
    mockApi.listSongs.mockReturnValueOnce(pending.promise);
    const loadingView = renderLibrary();
    await act(async () => vi.advanceTimersByTimeAsync(300));
    expect(screen.queryByRole('heading', { level: 2, name: 'Add a song to get started.' })).toBeNull();
    loadingView.unmount();

    vi.useRealTimers();
    mockApi.listSongs.mockRejectedValueOnce(new Error('Offline'));
    const failedView = renderLibrary();
    await screen.findByRole('alert');
    expect(screen.queryByRole('heading', { level: 2, name: 'Add a song to get started.' })).toBeNull();
    failedView.unmount();

    const memory = createLibraryMemory();
    memory.saveSongs([], 'ok');
    memory.saveQuery('blue');
    mockApi.listSongs.mockResolvedValueOnce({ songs: [], worker: 'ok' });
    const searchView = renderLibrary(createUploads(), memory);
    expect(screen.getByText('No songs match "blue".')).toBeTruthy();
    expect(screen.queryByRole('heading', { level: 2, name: 'Add a song to get started.' })).toBeNull();
    searchView.unmount();

    mockApi.listSongs.mockResolvedValueOnce({ songs: [], worker: 'ok' });
    mockApi.addSong.mockReturnValue(new Promise(() => {}));
    renderLibrary();
    await screen.findByRole('heading', { level: 2, name: 'Add a song to get started.' });
    fireEvent.drop(document.body, {
      dataTransfer: { files: [new File(['a'], 'Track.mp3', { type: 'audio/mpeg' })] },
    });
    expect(screen.queryByRole('heading', { level: 2, name: 'Add a song to get started.' })).toBeNull();
  });
});
