import Dexie from 'dexie';
import {
  BlobReader,
  ZipReader,
  type FileEntry,
} from '@zip.js/zip.js/lib/zip-core-native.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import type { AudioSong, Song } from '@tempodojo/core-songlab';
import {
  BLOCK,
  discardStaged,
  source,
} from './audio-repository';
import { BACKUP_FILE, BackupError, type Repositories } from './backup';
import type { Job, Reindex, Restore } from './archive';
import type { RestoreRow, StoredAudio, TempoDojoDb } from './db';

export const limits = {
  entries: 10000,
  rows: 1000000,
  row: 8 * BLOCK,
  metadata: 512 * BLOCK,
  file: 300000000,
};
export const records = 'records.ndjson';
const kinds = [
  'settings',
  'preset',
  'progress',
  'event',
  'song',
  'sheet',
  'file',
] as const;
export type Kind = (typeof kinds)[number];
export const emptyCounts = () => ({
  settings: 0,
  preset: 0,
  progress: 0,
  event: 0,
  song: 0,
  sheet: 0,
  file: 0,
  audio: 0,
});
const keys = {
  preset: 'id',
  progress: 'exerciseId',
  event: 'id',
  song: 'id',
  sheet: 'songId',
  file: 'id',
} as const;
export function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('Invalid backup record or file.');
}
export function limit(ok: boolean) {
  if (!ok)
    throw new RangeError(
      'The library exceeds the backup size or record limit.',
    );
}
function id(value: unknown): asserts value is string {
  check(
    typeof value === 'string' &&
      value.length > 0 &&
      value.length <= 255 &&
      value !== '.' &&
      value !== '..' &&
      !/[\\/:\p{Cc}]/u.test(value) &&
      new TextEncoder().encode(value).length <= 255 &&
      encodeURIComponent(value),
  );
}
function validSong(song: Song) {
  check(
    ['gp', 'pdf', 'youtube', 'audio'].includes(song.kind) &&
      typeof song.title === 'string' &&
      Array.isArray(song.sections),
  );
  if (song.kind !== 'youtube') id(song.fileId);
  if (song.kind === 'audio') {
    const audio = song.audio;
    check(
      audio &&
        song.youtubeId === null &&
        ['wav', 'mp3'].includes(audio.format) &&
        typeof audio.sha256 === 'string' &&
        /^[a-f0-9]{64}$/.test(audio.sha256) &&
        Number.isSafeInteger(audio.frames) &&
        audio.frames > 0 &&
        Number.isSafeInteger(audio.size) &&
        audio.size > 0,
    );
    limit(audio.size <= limits.file);
    // Private access is device-bound. Public YouTube links remain portable.
    delete song.stem;
  }
}

/** Checks a record, strips what is bound to this device and returns its key. */
export function recordKey(kind: Kind, value: unknown) {
  if (!kinds.includes(kind)) throw new BackupError('newer-version');
  object(value);
  if (kind === 'settings') {
    object(value.prefs);
    if (value.lastSettings != null) object(value.lastSettings);
    return 'settings';
  }
  const key = value[keys[kind]];
  // Only file ids become paths. Other keys keep whatever old versions stored.
  if (kind === 'file') id(key);
  else check(typeof key === 'string' && key);
  switch (kind) {
    case 'song':
      validSong(value as unknown as Song);
      break;
    case 'event':
      check(
        (value.type === 'play' || value.type === 'stop') &&
          Number.isFinite(value.at),
      );
      object(value.source);
      check(
        ['metronome', 'exercise', 'song'].includes(String(value.source.kind)),
      );
      break;
    case 'preset':
      object(value.settings);
      check(typeof value.name === 'string');
      break;
    case 'progress':
      check(
        typeof value.rank === 'string' && Number.isFinite(value.totalSeconds),
      );
      break;
    case 'sheet':
      object(value.answer);
      check(Array.isArray(value.beats) && Array.isArray(value.unsent));
      break;
    case 'file': {
      const { size, type, name, addedAt } = value;
      check(
        typeof size === 'number' && Number.isSafeInteger(size) && size >= 0,
      );
      limit(size <= limits.file);
      check(
        typeof type === 'string' &&
          typeof name === 'string' &&
          Number.isFinite(addedAt),
      );
      break;
    }
  }
  return key;
}

