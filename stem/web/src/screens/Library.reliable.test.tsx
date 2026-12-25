// @vitest-environment jsdom
import { act, cleanup, createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { DELETED, type Song, type WorkerState } from '../types';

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

import { createUploads, type Uploads } from '../uploads';
import { Library } from './Library';

const FIRST: Song = {
  id: 'song-1', title: 'First', artist: '', duration: 0, frames: 0,
  status: 'ready', progress: 100, error: null, addedAt: '2026-12-23T00:00:00Z',
};
const SECOND = { ...FIRST, id: 'song-2', title: 'Second' };
const ALBUM: SongList = { songs: [FIRST, SECOND], worker: 'ok' };
const TRACK = new File(['audio'], 'Track.mp3', { type: 'audio/mpeg' });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function renderLibrary({ uploads, phone = false }: { uploads?: Uploads; phone?: boolean } = {}) {
  return render(<Library me={{ name: 'Alice', owner: true }} menu={null} onOpen={vi.fn()} uploads={uploads} phone={phone} />);
}

function button(name: string) {
  return screen.getByRole('button', { name });
}

beforeEach(() => {
  vi.resetAllMocks();
  mockApi.listSongs.mockResolvedValue(ALBUM);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test('accepts a file dropped on the body and keeps its upload across visits', async () => {
  const pending = deferred<Song>();
  mockApi.addSong.mockReturnValue(pending.promise);
  const uploads = createUploads();
  const first = renderLibrary({ uploads });
  await screen.findByText('First');
  const drop = createEvent.drop(document.body, { dataTransfer: { files: [TRACK] } });
  fireEvent(document.body, drop);
  expect(drop.defaultPrevented).toBe(true);
  expect(button('Cancel upload of Track.mp3')).toBeTruthy();
  const [, progress, signal] = mockApi.addSong.mock.calls[0];

  first.unmount();
  expect(signal.aborted).toBe(false);
  progress(0.42);
  const second = renderLibrary({ uploads });
  expect(screen.getByText('Uploading, 42%')).toBeTruthy();
  await screen.findByText('First');
  await act(async () => pending.resolve({ ...FIRST, id: 'upload', title: 'Track', status: 'waiting' }));
  expect(screen.queryByRole('button', { name: 'Cancel upload of Track.mp3' })).toBeNull();
  expect(within(screen.getAllByRole('listitem')[0]).getByText('Track')).toBeTruthy();
  expect(second.container.querySelector('[aria-live="polite"]')?.textContent).toBe('Upload finished for "Track".');
});

test('ignores text drags and prevents file drops from opening while deleting', async () => {
  const user = userEvent.setup();
  renderLibrary();
  await screen.findByText('First');
  const text = createEvent.drop(document.body, { dataTransfer: { types: ['text/plain'] } });
  fireEvent(document.body, text);
  expect(text.defaultPrevented).toBe(false);
  await user.click(button('Delete First'));
  const file = createEvent.drop(document.body, { dataTransfer: { files: [TRACK] } });
  fireEvent(document.body, file);
  expect(file.defaultPrevented).toBe(true);
  expect(mockApi.addSong).not.toHaveBeenCalled();
});

test('keeps an upload error in its row and offers retry, cancel and dismiss', async () => {
  const user = userEvent.setup();
  const pending = deferred<Song>();
  mockApi.addSong.mockRejectedValueOnce(new Error('Connection lost.'))
    .mockReturnValueOnce(pending.promise).mockRejectedValueOnce(new Error('Connection lost.'));
  renderLibrary();
  await screen.findByText('First');
  fireEvent.drop(document.body, { dataTransfer: { files: [TRACK] } });
  const track = (await screen.findByText(TRACK.name)).closest('li')!;
  const error = await within(track).findByRole('alert');
  expect(error.textContent).toBe('Connection lost.');
  await user.click(button('Try Track.mp3 again'));
  expect(within(track).queryByRole('alert')).toBeNull();
  await user.click(button('Cancel upload of Track.mp3'));
  expect(mockApi.addSong.mock.calls[1][2].aborted).toBe(true);
  expect(screen.queryByText(TRACK.name)).toBeNull();
  fireEvent.drop(document.body, { dataTransfer: { files: [TRACK] } });
  await user.click(await screen.findByRole('button', { name: 'Dismiss Track.mp3' }));
  expect(screen.queryByText(TRACK.name)).toBeNull();
});

test('shows a retry after a failed first load and recovers when back online', async () => {
  mockApi.listSongs.mockRejectedValueOnce(new Error('Connection lost.'));
  renderLibrary();
  expect((await screen.findByRole('alert')).textContent).toBe('Connection lost.');
  expect(button('Try again')).toBeTruthy();
  expect(screen.queryByText('Add a song to get started.')).toBeNull();
  await act(async () => window.dispatchEvent(new Event('online')));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText('First')).toBeTruthy();
});

test('only shows the loading text after 300 ms and removes it after the first answer', async () => {
  vi.useFakeTimers();
  const pending = deferred<SongList>();
  mockApi.listSongs.mockReturnValueOnce(pending.promise);
  renderLibrary();
  await act(async () => vi.advanceTimersByTimeAsync(299));
  expect(screen.queryByText('Loading songs…')).toBeNull();
  await act(async () => vi.advanceTimersByTimeAsync(1));
  expect(screen.getByText('Loading songs…')).toBeTruthy();
  await act(async () => pending.resolve(ALBUM));
  expect(screen.queryByText('Loading songs…')).toBeNull();
});

test('refreshes every 30 seconds and on focus, skipping hidden and concurrent requests', async () => {
  vi.useFakeTimers();
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  const pending = deferred<SongList>();
  mockApi.listSongs.mockResolvedValueOnce(ALBUM).mockReturnValueOnce(pending.promise);
  await act(async () => { renderLibrary(); });
  await act(async () => vi.advanceTimersByTimeAsync(29999));
  expect(mockApi.listSongs).toHaveBeenCalledTimes(1);
  await act(async () => vi.advanceTimersByTimeAsync(1));
  expect(mockApi.listSongs).toHaveBeenCalledTimes(2);
  await act(async () => window.dispatchEvent(new Event('focus')));
  expect(mockApi.listSongs).toHaveBeenCalledTimes(2);
  await act(async () => pending.resolve(ALBUM));
  await act(async () => window.dispatchEvent(new Event('focus')));
  expect(mockApi.listSongs).toHaveBeenCalledTimes(3);

  visibility.mockReturnValue('hidden');
  await act(async () => vi.advanceTimersByTimeAsync(30000));
  expect(mockApi.listSongs).toHaveBeenCalledTimes(3);
  visibility.mockReturnValue('visible');
  await act(async () => document.dispatchEvent(new Event('visibilitychange')));
  expect(mockApi.listSongs).toHaveBeenCalledTimes(4);
});

test('shows stale status after two failed refreshes and clears it on success', async () => {
  renderLibrary();
  await screen.findByText('First');
  mockApi.listSongs.mockRejectedValueOnce(new Error('Offline')).mockRejectedValueOnce(new Error('Offline'));
  await act(async () => window.dispatchEvent(new Event('focus')));
  expect(screen.queryByText('Not updating. Trying again…')).toBeNull();
  await act(async () => window.dispatchEvent(new Event('focus')));
  expect(screen.getByText('Not updating. Trying again…')).toBeTruthy();
  expect(screen.getByText('First')).toBeTruthy();
  await act(async () => window.dispatchEvent(new Event('online')));
  expect(screen.queryByText('Not updating. Trying again…')).toBeNull();
});

test('shows paused progress for splitting and downloading when the worker is away', async () => {
  mockApi.listSongs.mockResolvedValue({
    songs: [
      { ...FIRST, status: 'splitting', progress: 42 },
      { ...SECOND, status: 'downloading', progress: 30 },
    ],
    worker: 'away',
  });
  renderLibrary();
  expect(await screen.findByText('Paused at 42%, waiting for the PC')).toBeTruthy();
  expect(screen.getByText('Paused, waiting for the PC')).toBeTruthy();
  for (const bar of screen.getAllByRole('progressbar')) {
    expect(bar.classList.contains('prog-paused')).toBe(true);
  }
});

test('announces a song becoming ready without announcing the initial list', async () => {
  mockApi.listSongs.mockResolvedValueOnce({ ...ALBUM, songs: [{ ...FIRST, status: 'splitting' }, SECOND] });
  const { container } = renderLibrary();
  await screen.findByText('First');
  const live = container.querySelector('[aria-live="polite"]');
  expect(live?.textContent).toBe('');
  await act(async () => window.dispatchEvent(new Event('focus')));
  expect(live?.textContent).toBe('"First" is ready.');
});

test('keeps a delete error in the dialog and returns focus to More on Escape', async () => {
  const user = userEvent.setup();
  mockApi.remove.mockRejectedValueOnce(new Error('The song is in use.'));
  renderLibrary({ phone: true });
  const more = await screen.findByRole('button', { name: 'More for First' });
  await user.click(more);
  await user.click(button('Delete First'));
  const dialog = screen.getByRole('dialog');
  expect(dialog.tagName).toBe('DIALOG');
  expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }));
  await user.tab({ shift: true });
  const confirm = within(dialog).getByRole('button', { name: 'Delete' });
  expect(document.activeElement).toBe(confirm);
  await user.click(confirm);
  expect((await within(dialog).findByRole('alert')).textContent).toBe('The song is in use.');
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(more);
});

