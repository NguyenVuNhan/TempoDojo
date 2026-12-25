import { beforeEach, expect, test, vi } from 'vitest';
import type { Song } from './types';

const FakeSignedOut = vi.hoisted(() => class SignedOut extends Error {});
const addSong = vi.hoisted(() => vi.fn<(
  file: File, onProgress: (fraction: number) => void, signal: AbortSignal,
) => Promise<Song>>());
vi.mock('./api', () => ({ api: { addSong }, SignedOut: FakeSignedOut }));

import { createUploads } from './uploads';

const SONG: Song = {
  id: 'song-1', title: 'Morning', artist: '', duration: 0, frames: 0,
  status: 'waiting', progress: 0, error: null, addedAt: '2026-12-23T00:00:00Z',
};
const file = (name = 'Morning.mp3') => new File(['audio'], name, { type: 'audio/mpeg' });

function pendingUpload() {
  let resolve!: (song: Song) => void;
  const promise = new Promise<Song>((done) => { resolve = done; });
  addSong.mockReturnValueOnce(promise);
  return resolve;
}

beforeEach(() => addSong.mockReset());

test('publishes upload progress and notifies subscribers when a song finishes', async () => {
  const resolve = pendingUpload();
  const uploads = createUploads();
  const changed = vi.fn();
  const finished = vi.fn();
  uploads.subscribe(changed);
  uploads.onFinished(finished);
  uploads.add([file()]);
  const progress = addSong.mock.calls[0][1];
  progress(0.426);
  expect(uploads.getSnapshot()).toEqual([{ id: 1, name: 'Morning.mp3', percent: 43, error: null, canRetry: true }]);
  resolve(SONG);
  await Promise.resolve();
  expect(uploads.getSnapshot()).toEqual([]);
  expect(changed).toHaveBeenCalledTimes(3);
  expect(finished).toHaveBeenCalledExactlyOnceWith(SONG);
});

test('cancels a running file and ignores late results and progress', async () => {
  const resolve = pendingUpload();
  const uploads = createUploads();
  const finished = vi.fn();
  uploads.onFinished(finished);
  uploads.add([file()]);
  const [, progress, signal] = addSong.mock.calls[0];
  uploads.cancel(uploads.getSnapshot()[0].id);
  expect(signal.aborted).toBe(true);
  progress(1);
  resolve(SONG);
  await Promise.resolve();
  expect(uploads.getSnapshot()).toEqual([]);
  expect(finished).not.toHaveBeenCalled();
});

test('keeps each failed file, retries it in place, and dismisses it', async () => {
  addSong.mockRejectedValueOnce(new Error('Connection lost.')).mockRejectedValueOnce(new Error('Connection lost.'));
  const uploads = createUploads();
  const original = file();
  uploads.add([original, file('Other.mp3')]);
  await Promise.resolve();
  const [first, second] = uploads.getSnapshot();
  expect(first.error).toBe('Connection lost.');
  expect(second.error).toBe('Connection lost.');
  const resolve = pendingUpload();
  uploads.retry(first.id);
  expect(addSong.mock.calls[2][0]).toBe(original);
  expect(uploads.getSnapshot()[0]).toEqual({ ...first, percent: 0, error: null });
  uploads.dismiss(second.id);
  expect(uploads.getSnapshot()).toHaveLength(1);
  resolve(SONG);
  await Promise.resolve();
  expect(uploads.getSnapshot()).toEqual([]);
});

test('clears a failed and a running upload and aborts the running request', async () => {
  addSong.mockRejectedValueOnce(new Error('Connection lost.'));
  const resolve = pendingUpload();
  const uploads = createUploads();
  uploads.add([file(), file('Other.mp3')]);
  await Promise.resolve();
  uploads.clear();
  expect(addSong.mock.calls[1][2].aborted).toBe(true);
  expect(uploads.getSnapshot()).toEqual([]);
  resolve(SONG);
  await Promise.resolve();
  expect(uploads.getSnapshot()).toEqual([]);
});

test('removes SignedOut failures silently', async () => {
  addSong.mockRejectedValueOnce(new FakeSignedOut());
  const uploads = createUploads();
  uploads.add([file()]);
  await Promise.resolve();
  expect(uploads.getSnapshot()).toEqual([]);
});