// Selected volumes are consecutive slices of a single ZIP, not separate ZIP
// disks. A Blob made of Files reads nothing until it is sliced.
class Parts extends BlobReader {
  constructor(
    files: File[],
    private signal: AbortSignal,
  ) {
    check(files.every((file) => file.size > 0));
    super(new Blob(files));
  }
  override async readUint8Array(offset: number, length: number) {
    this.signal.throwIfAborted();
    // zip.js reads the central directory as one range. Bound even malformed ZIP64 offsets.
    check(
      Number.isSafeInteger(offset) &&
        offset >= 0 &&
        offset <= this.size &&
        Number.isSafeInteger(length) &&
        length >= 0 &&
        length <= limits.row,
    );
    const bytes = await super.readUint8Array(offset, length);
    this.signal.throwIfAborted();
    return bytes;
  }
}

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
async function directory(zip: ZipReader<unknown>) {
  const entries = new Map<string, FileEntry>();
  let metadata = 0,
    total = 0,
    // Judged after the header: a later format may bring other folders.
    foreign = false;
  for await (const entry of zip.getEntriesGenerator()) {
    limit(entries.size < limits.entries);
    const name = entry.filename;
    check(
      !entry.directory &&
        !entry.encrypted &&
        [0, 8].includes(entry.compressionMethod) &&
        name === utf8.decode(entry.rawFilename) &&
        !entries.has(name),
    );
    const size = entry.uncompressedSize;
    check(Number.isSafeInteger(size) && size >= 0);
    if (name === BACKUP_FILE || name === records) {
      metadata += size;
      limit(metadata <= limits.metadata);
    } else {
      const [folder, key, ...rest] = name.split('/');
      if ((folder === 'files' || folder === 'audio') && !rest.length) {
        id(key);
        limit(size <= limits.file);
      } else foreign = true;
    }
    entries.set(name, entry);
    total += size;
  }
  if (!entries.has(BACKUP_FILE)) throw new BackupError('not-a-backup');
  const space = await globalThis.navigator?.storage
    ?.estimate?.()
    .catch(() => undefined);
  if (space?.quota !== undefined && space.usage !== undefined)
    if (total > space.quota - space.usage)
      throw noRoom(total - (space.quota - space.usage));
  return { entries, total, foreign };
}
function object(value: unknown): asserts value is Record<string, unknown> {
  check(value && typeof value === 'object' && !Array.isArray(value));
}
const legacyArrays = new Map<string, Kind>([
  ['presets', 'preset'],
  ['progress', 'progress'],
  ['events', 'event'],
  ['songs', 'song'],
  ['sheets', 'sheet'],
  ['files', 'file'],
]);
type Add = (kind: Kind, value: unknown) => Promise<void>;

