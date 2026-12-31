import 'fake-indexeddb/auto';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import type { AudioIndex, AudioSong } from '@tempodojo/core-songlab';
import {
  createDexieRepositories,
  exportBackup,
  createArchive,
  type BackupMode,
} from './index';

const fresh = () => createDexieRepositories(crypto.randomUUID());
let a: ReturnType<typeof fresh>, b: typeof a;
const signal = new AbortController().signal;
const job = { signal, progress: () => undefined };
const bytes = new Uint8Array(1024 * 1024 + 3).fill(41);
const index: AudioIndex = {
  version: 1,
  rate: 44100,
  delay: 0,
  padding: 0,
  points: [[0, 0, 0, 0]],
};
const song: AudioSong = {
  id: 'song',
  title: 'Song',
  kind: 'audio',
  fileId: 'track',
  fileName: 'test.wav',
  youtubeId: null,
  bpm: 90,
  sections: [],
  lastPercent: 75,
  trainer: null,
  createdAt: 1,
  lastOpenedAt: null,
  audio: {
    format: 'wav',
    size: bytes.length,
    sha256: bytesToHex(sha256(bytes)),
    artist: '',
    frames: 100,
    oneSec: null,
    countIn: false,
  },
};
const save = (r: typeof a, row = song) =>
  r.audio.save(
    row,
    new File([bytes], 'test.wav'),
    index,
    new Blob(['cover']),
    signal,
  );
const archive = (r: typeof a) =>
  createArchive(r, async (source) => {
    expect(await source.read(bytes.length - 4, 4, signal)).toEqual(
      bytes.slice(-4),
    );
    return index;
  });
beforeEach(async () => {
  a = fresh();
  b = fresh();
  await b.kv.set('activation', 'secret');
  await b.events.add({
    id: 'old',
    type: 'play',
    at: 1,
    source: { kind: 'metronome' },
  });
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await a.db.delete();
  await b.db.delete();
});
const file = (data: Uint8Array) => new File([data.slice()], 'backup.zip');
async function write(mode: BackupMode = 'with-songs') {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  await archive(a).write(
    mode,
    new WritableStream({
      write(chunk) {
        parts.push(chunk.slice());
      },
    }),
    job,
  );
  return new File(parts, 'backup.zip');
}
const legacy = {
  version: 1,
  exportedAt: 42,
  presets: [],
  progress: [],
  events: [],
  prefs: {},
};
const oldZip = () =>
  zipSync({ 'tempodojo.json': strToU8(JSON.stringify(legacy)) }, { level: 0 });