test('treats an already deleted response as success and focuses the next song', async () => {
  const user = userEvent.setup();
  mockApi.remove.mockRejectedValueOnce(new Error(DELETED));
  renderLibrary();
  await user.click(await screen.findByRole('button', { name: 'Delete First' }));
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByText('First')).toBeNull();
  expect(document.activeElement).toBe(button('Second'));
});

test('returns focus to the rename button after Save and ignores older list data', async () => {
  const user = userEvent.setup();
  const pending = deferred<SongList>();
  mockApi.listSongs.mockResolvedValueOnce(ALBUM).mockReturnValueOnce(pending.promise);
  mockApi.rename.mockResolvedValueOnce({ ...FIRST, title: 'Updated' });
  renderLibrary();
  await user.click(await screen.findByRole('button', { name: 'Rename First' }));
  const title = screen.getByRole('textbox', { name: 'Title' });
  await user.clear(title);
  await user.type(title, 'Updated');
  await act(async () => window.dispatchEvent(new Event('focus')));
  await user.click(button('Save'));
  expect(document.activeElement).toBe(button('Rename Updated'));
  await act(async () => pending.resolve(ALBUM));
  expect(button('Rename Updated')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Rename First' })).toBeNull();
});

test('saves the first title before opening a second rename', async () => {
  const user = userEvent.setup();
  mockApi.rename.mockResolvedValueOnce({ ...FIRST, title: 'Updated' });
  renderLibrary();
  await user.click(await screen.findByRole('button', { name: 'Rename First' }));
  const title = screen.getByRole('textbox', { name: 'Title' });
  await user.clear(title);
  await user.type(title, 'Updated');
  await user.click(button('Rename Second'));
  expect(mockApi.rename).toHaveBeenCalledExactlyOnceWith(FIRST.id, { title: 'Updated', artist: '' });
  const second = screen.getByRole<HTMLInputElement>('textbox', { name: 'Title' });
  expect(second.value).toBe('Second');
  expect(document.activeElement).toBe(second);
  await user.click(button('Cancel'));
  expect(document.activeElement).toBe(button('Rename Second'));
});

test('keeps a failed first rename open with its error when switching rows', async () => {
  const user = userEvent.setup();
  mockApi.rename.mockRejectedValueOnce(new Error('Could not save right now.'));
  renderLibrary();
  await user.click(await screen.findByRole('button', { name: 'Rename First' }));
  const title = screen.getByRole<HTMLInputElement>('textbox', { name: 'Title' });
  await user.type(title, ' take');
  await user.click(button('Rename Second'));
  expect(within(title.closest('li')!).getByRole('alert').textContent).toBe('Could not save right now.');
  expect(title.value).toBe('First take');
  expect(document.activeElement).toBe(title);
});

test('shows retry errors in the song row and removes a song that was already deleted', async () => {
  const user = userEvent.setup();
  mockApi.listSongs.mockResolvedValue({ ...ALBUM, songs: [{ ...FIRST, status: 'failed' }, SECOND] });
  mockApi.retry.mockRejectedValueOnce(new Error('No connection.')).mockRejectedValueOnce(new Error(DELETED));
  renderLibrary();
  const first = (await screen.findByText('First')).closest('li')!;
  await user.click(button('Try again'));
  expect((await within(first).findByRole('alert')).textContent).toBe('No connection.');
  await user.click(button('Try again'));
  expect((await screen.findByRole('status')).textContent).toBe('"First" was already deleted.');
  expect(screen.queryByText('First')).toBeNull();
});

test('gives up on a refresh that never answers, so the next one can run', async () => {
  vi.useFakeTimers();
  mockApi.listSongs.mockResolvedValueOnce(ALBUM).mockImplementationOnce((signal) => new Promise((_, reject) => {
    signal!.addEventListener('abort', () => reject(new Error('Stopped.')));
  }));
  await act(async () => { renderLibrary(); });
  await act(async () => window.dispatchEvent(new Event('focus')));
  await act(async () => window.dispatchEvent(new Event('focus')));
  expect(mockApi.listSongs).toHaveBeenCalledTimes(2);
  await act(async () => vi.advanceTimersByTimeAsync(15000));
  await act(async () => window.dispatchEvent(new Event('focus')));
  expect(mockApi.listSongs).toHaveBeenCalledTimes(3);
});
