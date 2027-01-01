import 'fake-indexeddb/auto';
import {
  ZipReader,
  BlobReader,
  Uint8ArrayWriter,
} from '@zip.js/zip.js/lib/zip-core-native.js';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { createHash } from 'node:crypto';
import { copyPractice, type AudioIndex, type AudioSong, type Song } from '@tempodojo/core-songlab';
import {
  createDexieRepositories,
  exportBackup,
  readBackup,
  createArchive,
  type BackupMode,
} from './index';

// Same digests, but native: the 4 GiB case hashes too much for the test time.
vi.mock('@noble/hashes/sha2.js', async (original) => {
  const { sha256 } = await original<typeof import('@noble/hashes/sha2.js')>();
  const create = () => {
    const hash = createHash('sha256');
    return {
      update: (data: Uint8Array) => hash.update(data),
      digest: () => new Uint8Array(hash.digest()),
    };
  };
  return { sha256: Object.assign((data: Uint8Array) => sha256(data), { create }) };
});

async function fixture() {
  const reader = new ZipReader(new BlobReader(await write()), {
    useWebWorkers: false,
  });
  const entries: Record<string, Uint8Array> = {};
  for (const entry of await reader.getEntries()) {
    if (!entry.directory)
      entries[entry.filename] = await entry.getData(new Uint8ArrayWriter());
  }
  await reader.close();
  return entries;
}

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
  const entries = await fixture();
  entries['audio/track'][0] ^= 1;
  await refused(zipSync(entries));
}, 20000);
it('refuses unknown kinds', async () => {
  const entries = await fixture();
  entries['records.ndjson'] = strToU8('{"kind":"future","value":{}}\n');
  await refused(zipSync(entries), 'newer-version');
});
it('crossFourGiB', async () => {
  const size = 274 * 1024 * 1024;
  const hash = createHash('sha256');
  for (let i = 0; i < 274; i++) hash.update(new Uint8Array(1024 * 1024).fill(9));
  const digest = hash.digest('hex');
  for (let i = 0; i < 15; i++)
    await a.songs.put({
      ...song,
      id: String(i),
      fileId: String(i),
      audio: { ...song.audio, size, sha256: digest },
    });
  let sent = 0,
    peak = 0,
    reading = 0;
  // Generate one repeating block on demand per track. Count every requested
  // byte of a track through to sink acceptance.
  a.audio.open = async () => {
    let block: Uint8Array | undefined;
    let base = 0;
    return {
      index,
      source: {
        size,
        async read(offset, length) {
          // Reads of the check before writing never reach the sink.
          reading = offset ? reading + length : length;
          if (!offset) base = sent;
          peak = Math.max(peak, sent ? reading - (sent - base) : length);
          return (block ??= new Uint8Array(length).fill(9));
        },
      },
    };
  };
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
}, 60000);
it('holds the recovery lock until the decision and rolls back a failed swap', async () => {
  await save(a);
  await save(b, { ...song, id: 'before' });
  const staged = await archive(b).stage([await write()], job);
  const session = (await b.db.restoreRows.toCollection().first())?.session;
  await navigator.locks.request(
    'tempodojo:' + b.db.name + ':audio:' + session,
    { ifAvailable: true },
    (lock) => {
      expect(lock).toBeNull();
    },
  );
  const tab = createDexieRepositories(b.db.name);
  try {
    await tab.db.open();
    expect(await tab.db.restoreRows.count()).toBeGreaterThan(0);
    expect(await tab.db.songs.get('before')).toBeTruthy();
    b.db.songs.hook('creating', () => {
      throw new DOMException('Full', 'QuotaExceededError');
    });
    await expect(staged.apply()).rejects.toMatchObject({ code: 'no-room' });
    expect(await tab.db.events.get('old')).toBeTruthy();
    expect(await tab.db.restoreRows.count()).toBe(0);
    expect(await tab.db.audioBlocks.count()).toBe(2);
    expect(await tab.audio.open(song.fileId)).toBeTruthy();
    expect(await tab.db.songs.get('before')).toBeTruthy();
  } finally {
    tab.db.close();
  }
}, 20000);
it('rejects traversal, missing parts, unexpected versions and insufficient space', async () => {
  const zip = await write();
  await refused(new Uint8Array(await zip.slice(0, -10).arrayBuffer()));
  await refused(
    zipSync({ 'tempodojo.json': strToU8('{"version":4}') }),
    'newer-version',
  );
  await refused(
    zipSync({
      'tempodojo.json': strToU8(JSON.stringify(legacy)),
      'files/../secret': new Uint8Array(),
    }),
  );
  vi.stubGlobal('navigator', {
    storage: { estimate: async () => ({ usage: 100, quota: 101 }) },
  });
  await refused(oldZip(), 'no-room');
}, 20000);
it('stops a changing export and aborts its sink', async () => {
  const abort = vi.fn();
  let first = true;
  await expect(
    archive(a).write(
      'with-songs',
      new WritableStream({
        abort,
        async write() {
          if (first) {
            first = false;
            await a.kv.set('prefs', {});
          }
        },
      }),
      job,
    ),
  ).rejects.toThrow(/changed/);
  expect(abort).toHaveBeenCalledOnce();
}, 20000);
it('checks row and file limits on both paths', async () => {
  const entries = await fixture();
  entries['records.ndjson'] = new Uint8Array(8 * 1024 * 1024).fill(32);
  await refused(zipSync(entries));
  await a.songs.put({ ...song, audio: { ...song.audio, size: 300000001 } });
  await expect(write()).rejects.toThrow(/limit/);
  await a.songs.put({ ...song, title: 'x'.repeat(8 * 1024 * 1024) });
  await expect(write('without-songs')).rejects.toThrow(/limit/);
}, 20000);
it('rejects inconsistent counts', async () => {
  await save(a);
  const entries = await fixture();
  delete entries['audio/track'];
  await refused(zipSync(entries));
}, 20000);
it('restores an old backup in which one score has lost its file', async () => {
  const score = { ...song, kind: 'gp', audio: undefined };
  const zip = zipSync({
    'tempodojo.json': strToU8(
      JSON.stringify({ ...legacy, version: 2, songs: [score], files: [] }),
    ),
  });
  const r = await archive(b).stage([file(zip)], job);
  expect(r.missing).toBe(1);
  await r.apply();
  expect(await b.songs.get(song.id)).toMatchObject({ kind: 'gp' });
}, 20000);
it('streams escaped legacy fields across chunk boundaries', async () => {
  const title = '[}"\\,🎵'.repeat(50000);
  await a.songs.put({ ...song, title, kind: 'pdf', audio: undefined });
  await a.files.put({
    id: song.fileId,
    name: 'music.pdf',
    type: 'application/pdf',
    size: 3,
    bytes: bytes.slice(0, 3),
    addedAt: 1,
  });
  await (await archive(b).stage([file(await exportBackup(a))], job)).apply();
  expect((await b.songs.get(song.id))?.title).toEqual(title);
  expect(await b.files.all()).toEqual(await a.files.all());
}, 20000);
it('rejects truncated or malformed JSON and invalid record shapes', async () => {
  const manifest = JSON.stringify(legacy);
  for (const text of [
    manifest + '"trailing"',
    manifest.replace('"events":[]', '"events":[{"id":"e"}]'),
    manifest.replace('"events":[]', '"events":[,]'),
  ]) {
    await refused(zipSync({ 'tempodojo.json': strToU8(text) }));
  }
});
it('keeps practice, settings, song and log but excludes private storage', async () => {
  await a.kv.set('activation', 'secret');
  await a.kv.set('upload', 'private');
  await save(a, { ...song, stem: { id: 'hidden', ready: true, drums: true } });
  await a.events.add({
    id: 'e',
    type: 'play',
    source: { kind: 'song', songId: song.id },
    at: 123,
  });
  await a.prefs.save({
    weeklyTarget: { minutes: 10, sessions: 1 },
    hasDoublePedal: true,
  });
  const entries = await fixture();
  const text = new TextDecoder().decode(entries['records.ndjson']);
  expect(text).not.toMatch(/hidden|private|secret|points|cover/);
  const restored = await archive(b).stage([file(zipSync(entries))], job);
  await restored.apply();
  expect(await b.events.all()).toEqual(await a.events.all());
  expect(await b.prefs.load()).toEqual(await a.prefs.load());
  expect(await b.kv.get('activation')).toBe('secret');
}, 20000);

