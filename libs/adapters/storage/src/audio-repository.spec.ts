import 'fake-indexeddb/auto';
import Dexie from 'dexie';

import type { AudioIndex, AudioSong } from '@tempodojo/core-songlab';
import { createDexieRepositories, DuplicateAudioError } from './index';

const block = 1024 * 1024;
const bytes = new Uint8Array(2 * block + 3);
bytes.set([1, 2, 3, 4, 5], 2 * block - 2);
const file = new File([bytes], 'original.wav');
const index: AudioIndex = { version: 1, rate: 44100, delay: 0, padding: 0, points: [[0, 0, 0, 0]] };
const song: AudioSong = {
  id: 'a',
  title: 'Practice',
  kind: 'audio',
  fileId: 'original',
  fileName: file.name,
  youtubeId: null,
  bpm: 90,
  sections: [],
  lastPercent: 75,
  trainer: null,
  createdAt: 1,
  lastOpenedAt: null,
  audio: {
    format: 'wav',
    artist: '',
    size: file.size,
    sha256: 'a'.repeat(64),
    frames: 100,
    oneSec: null,
    countIn: false,
  },
};
const other = { ...song, id: 'b', fileId: 'second' };
const relink = { ...song, title: 'ignored', lastPercent: 100, fileId: 'new', fileName: 'new.wav' };
const signal = new AbortController().signal;
let repos: ReturnType<typeof createDexieRepositories>;
beforeEach(() => {
  repos = createDexieRepositories(crypto.randomUUID());
});
afterEach(async () => {
  await repos.db.delete();
});
const save = (row = song, abort = signal) => repos.audio.save(row, file, index, new Blob(['art']), abort);

it.each([1, 2, 3, 4])('upgradeFromFour preserves version %i', async (version) => {
  const old = new Dexie(repos.db.name);
  old.version(1).stores({ presets: 'id, updatedAt', kv: 'key' });
  if (version >= 2) old.version(2).stores({ progress: 'exerciseId, lastPracticedAt', events: 'id, at' });
  if (version >= 3) old.version(3).stores({ songs: 'id, lastOpenedAt', files: 'id' });
  if (version >= 4) old.version(4).stores({ sheets: 'songId' });
  const records: Record<string, object> = {
    presets: { id: 'p', updatedAt: 1 },
    kv: { key: 'k', value: 2 },
    progress: { exerciseId: 'e', lastPracticedAt: 3 },
    events: { id: 'event', at: 4 },
    songs: { id: 's', kind: 'gp', fileId: 'f' },
    files: { id: 'f', bytes: new Uint8Array([1]) },
    sheets: { songId: 's', beats: [[0, 1]] },
  };
  const tables = old.tables.map((table) => table.name);
  for (const name of tables) await old.table(name).put(records[name]);
  old.close();
  await repos.db.open();
  expect(repos.db.verno).toBe(5);
  for (const name of tables) expect(await repos.db.table(name).toArray()).toEqual([records[name]]);
});