async function refused(data: Uint8Array, code = 'corrupt') {
  await expect(archive(b).stage([file(data)], job)).rejects.toMatchObject({
    code,
  });
  expect(await b.db.events.get('old')).toBeTruthy();
  expect(await b.db.restoreRows.count()).toBe(0);
  expect(await b.db.audioBlocks.count()).toBe(0);
}
it('legacyOne', async () => {
  const r = await archive(b).stage([file(oldZip())], job);
  expect(r.exportedAt).toBe(42);
  await r.apply();
  expect(await b.presets.loadLast()).toBeNull();
  expect(await b.events.all()).toEqual([]);
  expect(await b.kv.get('activation')).toBe('secret');
}, 20000);
it('legacyTwoWithSheets', async () => {
  const video = {
    ...song,
    kind: 'youtube' as const,
    youtubeId: 'abc',
    fileId: null,
    audio: undefined,
    stem: { id: 'public', ready: true, drums: true },
  };
  await a.songs.put(video);
  await a.db.sheets.put({
    songId: song.id,
    answer: {
      state: 'ready',
      run: 'r',
      hits: [],
      marks: [],
      marksAt: 0,
      doubt: null,
    },
    unsent: [{ id: 'm', say: 'draft', bar: [0, 2], at: 5, base: 'r' }],
    beats: [[0, 1]],
    duration: 2,
  });
  await (await archive(b).stage([file(await exportBackup(a))], job)).apply();
  expect(await b.sheets.all()).toEqual(await a.sheets.all());
  expect((await b.songs.get(song.id))?.stem).toEqual(video.stem);
}, 20000);
it('withoutMusic', async () => {
  await save(a);
  await save(b, { ...song, id: 'other', fileId: 'local' });
  for (const kind of ['gp', 'pdf'] as const) {
    await a.files.put({
      id: kind,
      name: kind,
      type: kind,
      size: 3,
      bytes: bytes.slice(0, 3),
      addedAt: 1,
    });
    await a.songs.put({
      ...song,
      kind,
      id: kind,
      fileId: kind,
      audio: undefined,
    });
  }
  const zip = await write('without-songs');
  expect(
    Object.keys(unzipSync(new Uint8Array(await zip.arrayBuffer()))),
  ).toEqual(['tempodojo.json', 'records.ndjson', 'files/gp', 'files/pdf']);
  const r = await archive(b).stage([zip], job);
  expect(r.missing).toBe(0);
  await r.apply();
  expect(await b.songs.get(song.id)).toEqual(song);
  expect(await b.files.all()).toEqual(await a.files.all());
  expect((await b.audio.open(song.fileId))?.source.size).toBe(bytes.length);
  await b.db.audioFiles.clear();
  const missing = await archive(b).stage([zip], job);
  expect(missing.missing).toBe(1);
  await missing.discard();
}, 20000);
it('restoreInterrupted', async () => {
  await save(a, { ...song, stem: { id: 'private', drums: true, ready: true } });
  const zip = await write();
  const parts = [
    file(new Uint8Array(await zip.slice(0, 100).arrayBuffer())),
    file(new Uint8Array(await zip.slice(100).arrayBuffer())),
  ];
  const r = await archive(b).stage(parts, job);
  expect(await b.db.events.get('old')).toBeTruthy();
  expect(await b.audio.open(song.fileId)).toBeUndefined();
  await r.discard();
  expect(await b.db.audioBlocks.count()).toBe(0);
  const next = await archive(b).stage(parts, job);
  await next.apply();
  expect(await b.songs.get(song.id)).toEqual(song);
  expect(await b.audio.cover(song.fileId)).toBeUndefined();
  expect((await b.audio.open(song.fileId))?.index).toEqual(index);
  expect(await b.events.all()).toEqual([]);
  await archive(b).write('with-songs', new WritableStream(), job);
}, 20000);
it('cancelAtLastBlock', async () => {
  await save(a);
  const controller = new AbortController();
  const r = createArchive(b, async () => {
    controller.abort();
    return index;
  });
  await expect(
    r.stage([await write()], { ...job, signal: controller.signal }),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(await b.db.events.get('old')).toBeTruthy();
  expect(await b.db.audioBlocks.count()).toBe(0);
}, 20000);
it('badCrc', async () => {
  const zip = oldZip();
  zip[zip.length - 22 - 46 - 14 + 16] ^= 1;
  await refused(zip);
});
it('duplicatePath', async () => {
  const zip = zipSync(
    {
      'tempodojo.json': strToU8(JSON.stringify(legacy)),
      'tempodojo.jsox': new Uint8Array(),
    },
    { level: 0 },
  );
  const name = strToU8('tempodojo.jsox');
  for (let i = 0; i < zip.length; i++)
    if (name.every((v, j) => zip[i + j] === v)) zip[i + 13] = 110;
  await refused(zip);
});
it('oversizedEntry', async () => {
  const zip = oldZip();
  new DataView(zip.buffer).setUint32(
    zip.length - 22 - 46 - 14 + 24,
    600000000,
    true,
  );
  await refused(zip);
});
it('wrongDigest', async () => {
  await save(a);
  const entries = unzipSync(
    new Uint8Array(await (await write()).arrayBuffer()),
  );
  entries['audio/track'][0] ^= 1;
  await refused(zipSync(entries));
}, 20000);
it('refuses unknown kinds', async () => {
  const entries = unzipSync(
    new Uint8Array(await (await write()).arrayBuffer()),
  );
  entries['records.ndjson'] = strToU8('{"kind":"future","value":{}}\n');
  await refused(zipSync(entries), 'newer-version');
});
it('crossFourGiB', async () => {
  const size = 288 * 1024 * 1024;
  for (let i = 0; i < 15; i++)
    await a.songs.put({
      ...song,
      id: String(i),
      fileId: String(i),
      audio: { ...song.audio, size, sha256: String(i).padStart(64, '0') },
    });
  let sent = 0,
    produced = 0,
    peak = 0;
  a.audio.open = async () => ({
    index,
    source: {
      size,
      async read(offset, length) {
        produced += length;
        peak = Math.max(peak, produced - sent, length);
        return new Uint8Array(length).fill(offset >>> 20);
      },
    },
  });
  const estimate = await archive(a).estimate('with-songs');
  await archive(a).write(
    'with-songs',
    new WritableStream({
      write(chunk) {
        sent += chunk.length;
        peak = Math.max(peak, chunk.length);
      },
    }),
    job,
  );
  expect(sent).toBeGreaterThan(2 ** 32);
  expect(Math.abs(estimate - sent)).toBeLessThan(65536);
  expect(peak).toBeLessThanOrEqual(32 * 1024 * 1024);
}, 20000);