it('cleans up a restore that a closed page left behind', async () => {
  await save(a);
  await save(b, { ...song, id: 'before' });
  // A page that is gone holds no lock: grant it without keeping it.
  vi.stubGlobal('navigator', {
    locks: {
      request: async (
        _name: string,
        _options: unknown,
        granted: (lock: object) => unknown,
      ) => {
        void granted({});
      },
    },
  });
  await archive(b).stage([await write()], job);
  expect(await b.db.audioBlocks.count()).toBe(4);
  b.db.close();
  const next = createDexieRepositories(b.db.name);
  try {
    await next.db.open();
    expect(await next.db.restoreRows.count()).toBe(0);
    expect(await next.db.audioFiles.count()).toBe(1);
    expect(await next.db.audioBlocks.count()).toBe(2);
    expect(await next.songs.get('before')).toBeTruthy();
  } finally {
    next.db.close();
    await b.db.open();
  }
}, 20000);
it('restores record ids that never become paths', async () => {
  const preset = {
    id: 'old:preset/1',
    name: 'Old',
    settings: {},
    updatedAt: 1,
  };
  const zip = zipSync({
    'tempodojo.json': strToU8(JSON.stringify({ ...legacy, presets: [preset] })),
  });
  await (await archive(b).stage([file(zip)], job)).apply();
  expect(await b.db.presets.toArray()).toEqual([preset]);
}, 20000);