// Split only at top-level field and array boundaries. JSON.parse validates each
// complete value, including nested sheet arrays and escaped quotes across chunks.
class Manifest {
  readonly fields: Record<string, unknown> = Object.create(null);
  private state: 'start' | 'key' | 'value' | 'item' | 'delimiter' | 'done' =
    'start';
  private key = '';
  private array?: Kind;
  private empty = false;
  private depth = 0;
  private quoted = false;
  private escape = false;
  private used = 0;
  constructor(
    private buffer: Uint8Array,
    private add: Add,
  ) {}
  async push(chunk: Uint8Array) {
    for (const c of chunk) {
      if (!this.quoted && c === 34) {
        check(
          this.state !== 'done' &&
            this.state !== 'delimiter' &&
            this.state !== 'start',
        );
        this.quoted = true;
      } else if (this.quoted) {
        if (this.escape) this.escape = false;
        else if (c === 92) this.escape = true;
        else if (c === 34) this.quoted = false;
      } else if (!this.depth) {
        if (!this.used && (c === 32 || c === 13 || c === 10 || c === 9))
          continue;
        if (this.state === 'start') {
          check(c === 123);
          this.state = 'key';
          continue;
        }
        if (this.state === 'done') check(false);
        if (this.state === 'key' && c === 58) {
          const key = JSON.parse(
            utf8.decode(this.buffer.subarray(0, this.used)),
          );
          check(typeof key === 'string' && !Object.hasOwn(this.fields, key));
          this.used = 0;
          this.key = key;
          this.state = 'value';
          continue;
        }
        if (
          this.state === 'value' &&
          !this.used &&
          legacyArrays.has(this.key)
        ) {
          check(c === 91);
          this.array = legacyArrays.get(this.key);
          this.empty = true;
          this.state = 'item';
          continue;
        }
        if (c === 44 || c === 125 || c === 93) {
          if (this.state === 'item') {
            check(c !== 125);
            if (this.used) {
              check(this.array);
              await this.add(this.array, this.parse());
            } else check(this.empty && c === 93);
            this.empty = false;
            if (c === 93) {
              this.fields[this.key] = true;
              this.state = 'delimiter';
            }
            continue;
          }
          check(c !== 93);
          if (this.state === 'value') {
            const value = this.parse();
            if (
              this.key === 'version' &&
              typeof value === 'number' &&
              value > 3
            )
              throw new BackupError('newer-version');
            check(
              [
                'version',
                'exportedAt',
                'lastSettings',
                'prefs',
                'mode',
                'counts',
              ].includes(this.key),
            );
            this.fields[this.key] = value;
          } else check(this.state === 'delimiter');
          this.state = c === 44 ? 'key' : 'done';
          continue;
        }
        check(this.state !== 'delimiter');
      }

      if (!this.quoted && c !== 34) {
        if (c === 123 || c === 91) this.depth++;
        if (c === 125 || c === 93) this.depth--;
      }
      limit(this.used < this.buffer.length);
      this.buffer[this.used++] = c;
    }
  }
  private parse() {
    const value: unknown = JSON.parse(
      utf8.decode(this.buffer.subarray(0, this.used)),
    );
    this.used = 0;
    return value;
  }
  finish() {
    check(this.state === 'done' && !this.used && !this.quoted);
    return this.fields;
  }
}

