import 'fake-indexeddb/auto';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import type { Song } from '@tempodojo/core-songlab';
import { BACKUP_FILE, exportBackup, importBackup, readBackup } from './backup';
import { createDexieRepositories } from './repositories';

let n = 0;
const fresh = () => createDexieRepositories(`song-stem-test-${++n}`);

const baseSong = (id: string, patch: Partial<Song> = {}): Song => ({
  id,
  title: `Song ${id}`,
  kind: 'youtube',
  fileId: null,
  fileName: null,
  youtubeId: 'dQw4w9WgXcQ',
  bpm: 120,
  sections: [],
  lastPercent: 100,
  trainer: null,
  createdAt: 1,
  lastOpenedAt: null,
  ...patch,
});

describe('song stem storage and backup', () => {
  it('loads a song stored without stem unchanged', async () => {
    const r = fresh();
    const s = baseSong('a');
    await r.songs.put(s);

    const loaded = await r.songs.get('a');
    expect(loaded).toEqual(s);
    expect('stem' in loaded!).toBe(false);

    const listed = await r.songs.list();
    expect(listed).toEqual([s]);
    expect('stem' in listed[0]).toBe(false);
  });

  it('restores a version 2 backup made without stem to equal songs', async () => {
    const s = baseSong('a');
    const json = JSON.stringify({
      version: 2,
      exportedAt: 10,
      presets: [],
      lastSettings: null,
      progress: [],
      events: [],
      prefs: { weeklyTarget: { sessions: 4, minutes: 120 }, hasDoublePedal: false },
      songs: [s],
      files: [],
    });

    const data = await readBackup(zipSync({ [BACKUP_FILE]: strToU8(json) }));
    const r = fresh();
    await importBackup(r, data);

    const loaded = await r.songs.get('a');
    expect(loaded).toEqual(s);
    expect('stem' in loaded!).toBe(false);
  });

  it('preserves stem across backup export and import', async () => {
    const a = fresh();
    const withStem = baseSong('y', { stem: { id: 'stem-1', drums: false, ready: true } });
    await a.songs.put(withStem);

    const data = await readBackup(await exportBackup(a, () => 42));
    const b = fresh();
    await importBackup(b, data);

    expect(await b.songs.get('y')).toEqual(withStem);
  });

  it('excludes the kv stem entry from tempodojo.json and keeps it across importBackup', async () => {
    const a = fresh();
    await a.kv.set('stem', { name: 'Max' });

    const zip = await exportBackup(a, () => 42);
    const entries = unzipSync(zip);
    const text = strFromU8(entries[BACKUP_FILE]);
    expect(text).not.toContain('Max');
    expect(text).not.toContain('"stem"');

    const data = await readBackup(zip);
    await importBackup(a, data);
    expect(await a.kv.get('stem')).toEqual({ name: 'Max' });

    const b = fresh();
    await b.kv.set('stem', { name: 'Max' });
    await importBackup(b, data);
    expect(await b.kv.get('stem')).toEqual({ name: 'Max' });
  });
});