const other = new Uint8Array(5).fill(7);
const second: AudioSong = {
  ...song,
  id: 'second',
  fileId: 'track2',
  audio: { ...song.audio, size: 5, sha256: bytesToHex(sha256(other)) },
};
const anyIndex = (r: typeof a) => createArchive(r, async () => index);

it.each(['xyz', ''])(
  'does not reuse omitted local audio with a damaged block %j',
  async (data) => {
    await save(a);
    await a.db.audioBlocks.put({
      fileId: 'track',
      index: 1,
      bytes: new Blob([data]),
    });
    const restore = await archive(a).stage([await write()], job);
    expect(restore.missing).toBe(1);
    await restore.apply();
    expect(await a.songs.get(song.id)).toEqual(song);
    expect(await a.audio.open('track')).toBeUndefined();
  },
);
it.each(['damaged', 'unreadable', 'gone'])(
  'backs up the rest when one original is %s',
  async (how) => {
    await save(a);
    await a.audio.save(second, new File([other], 'b.wav'), index, undefined, signal);
    if (how === 'damaged')
      await a.db.audioBlocks.put({
        fileId: 'track',
        index: 1,
        bytes: new Blob(['xyz']),
      });
    if (how === 'unreadable')
      await a.db.audioBlocks.put({ fileId: 'track', index: 1, bytes: new Blob() });
    if (how === 'gone') await a.db.audioBlocks.delete(['track', 1]);
    const r = await anyIndex(b).stage([await write()], job);
    expect(r.missing).toBe(1);
    await r.apply();
    expect(await b.songs.get(song.id)).toEqual(song);
    expect(await b.audio.open('track')).toBeUndefined();
    const kept = await b.audio.open('track2');
    expect(await kept?.source.read(0, 5, signal)).toEqual(other);
  },
  20000,
);
it('backs up the rest when a score has lost its file or a sheet its song', async () => {
  await a.songs.put({ ...song, kind: 'gp', audio: undefined });
  await a.db.sheets.put({ songId: 'nobody' } as never);
  const r = await archive(b).stage([await write()], job);
  expect(r.missing).toBe(1);
  await r.apply();
  expect(await b.songs.get(song.id)).toMatchObject({ kind: 'gp' });
  expect(await b.sheets.all()).toEqual([]);
}, 20000);
it.each(['with-songs', 'without-songs'] as const)(
  'keeps the music of songs with the same recording, %s',
  async (mode) => {
    await save(a);
    // One more song on the same stored file and one on its own copy of it.
    await a.songs.put({ ...song, id: 'same-file' });
    await a.songs.put({ ...song, id: 'same-bytes', fileId: 'copy' });
    await a.db.audioFiles.put({
      fileId: 'copy',
      blockId: 'copy-blocks',
      ready: true,
      size: bytes.length,
      sha256: song.audio.sha256,
      index,
    });
    for (const block of await a.db.audioBlocks.toArray())
      await a.db.audioBlocks.put({ ...block, fileId: 'copy-blocks' });
    if (mode === 'without-songs') await save(b, { ...song, fileId: 'local' });
    const r = await archive(b).stage([await write(mode)], job);
    expect(r.missing).toBe(0);
    await r.apply();
    expect(await b.db.songs.count()).toBe(3);
    const read = async (id: string) =>
      (await b.audio.open(id))?.source.read(0, bytes.length, signal);
    await b.songs.remove('song');
    expect(await read('track')).toEqual(bytes);
    await b.songs.remove('same-file');
    expect(await b.audio.open('track')).toBeUndefined();
    expect(await read('copy')).toEqual(bytes);
    await b.songs.remove('same-bytes');
    expect(await b.db.audioBlocks.count()).toBe(0);
  },
  20000,
);
it('tells a full disk from a bad backup while staging', async () => {
  await save(a);
  const zip = await write();
  vi.spyOn(b.db.audioBlocks, 'add').mockRejectedValueOnce(
    new DOMException('Full', 'QuotaExceededError'),
  );
  await expect(archive(b).stage([zip], job)).rejects.toMatchObject({
    code: 'no-room',
  });
  expect(await b.db.events.get('old')).toBeTruthy();
  expect(await b.db.restoreRows.count()).toBe(0);
  expect(await b.db.audioFiles.count()).toBe(0);
}, 20000);
it('can be cancelled while it checks the originals', async () => {
  await save(a);
  const controller = new AbortController();
  const sent = vi.fn();
  await expect(
    archive(a).write('with-songs', new WritableStream({ write: sent }), {
      signal: controller.signal,
      progress: () => controller.abort(),
    }),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(sent).not.toHaveBeenCalled();
}, 20000);
// A file the browser can no longer read fails with its own error, not with
// MissingAudioBlockError.
const unreadable = (before = () => undefined as void) =>
  ({
    index,
    source: {
      size: bytes.length,
      async read() {
        before();
        throw new DOMException('Gone', 'NotReadableError');
      },
    },
  }) as never;
it('restores although a local recording can no longer be read', async () => {
  await save(a);
  await save(b, { ...song, id: 'local', fileId: 'local' });
  vi.spyOn(b.audio, 'open').mockResolvedValueOnce(unreadable());
  const r = await archive(b).stage([await write('without-songs')], job);
  expect(r.missing).toBe(1);
  await r.apply();
  expect(await b.songs.get(song.id)).toEqual(song);
}, 20000);
it('stops a restore cancelled while it reads a local recording', async () => {
  await save(a);
  await save(b, { ...song, id: 'local', fileId: 'local' });
  const controller = new AbortController();
  vi.spyOn(b.audio, 'open').mockResolvedValueOnce(
    unreadable(() => controller.abort()),
  );
  await expect(
    archive(b).stage([await write('without-songs')], {
      ...job,
      signal: controller.signal,
    }),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(await b.db.restoreRows.count()).toBe(0);
}, 20000);
it('says how many songs went without their music', async () => {
  await save(a);
  // Two songs whose file is gone.
  await a.songs.put({ ...song, id: 'gone', fileId: 'gone' });
  await a.songs.put({ ...song, id: 'gone-too', fileId: 'gone' });
  const run = (mode: BackupMode) =>
    archive(a).write(mode, new WritableStream(), job);
  expect(await run('with-songs')).toEqual({ missing: 2 });
  // Leaving the music out was asked for.
  expect(await run('without-songs')).toEqual({ missing: 0 });
  // A damaged original stays out too.
  await a.db.audioBlocks.toCollection().modify({ bytes: new Blob(['x']) });
  expect(await run('with-songs')).toEqual({ missing: 3 });
}, 20000);

it('counts only own recordings among the songs without music', async () => {
  await save(a);
  await a.songs.put({ ...song, id: 'same-file' });
  // A score that had already lost its file is not a song without music.
  await a.songs.put({ ...song, kind: 'gp', id: 'gp', fileId: 'gone', audio: undefined });
  const r = await archive(b).stage([await write('without-songs')], job);
  expect(r.withoutMusic).toBe(2);
  expect(r.missing).toBe(3);
  await r.discard();
}, 20000);

it('videoTransferThenRestore keeps the copied practice and the recording', async () => {
  const video: Song = {
    id: 'video', title: 'Video', kind: 'youtube', youtubeId: 'vid', fileId: null, fileName: null,
    bpm: null, lastPercent: 80, trainer: null, createdAt: 2, lastOpenedAt: null,
    loop: { kind: 'time', startSec: 0.5, endSec: 1.5 },
    sections: [{ id: 's', name: 'Intro', range: { kind: 'time', startSec: 0.2, endSec: 1.2 },
      fromFile: false, exerciseId: null, bestCleanPercent: 70 }],
  };
  const long = { ...song, audio: { ...song.audio, frames: 4 * 44100 } };
  await save(a, long);
  await a.songs.put(video);
  const { preview } = copyPractice(video, long, [[0, 0.5], [3, 3.5]], () => 'copied');
  await a.songs.put(preview);
  const staged = await archive(b).stage([await write()], job);
  await staged.apply();
  expect(await b.songs.get('song')).toEqual(preview);
  expect(await b.songs.get('video')).toEqual(video);
  const opened = await b.audio.open('track');
  expect(await opened?.source.read(0, bytes.length, signal)).toEqual(bytes);
}, 20000);

it('the single-file reader says a streamed backup is newer, not damaged', async () => {
  await save(a);
  const made = new Uint8Array(await (await write()).arrayBuffer());
  await expect(readBackup(made)).rejects.toMatchObject({ code: 'newer-version' });
  await expect(readBackup(made.slice(0, 500))).rejects.toMatchObject({ code: 'newer-version' });
});

it('says newer, not damaged, for a later format with entries this version does not know', async () => {
  const later = zipSync({ 'tempodojo.json': strToU8('{"version":4}'), 'covers/one': strToU8('x') });
  await expect(archive(b).stage([file(later)], job)).rejects.toMatchObject({ code: 'newer-version' });
  const same = zipSync({ 'tempodojo.json': strToU8(JSON.stringify(legacy)), 'covers/one': strToU8('x') });
  await expect(archive(b).stage([file(same)], job)).rejects.toMatchObject({ code: 'corrupt' });
});