async function prepare(
  r: Repositories,
  reindex: Reindex,
  zip: ZipReader<unknown>,
  session: string,
  job: Job,
) {
  const { db } = r;
  const { entries, total, foreign } = await directory(zip);
  let done = 0;
  async function extract(
    name: string,
    write: (data: Uint8Array) => void | Promise<void>,
    size?: number,
  ) {
    const entry = entries.get(name);
    check(entry && (size === undefined || entry.uncompressedSize === size));
    entries.delete(name);
    let actual = 0;
    await entry.getData(
      new WritableStream<Uint8Array>({
        async write(data) {
          job.signal.throwIfAborted();
          actual += data.length;
          check(actual <= entry.uncompressedSize);
          await write(data);
          done += data.length;
          job.progress(done, total);
          job.signal.throwIfAborted();
        },
      }),
      {
        checkSignature: true,
        checkOverlappingEntry: true,
        checkLocalFilename: true,
        checkLocalDirectory: true,
        signal: job.signal,
      },
    );
    check(actual === entry.uncompressedSize);
  }
  const counts = emptyCounts();
  const put = (kind: string, id: string, value: unknown) =>
    db.restoreRows.add({ session, kind, id, value });
  const get = (kind: string, id: string) =>
    db.restoreRows.get([session, kind, id]);
  let rows = 0;
  async function add(kind: Kind, value: unknown) {
    const key = recordKey(kind, value);
    limit(++rows <= limits.rows);
    counts[kind]++;
    object(value);
    if (kind === 'settings') {
      await put('kv', 'prefs', value.prefs);
      if (value.lastSettings != null)
        await put('kv', 'lastSettings', value.lastSettings);
      return;
    }

    if (kind === 'song') {
      const song = value as unknown as Song;

      if (song.kind === 'audio') {
        check(song.audio && song.fileId);
        await put('original', song.id, song.fileId);
      } else if (song.kind !== 'youtube')
        await put('reference', song.id, song.fileId);
    }
    if (kind === 'file') {
      const { size, type, name, addedAt } = value;
      await put(kind, key, { id: key, size, type, name, addedAt });
      return;
    }
    await put(kind, key, value);
  }
  const buffer = new Uint8Array(
    Math.min(
      limits.row,
      Math.max(
        entries.get(BACKUP_FILE)?.uncompressedSize ?? 0,
        entries.get(records)?.uncompressedSize ?? 0,
      ),
    ),
  );
  const manifest = new Manifest(buffer, add);
  await extract(BACKUP_FILE, (data) => manifest.push(data));
  const header = manifest.finish();
  const { version, exportedAt } = header;
  if (typeof version !== 'number') throw new BackupError('not-a-backup');
  check(!foreign);
  check(typeof exportedAt === 'number' && Number.isFinite(exportedAt));
  if (version === 3) {
    check(
      !rows &&
        Object.keys(header).length === 4 &&
        (header.mode === 'with-songs' || header.mode === 'without-songs'),
    );
    const expected = header.counts;
    object(expected);
    let sum = 0;
    for (const key of Object.keys(counts)) {
      const n = expected[key];
      check(typeof n === 'number' && Number.isSafeInteger(n) && n >= 0);
      if (key !== 'audio') sum += n;
    }
    if (Object.keys(expected).some((k) => !Object.hasOwn(counts, k)))
      throw new BackupError('newer-version');
    check(
      sum <= limits.rows &&
        expected.settings === 1 &&
        Number(expected.file) + Number(expected.audio) + 1 === entries.size,
    );
    let used = 0;
    await extract(records, async (chunk) => {
      let begin = 0;
      while (begin < chunk.length) {
        const end = chunk.indexOf(10, begin);
        const data = chunk.subarray(begin, end < 0 ? chunk.length : end);
        limit(used + data.length < limits.row);
        buffer.set(data, used);
        used += data.length;
        if (end < 0) break;
        const row = JSON.parse(utf8.decode(buffer.subarray(0, used)));
        check(typeof row?.kind === 'string');
        await add(row.kind, row.value);
        used = 0;
        begin = end + 1;
      }
    });
    check(!used);
    counts.audio = [...entries.keys()].filter((name) =>
      name.startsWith('audio/'),
    ).length;
    for (const key of Object.keys(counts) as (keyof typeof counts)[])
      check(counts[key] === expected[key]);
    check(header.mode === 'with-songs' || !counts.audio);
  } else {
    check(
      (version === 1 || version === 2) &&
        header.presets &&
        header.progress &&
        header.events,
    );
    if (version === 2) check(header.songs && header.files);
    else check(!header.songs && !header.files && !header.sheets);
    check(!('mode' in header) && !('counts' in header));
    await add('settings', {
      prefs: header.prefs,
      lastSettings: header.lastSettings,
    });
  }
  await eachStaged(db, session, 'sheet', async (row) =>
    check(await get('song', row.id)),
  );
  // The counts prove what was written. A score that had already lost its file
  // must not cost the rest of the backup.
  let missing = 0;
  // Own recordings only: songs that will ask for their original file.
  let withoutMusic = 0;
  await eachStaged(db, session, 'reference', async (row) => {
    if (!(await get('file', row.value as string))) missing++;
  });
  await eachStaged(db, session, 'file', async (row) => {
    const meta = row.value as { size: number };
    check(entries.get('files/' + row.id)?.uncompressedSize === meta.size);
    const bytes = new Uint8Array(meta.size);
    let offset = 0;
    await extract(
      'files/' + row.id,
      (data) => {
        bytes.set(data, offset);
        offset += data.length;
      },
      meta.size,
    );
    await db.restoreRows.put({ ...row, value: { ...meta, bytes } });
  });
  await eachStaged(db, session, 'original', async (row) => {
    const owner = await get('song', row.id);
    check(owner);
    const song = owner.value as AudioSong;
    const { size, format, sha256: digest } = song.audio;
    const name = 'audio/' + song.fileId;
    const shared = await get('audio', song.fileId);
    if (shared) {
      const staged = shared.value as Extract<StoredAudio, { ready: true }>;
      if (staged.sha256 !== digest || staged.size !== size) {
        missing++;
        withoutMusic++;
      }
      return;
    }
    if (!entries.has(name)) {
      // The writer may have omitted a damaged original on this very device.
      // A complete set of block keys alone cannot prove it is safe to reuse.
      const candidates = await db.audioFiles
        .where('sha256')
        .equals(digest)
        .and((v) => v.ready && v.size === size)
        .primaryKeys();
      for (const key of candidates) {
        const local = await db.audioFiles.get(key);
        if (!local?.ready || local.sha256 !== digest || local.size !== size)
          continue;
        const opened = await r.audio.open(key);
        if (!opened) continue;
        const blockId = local.blockId ?? local.fileId;
        if (!(await get('keep', blockId))) {
          const hash = sha256.create();
          try {
            for (let offset = 0; offset < size; offset += BLOCK) {
              hash.update(await opened.source.read(offset, BLOCK, job.signal));
            }
          } catch {
            job.signal.throwIfAborted();
            continue;
          }
          if (bytesToHex(hash.digest()) !== digest) continue;
        }
        // Songs with the same recording can keep the same blocks.
        await db.restoreRows.put({
          session,
          kind: 'keep',
          id: blockId,
          value: local.fileId,
        });
        await put('audio', song.fileId, {
          ...local,
          blockId,
          fileId: song.fileId,
        });
        return;
      }
      missing++;
      withoutMusic++;
      return;
    }
    check(version === 3 && header.mode === 'with-songs');
    const blockId = crypto.randomUUID();
    await db.audioFiles.add({
      ready: false,
      fileId: blockId,
      session,
      sha256: digest,
    });
    const hash = sha256.create();
    const block = new Uint8Array(BLOCK);
    let used = 0,
      index = 0;
    async function flush() {
      const bytes = new Blob([block.subarray(0, used)]);
      await db.audioBlocks.add({ fileId: blockId, index: index++, bytes });
      used = 0;
    }
    await extract(
      name,
      async (data) => {
        hash.update(data);
        for (let start = 0; start < data.length;) {
          const n = Math.min(BLOCK - used, data.length - start);
          block.set(data.subarray(start, start + n), used);
          used += n;
          start += n;
          if (used === BLOCK) await flush();
        }
      },
      size,
    );
    if (used) await flush();
    check(bytesToHex(hash.digest()) === digest);
    const rebuilt = await reindex(
      source(db, { fileId: blockId, size }),
      format,
      job.signal,
    );
    job.signal.throwIfAborted();
    await put('audio', song.fileId, {
      fileId: song.fileId,
      blockId,
      ready: true,
      size,
      sha256: digest,
      index: rebuilt,
    });
  });
  check(!entries.size);
  return { exportedAt, missing, withoutMusic };
}

