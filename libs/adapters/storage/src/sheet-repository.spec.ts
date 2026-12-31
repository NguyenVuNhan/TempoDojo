import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import type { Song } from '@tempodojo/core-songlab';
import { exportBackup, importBackup, readBackup } from './backup';
import { createDexieRepositories } from './repositories';
import type { StoredSheet } from './sheet-repository';

const song: Song = {
  id: 'local', title: 'Test', kind: 'youtube', youtubeId: 'video', fileId: null, fileName: null,
  bpm: null, sections: [], lastPercent: 100, trainer: null, createdAt: 1, lastOpenedAt: null,
};
const row: StoredSheet = {
  songId: song.id,
  answer: { state: 'ready', run: 'r', hits: [[0, 'kick', 1, 1]], marks: [], marksAt: 0, doubt: null },
  unsent: [{ id: 'm', say: 'draft', bar: [0, 2], at: 5, base: 'r' }],
  beats: [[0, 1], [1, 0]],
  duration: 2,
};

let n = 0;
async function seeded() {
  const repos = createDexieRepositories(`sheet-test-${++n}`);
  await repos.songs.put(song);
  await repos.sheets.update(song.id, () => row);
  return repos;
}

it('adds the sheet table without losing songs on upgrade from version 3', async () => {
  const old = new Dexie('sheet-upgrade');
  old.version(3).stores({ songs: 'id, lastOpenedAt', files: 'id' });
  await old.table('songs').put(song);
  old.close();
  const repos = createDexieRepositories('sheet-upgrade');
  expect(await repos.songs.get(song.id)).toEqual(song);
  expect(repos.db.verno).toBe(5);
  await repos.sheets.update(song.id, () => row);
  expect(await repos.sheets.get(song.id)).toEqual(row);
});

it('serializes changes and never recreates a sheet after song removal', async () => {
  const repos = await seeded();
  await Promise.all([1, 2].map(() => repos.sheets.update(song.id, now =>
    now && { ...now, duration: now.duration + 1 })));
  expect((await repos.sheets.get(song.id))?.duration).toBe(4);
  await repos.songs.remove(song.id);
  await repos.sheets.update(song.id, () => row);
  expect(await repos.sheets.all()).toEqual([]);
});

it('keeps sheets only for songs still in the replacement library', async () => {
  const repos = await seeded();
  await repos.songs.replaceAll([song]);
  expect(await repos.sheets.all()).toEqual([row]);
  await repos.songs.replaceAll([]);
  expect(await repos.sheets.all()).toEqual([]);
});

it('includes drafts, beat timing and outstanding corrections in a version 2 backup', async () => {
  const data = await readBackup(await exportBackup(await seeded()));
  expect(data.version).toBe(2);
  expect(data.sheets).toEqual([row]);
  const dest = createDexieRepositories('sheet-restored');
  await importBackup(dest, data);
  expect(await dest.sheets.all()).toEqual([row]);
  delete data.sheets;
  await importBackup(dest, data);
  expect(await dest.sheets.all()).toEqual([]);
  expect(await dest.songs.get(song.id)).toEqual(song);
});
