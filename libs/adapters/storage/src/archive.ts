import Dexie, { type Table } from 'dexie';
import { configure, ZipWriter } from '@zip.js/zip.js/lib/zip-core-native.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import type { AudioIndex, AudioInfo, Song } from '@tempodojo/core-songlab';
import { BLOCK, type AudioSource } from './audio-repository';
import { BACKUP_FILE, type Repositories } from './backup';
import {
  stage,
  check,
  limits,
  limit,
  recordKey,
  emptyCounts,
  type Kind,
  records,
} from './archive-restore';

// Align zip.js stream chunks with the repository's one MiB reads.
configure({ chunkSize: BLOCK });

export type BackupMode = 'with-songs' | 'without-songs';
export type Job = {
  signal: AbortSignal;
  progress: (done: number, total: number) => void;
};
export type Restore = {
  exportedAt: number;
  missing: number;
  withoutMusic: number;
  apply(): Promise<void>;
  discard(): Promise<void>;
};
export type Reindex = (
  source: AudioSource,
  format: AudioInfo['format'],
  signal: AbortSignal,
) => Promise<AudioIndex>;
export interface ArchivePort {
  estimate(mode: BackupMode): Promise<number>;
  write(
    mode: BackupMode,
    sink: WritableStream<Uint8Array>,
    job: Job,
  ): Promise<{ /** Songs that went without their music although it was wanted. */ missing: number }>;
  stage(parts: File[], job: Job): Promise<Restore>;
}