// One row at a time: a file row can hold 300 MB. A plain loop, because apply()
// runs this inside its transaction, where only Dexie may be awaited.
async function eachStaged(
  db: TempoDojoDb,
  session: string,
  kind: string,
  use: (row: RestoreRow) => unknown,
) {
  let key = '';
  while (true) {
    const row = await db.restoreRows
      .where(':id')
      .between(
        [session, kind, key],
        [session, kind, Dexie.maxKey],
        false,
        false,
      )
      .first();
    if (!row) return;
    await use(row);
    key = row.id;
  }
}

async function publish(db: TempoDojoDb, session: string, signal: AbortSignal) {
  await db.transaction('rw', db.tables, async (tx) => {
    const abort = () => tx.abort();
    signal.addEventListener('abort', abort, { once: true });
    tx.on('complete', () => signal.removeEventListener('abort', abort));
    tx.on('abort', () => signal.removeEventListener('abort', abort));
    signal.throwIfAborted();
    check(await db.restoreRows.get([session, 'kv', 'prefs']));
    await eachStaged(db, session, 'keep', async ({ id, value }) => {
      const local = await db.audioFiles.get(value as string);
      check(local?.ready && (local.blockId ?? local.fileId) === id);
    });
    const previous = await db.audioFiles.filter((v) => v.ready).primaryKeys();
    for (const key of previous) {
      const local = await db.audioFiles.get(key);
      check(local?.ready);
      const blockId = local.blockId ?? key;
      if (!(await db.restoreRows.get([session, 'keep', blockId])))
        await db.audioBlocks.where('fileId').equals(blockId).delete();
      await db.audioFiles.delete(key);
    }
    await eachStaged(db, session, 'audio', async (row) => {
      const next = row.value as Extract<StoredAudio, { ready: true }>;
      const blockId = next.blockId;
      check(blockId);
      if (!(await db.restoreRows.get([session, 'keep', blockId]))) {
        const stagedFile = await db.audioFiles.get(blockId);
        check(
          stagedFile && !stagedFile.ready && stagedFile.session === session,
        );
        await db.audioFiles.delete(blockId);
      }
      check(
        (await db.audioBlocks.where('fileId').equals(blockId).count()) ===
          Math.ceil(next.size / BLOCK),
      );
      await db.audioFiles.add(next);
    });
    const tables = {
      preset: db.presets,
      event: db.events,
      progress: db.progress,
      song: db.songs,
      sheet: db.sheets,
      file: db.files,
    };
    for (const [kind, table] of Object.entries(tables)) {
      await table.clear();
      await eachStaged(db, session, kind, (row) =>
        db.table(table.name).add(row.value),
      );
    }
    await db.kv.delete('lastSettings');
    await eachStaged(db, session, 'kv', (row) =>
      db.kv.put({ key: row.id, value: row.value }),
    );
    await db.restoreRows.where('session').equals(session).delete();
  });
}