it('abortAfterBlock discards staging and never publishes', async () => {
  const controller = new AbortController();
  repos.db.audioBlocks.hook('creating', function () {
    this.onsuccess = () => controller.abort();
  });
  await expect(save(song, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect(await repos.songs.list()).toEqual([]);
  expect(await repos.db.audioBlocks.count()).toBe(0);
  expect(await repos.db.audioFiles.count()).toBe(0);
});

it('quotaOnCommit rolls back publication and leaves the earlier copy playable', async () => {
  await save();
  repos.db.songs.hook('creating', () => {
    throw new DOMException('Full', 'QuotaExceededError');
  });
  await expect(save({ ...other, audio: { ...song.audio, sha256: 'b'.repeat(64) } })).rejects.toMatchObject({
    name: 'QuotaExceededError',
  });
  expect(await repos.songs.list()).toEqual([song]);
  expect(await repos.db.audioFiles.count()).toBe(1);
  expect(await repos.db.audioBlocks.count()).toBe(3);
  expect(await (await repos.audio.open(song.fileId))?.source.read(2 * block - 2, 5, signal)).toEqual(
    bytes.slice(-5),
  );
});

it('renameAndRelink preserves stored practice and replaces incomplete blocks', async () => {
  await save();
  await repos.db.audioBlocks.delete([song.fileId, 1]);
  expect(await repos.audio.open(song.fileId)).toBeUndefined();
  await save(relink);
  expect(await repos.songs.list()).toEqual([{ ...song, fileId: relink.fileId, fileName: relink.fileName }]);
  expect(await repos.audio.open(song.fileId)).toBeUndefined();
  expect(await repos.audio.open(relink.fileId)).toBeDefined();
  expect(await repos.db.audioBlocks.count()).toBe(3);
});

it('readAcrossBlock reads just the two needed blocks and clips at EOF', async () => {
  await save();
  const opened = await repos.audio.open(song.fileId);
  expect(opened?.index).toEqual(index);
  expect(await (await repos.audio.cover(song.fileId))?.text()).toBe('art');
  const read: number[] = [];
  repos.db.audioBlocks.hook('reading', (row) => {
    read.push(row.index);
    return row;
  });
  expect(await opened?.source.read(2 * block - 2, 20, signal)).toEqual(new Uint8Array([1, 2, 3, 4, 5]));
  expect(read).toEqual([1, 2]);
  expect(await opened?.source.read(file.size, 1, signal)).toHaveLength(0);
  await expect(opened?.source.read(0, 1, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
  expect(await repos.files.all()).toEqual([]);
  expect(await repos.db.files.count()).toBe(0);
});

it('deleteWithSheet removes all local audio data together', async () => {
  await save();
  await repos.db.sheets.put({
    songId: song.id,
    beats: [],
    duration: 1,
    unsent: [],
    answer: { state: 'ready', run: 'r', hits: [], marks: [], marksAt: 0, doubt: null },
  });
  await repos.songs.remove(song.id);
  expect(await repos.sheets.all()).toEqual([]);
  expect(await repos.songs.list()).toEqual([]);
  expect(await repos.db.audioFiles.count()).toBe(0);
  expect(await repos.db.audioBlocks.count()).toBe(0);
});

it('replaceAll retains referenced originals only', async () => {
  await save();
  await repos.songs.replaceAll([song]);
  expect(await repos.audio.open(song.fileId)).toBeDefined();
  await repos.songs.replaceAll([]);
  expect(await repos.db.audioFiles.count()).toBe(0);
  expect(await repos.db.audioBlocks.count()).toBe(0);
});

it('rejects a duplicate owner even when both saves race', async () => {
  const results = await Promise.allSettled([save(), save(other)]);
  const [winner] = await repos.songs.list();
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  const failure = results.find((r) => r.status === 'rejected');
  expect(failure?.reason).toBeInstanceOf(DuplicateAudioError);
  expect(failure?.reason).toMatchObject({ name: 'DuplicateAudioError', songId: winner.id });
  expect(await repos.audio.find(song.audio.sha256)).toEqual(winner);
  expect(await repos.db.audioFiles.count()).toBe(1);
  expect(await repos.db.audioBlocks.count()).toBe(3);
});

it('finds and protects the owner even without a local original', async () => {
  await repos.songs.put(song);
  expect(await repos.audio.find(song.audio.sha256)).toEqual(song);
  await expect(save(other)).rejects.toMatchObject({ name: 'DuplicateAudioError', songId: song.id });
  expect(await repos.db.audioBlocks.count()).toBe(0);
  await save(relink);
  expect(await repos.songs.list()).toEqual([{ ...song, fileId: relink.fileId, fileName: relink.fileName }]);
});

it('same ID and complete file leaves the stored row and blocks untouched', async () => {
  await save();
  repos.db.audioBlocks.hook('creating', () => {
    throw new Error('unexpected write');
  });
  await save(relink);
  expect(await repos.songs.list()).toEqual([song]);
  expect(await repos.audio.open(song.fileId)).toBeDefined();
});

it('rejects a different digest for an existing ID', async () => {
  await save();
  await expect(save({ ...relink, audio: { ...song.audio, sha256: 'c'.repeat(64) } })).rejects.toMatchObject({
    name: 'Error',
  });
  expect(await repos.songs.list()).toEqual([song]);
  expect(await repos.audio.open(song.fileId)).toBeDefined();
});

it('restart removes abandoned staging but skips a session locked by another tab', async () => {
  const { db } = repos;
  for (const session of ['live', 'dead']) {
    await db.audioFiles.add({ fileId: session, sha256: session, session, ready: false });
    await db.audioBlocks.add({ fileId: session, index: 0, bytes: file.slice(0, block) });
    await db.restoreRows.add({ session, kind: 'song', id: 'a', value: song });
  }
  await navigator.locks.request(`tempodojo:${db.name}:audio:live`, async () => {
    const tab = createDexieRepositories(db.name);
    try {
      await tab.db.open();
      expect(await db.audioFiles.toCollection().primaryKeys()).toEqual(['live']);
      expect(await db.audioBlocks.toCollection().primaryKeys()).toEqual([['live', 0]]);
      expect(await db.restoreRows.toCollection().primaryKeys()).toEqual([['live', 'song', 'a']]);
    } finally {
      tab.db.close();
    }
  });
});

it('abort during publication rolls back both metadata and song', async () => {
  const controller = new AbortController();
  repos.db.songs.hook('creating', () => {
    controller.abort();
  });
  await expect(save(song, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect(await repos.songs.list()).toEqual([]);
  expect(await repos.db.audioFiles.count()).toBe(0);
  expect(await repos.db.audioBlocks.count()).toBe(0);
});

it('can relink when the same file key still has incomplete blocks', async () => {
  await save();
  await repos.db.audioBlocks.delete([song.fileId, 1]);
  await save();
  const opened = await repos.audio.open(song.fileId);
  expect(await opened?.source.read(2 * block - 2, 5, signal)).toEqual(bytes.slice(-5));
  await repos.songs.remove(song.id);
  expect(await repos.db.audioBlocks.count()).toBe(0);
});

it('concurrent retries with the same file ID publish once', async () => {
  await Promise.all([save(), save()]);
  expect(await repos.songs.list()).toEqual([song]);
  expect(await repos.db.audioBlocks.count()).toBe(3);
  expect(await repos.audio.open(song.fileId)).toBeDefined();
});

it('relinks when the metadata disappeared but old blocks remain', async () => {
  await save();
  await repos.db.audioFiles.delete(song.fileId);
  await save();
  expect(await repos.audio.open(song.fileId)).toBeDefined();
  expect(await repos.db.audioBlocks.count()).toBe(3);
});

it('still opens when the clean-up at start fails', async () => {
  const original = navigator.locks;
  await repos.db.open();
  await repos.db.audioFiles.add({ fileId: 'left', sha256: '', session: 'old', ready: false });
  repos.db.close();
  const request = () => Promise.reject(new Error('no locks here'));
  Object.defineProperty(navigator, 'locks', { value: { request }, configurable: true });
  const again = createDexieRepositories(repos.db.name);
  try {
    await expect(again.db.songs.count()).resolves.toBe(0);
  } finally {
    again.db.close();
    Object.defineProperty(navigator, 'locks', { value: original, configurable: true });
  }
});