// Never suspend a cursor transaction while the ZIP stream is backpressured.
async function* rows<T>(table: Table<T, string>) {
  let after: string | undefined;
  while (true) {
    const page: string[] = await (
      after === undefined
        ? table.orderBy(':id')
        : table.where(':id').above(after)
    )
      .limit(128)
      .primaryKeys();
    for (const key of page) {
      const value = await table.get(key);
      check(value);
      yield value;
    }
    if (page.length < 128) return;
    after = page[page.length - 1];
  }
}
async function* metadata(r: Repositories): AsyncGenerator<[Kind, unknown]> {
  yield [
    'settings',
    { prefs: await r.prefs.load(), lastSettings: await r.presets.loadLast() },
  ];
  for await (const v of rows(r.db.presets)) yield ['preset', v];
  for await (const v of rows(r.db.progress)) yield ['progress', v];
  for await (const v of rows(r.db.events)) yield ['event', v];
  for await (const v of rows(r.db.songs)) {
    yield ['song', v];
  }
  for await (const v of rows(r.db.sheets))
    if (await r.db.songs.get(v.songId)) yield ['sheet', v];
  for await (const { id, name, type, addedAt, bytes } of rows(r.db.files)) {
    const size = bytes.length;
    limit(size <= limits.file);
    yield ['file', { id, name, type, size, addedAt }];
  }
}
const encoder = new TextEncoder();
function line(kind: Kind, value: unknown) {
  const data = encoder.encode(JSON.stringify({ kind, value }) + '\n');
  limit(data.length <= limits.row);
  return data;
}
type Payload = {
  name: string;
  size: number;
  /** Only for originals: what their bytes must hash to. */
  sha256?: string;
  open: () => Promise<Pick<AudioSource, 'read'>>;
};
async function plan(r: Repositories, mode: BackupMode, signal: AbortSignal) {
  const counts = emptyCounts();
  const payloads: Payload[] = [];
  const originals = new Set<string>();
  // The stored file each song plays, when its music is wanted.
  const music: string[] = [];
  let bytes = 0,
    total = 0;
  for await (const [kind, value] of metadata(r)) {
    signal.throwIfAborted();
    recordKey(kind, value);
    counts[kind]++;
    bytes += line(kind, value).length;
    limit(++total <= limits.rows && bytes <= limits.metadata);

    if (kind === 'file') {
      const { id: key, size } = value as { id: string; size: number };
      payloads.push({
        name: 'files/' + key,
        size,
        open: async () => {
          const file = await r.files.get(key);
          check(file && file.bytes.length === size);
          return {
            read: async (offset, length) =>
              file.bytes.subarray(offset, offset + length),
          };
        },
      });
    }
    if (kind === 'song') {
      const song = value as Song;
      // A song whose file is gone still takes its practice along.
      if (song.kind === 'audio' && mode === 'with-songs') {
        check(song.fileId && song.audio);
        const key = song.fileId;
        const { sha256, size } = song.audio;
        music.push(key);
        if (!originals.has(key) && (await r.audio.open(key))) {
          originals.add(key);
          payloads.push({
            name: 'audio/' + key,
            size,
            sha256,
            open: async () => {
              const opened = await r.audio.open(key);
              check(opened && opened.source.size === size);
              return opened.source;
            },
          });
        }
      }
    }
    limit(payloads.length + 2 <= limits.entries);
  }
  return { mode, counts, bytes, payloads, music };
}
function layout(
  { mode, counts, bytes }: Awaited<ReturnType<typeof plan>>,
  payloads: Payload[],
) {
  const audio = payloads.filter((p) => p.sha256).length;
  const header = encoder.encode(
    JSON.stringify({
      version: 3,
      exportedAt: Date.now(),
      mode,
      counts: { ...counts, audio },
    }),
  );
  limit(bytes + header.length <= limits.metadata);
  const estimate =
    header.length +
    bytes +
    640 +
    payloads.reduce(
      (sum, p) => sum + p.size + 256 + 2 * encoder.encode(p.name).length,
      0,
    );
  return { estimate, header };
}
function stream(iterator: AsyncIterator<Uint8Array>) {
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await iterator.next();
      if (next.done) controller.close();
      else controller.enqueue(next.value);
    },
    async cancel() {
      await iterator.return?.();
    },
  });
}
async function* chunks(payload: Payload, signal: AbortSignal) {
  const reader = await payload.open();
  for (let offset = 0; offset < payload.size; offset += BLOCK) {
    signal.throwIfAborted();
    const length = Math.min(BLOCK, payload.size - offset);
    const bytes = await reader.read(offset, length, signal);
    check(bytes.length === length);
    yield bytes;
  }
}
// A damaged original would make the restore refuse the whole backup, so find
// it before anything is written. The header needs the final count as well.
async function intact(
  payload: Payload,
  signal: AbortSignal,
  read: (bytes: number) => void,
) {
  const hash = sha256.create();
  try {
    for await (const chunk of chunks(payload, signal)) {
      hash.update(chunk);
      read(chunk.length);
    }
  } catch {
    signal.throwIfAborted();
    return false;
  }
  return bytesToHex(hash.digest()) === payload.sha256;
}
export function createArchive(r: Repositories, reindex: Reindex): ArchivePort {
  return {
    async estimate(mode) {
      const found = await plan(r, mode, new AbortController().signal);
      return layout(found, found.payloads).estimate;
    },
    async write(mode, sink, job) {
      const controller = new AbortController();
      const signal = controller.signal;
      const cancel = () => controller.abort(job.signal.reason);
      const changed = (parts: object) => {
        if (
          Object.keys(parts).some((part) =>
            part.startsWith('idb://' + r.db.name + '/'),
          )
        )
          controller.abort(new Error('The library changed. Please try again.'));
      };
      const output = sink.getWriter();

      job.signal.addEventListener('abort', cancel);
      try {
        job.signal.throwIfAborted();
        if (!r.db.isOpen()) await r.db.open();
        Dexie.on('storagemutated', changed);
        const found = await plan(r, mode, signal);
        let done = 0;
        let total =
          layout(found, found.payloads).estimate +
          found.payloads.reduce((sum, p) => sum + (p.sha256 ? p.size : 0), 0);
        const payloads: Payload[] = [];
        for (const payload of found.payloads) {
          const good =
            !payload.sha256 ||
            (await intact(payload, signal, (bytes) => {
              done += bytes;
              job.progress(done, total);
            }));
          signal.throwIfAborted();
          if (good) payloads.push(payload);
        }
        const { estimate, header } = layout(found, payloads);
        total = done + estimate;
        const zip = new ZipWriter(
          new WritableStream<Uint8Array>({
            async write(data) {
              signal.throwIfAborted();
              await output.write(data);
              done += data.length;
              job.progress(done, total);
            },
          }),
          { zip64: true, level: 0, useWebWorkers: false, bufferedWrite: false },
        );
        async function* lines() {
          for await (const [kind, value] of metadata(r)) {
            signal.throwIfAborted();
            recordKey(kind, value);
            yield line(kind, value);
          }
        }
        await zip.add(BACKUP_FILE, new Blob([header]).stream(), { signal });
        await zip.add(records, stream(lines()), { signal });
        for (const payload of payloads)
          await zip.add(payload.name, stream(chunks(payload, signal)), {
            signal,
          });
        await zip.close();
        signal.throwIfAborted();
        job.progress(done, done);
        signal.throwIfAborted();
        await output.close();
        const packed = new Set(payloads.map((p) => p.name));
        return {
          missing: found.music.filter((key) => !packed.has('audio/' + key)).length,
        };
      } catch (error) {
        await output.abort(error).catch(() => undefined);
        signal.throwIfAborted();
        throw error;
      } finally {
        output.releaseLock();
        Dexie.on('storagemutated').unsubscribe(changed);
        job.signal.removeEventListener('abort', cancel);
      }
    },
    stage: (parts, job) => stage(r, reindex, parts, job),
  };
}