function noRoom(needed?: number) {
  return new BackupError(
    'no-room',
    "There isn't enough room. Nothing changed.",
    needed,
  );
}
// Dexie wraps what a request or commit ran into.
function isQuota(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const { name, inner } = error as { name?: unknown; inner?: unknown };
  return name === 'QuotaExceededError' || (inner !== error && isQuota(inner));
}
function failure(error: unknown, job: Job): never {
  job.signal.throwIfAborted();
  if (error instanceof BackupError) throw error;
  if (isQuota(error)) throw noRoom();
  throw new BackupError(
    'corrupt',
    "We couldn't restore this backup. Nothing changed.",
  );
}
export async function stage(
  r: Repositories,
  reindex: Reindex,
  parts: File[],
  job: Job,
): Promise<Restore> {
  const { db } = r;
  const session = crypto.randomUUID();
  job.signal.throwIfAborted();
  if (!db.isOpen()) await db.open();
  const locks = globalThis.navigator?.locks;
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  // Keep recovery in other tabs out through the confirmation prompt.
  if (locks)
    await new Promise<void>((resolve, reject) => {
      locks
        .request(
          'tempodojo:' + db.name + ':audio:' + session,
          { signal: job.signal },
          () => {
            resolve();
            return held;
          },
        )
        .catch(reject);
    });
  try {
    const zip = new ZipReader(new Parts(parts, job.signal), {
      useWebWorkers: false,
      checkAmbiguity: true,
    });
    const result = await prepare(r, reindex, zip, session, job).finally(() =>
      zip.close(),
    );
    job.signal.throwIfAborted();
    let closed = false;
    const cancel = () => {
      void finish(false).catch(() => undefined);
    };
    async function finish(apply: boolean) {
      if (closed) {
        check(!apply);
        return;
      }
      closed = true;
      job.signal.removeEventListener('abort', cancel);
      try {
        if (apply) await publish(db, session, job.signal);
        else await discardStaged(db, session);
      } catch (error) {
        if (apply) await discardStaged(db, session).catch(() => undefined);
        failure(error, job);
      } finally {
        release();
      }
    }
    job.signal.addEventListener('abort', cancel, { once: true });
    return {
      ...result,
      apply: () => finish(true),
      discard: () => finish(false),
    };
  } catch (error) {
    await discardStaged(db, session).catch(() => undefined);
    release();
    failure(error, job);
  }
}
