import Dexie from 'dexie';
import type { AudioIndex, AudioSong, Song } from '@tempodojo/core-songlab';
import type { StoredAudio, TempoDojoDb } from './db';

export interface AudioSource {
  size: number;
  read(offset: number, length: number, signal: AbortSignal): Promise<Uint8Array>;
}

export interface AudioRepository {
  save(
    song: AudioSong,
    file: File,
    index: AudioIndex,
    cover: Blob | undefined,
    signal: AbortSignal,
  ): Promise<void>;
  open(fileId: string): Promise<{ source: AudioSource; index: AudioIndex } | undefined>;
  cover(fileId: string): Promise<Blob | undefined>;
  find(sha256: string): Promise<AudioSong | undefined>;
}

export class DuplicateAudioError extends Error {
  override name = 'DuplicateAudioError';
  constructor(readonly songId: string) {
    super('Audio already belongs to another song');
  }
}

export const BLOCK = 1024 * 1024;
type Ready = Extract<StoredAudio, { ready: true }>;

function blocks(db: TempoDojoDb, id: string) {
  return db.audioBlocks.where('fileId').equals(id);
}

export async function removeAudio(db: TempoDojoDb, fileId: string) {
  const row = await db.audioFiles.get(fileId);
  if (row && !row.ready) return;
  // Songs with the same recording can share its blocks.
  const key = row?.blockId ?? fileId;
  const shared = await db.audioFiles
    .filter((other) => other.ready && other.fileId !== fileId && (other.blockId ?? other.fileId) === key)
    .first();
  if (!shared) await blocks(db, key).delete();
  await db.audioFiles.delete(fileId);
}

// Check keys only. Opening an original must never materialize its Blobs.
async function complete(db: TempoDojoDb, fileId: string) {
  const row = await db.audioFiles.get(fileId);
  if (!row?.ready) return;
  const keys = await blocks(db, row.blockId ?? fileId).primaryKeys();
  if (keys.length === Math.ceil(row.size / BLOCK) && keys.every((key, i) => key[1] === i)) return row;
  return undefined;
}

export class MissingAudioBlockError extends Error {}

export function source(db: TempoDojoDb, row: Pick<Ready, 'fileId' | 'size' | 'blockId'>): AudioSource {
  return {
    size: row.size,
    async read(offset, length, signal) {
      signal.throwIfAborted();
      if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 0) {
        throw new RangeError('Invalid audio range');
      }
      const end = Math.min(offset + length, row.size);
      const result = new Uint8Array(Math.max(0, end - offset));
      for (let pos = offset; pos < end;) {
        const index = Math.floor(pos / BLOCK);
        const part = await db.audioBlocks.get([row.blockId ?? row.fileId, index]);
        signal.throwIfAborted();
        const from = pos % BLOCK;
        const count = Math.min(BLOCK - from, end - pos);
        if (!part || part.bytes.size < from + count) throw new MissingAudioBlockError('Missing audio block');
        const data = await part.bytes.slice(from, from + count).arrayBuffer();
        signal.throwIfAborted();
        result.set(new Uint8Array(data), pos - offset);
        pos += count;
      }
      return result;
    },
  };
}

function lockName(db: TempoDojoDb, session: string) {
  return `tempodojo:${db.name}:audio:${session}`;
}

/** Removes the unpublished files and restore rows of one session. */
export function discardStaged(db: TempoDojoDb, session: string) {
  return db.transaction('rw', db.audioFiles, db.audioBlocks, db.restoreRows, async () => {
    const staged = await db.audioFiles.filter((row) => !row.ready && row.session === session).toArray();
    for (const row of staged) {
      await blocks(db, row.fileId).delete();
      await db.audioFiles.delete(row.fileId);
    }
    await db.restoreRows.where('session').equals(session).delete();
  });
}

// The archive stager must hold this same session lock until apply/discard.
async function recover(db: TempoDojoDb) {
  const locks = globalThis.navigator?.locks;
  if (!locks) return; // Without proof of abandonment, leave other tabs alone.
  const sessions = new Set((await db.restoreRows.orderBy('session').uniqueKeys()) as string[]);
  await db.audioFiles.each((row) => {
    if (!row.ready) sessions.add(row.session);
  });
  for (const session of sessions) {
    await locks.request(lockName(db, session), { ifAvailable: true }, (lock) => {
      if (!lock) return;
      return Dexie.vip(() => discardStaged(db, session));
    });
  }
}

function isAudio(song: Song): song is AudioSong {
  return song.kind === 'audio' && !!song.audio && song.fileId !== null && song.youtubeId === null;
}

export function createAudioRepository(db: TempoDojoDb): AudioRepository {
  // Dexie refuses to open when this fails, and leftovers aren't worth losing the app for.
  db.on('ready', () => recover(db).catch(() => undefined), true);
  const tables = [db.songs, db.audioFiles, db.audioBlocks];

  async function find(sha256: string) {
    const match = await db.songs.filter((s) => isAudio(s) && s.audio.sha256 === sha256).first();
    return match && isAudio(match) ? match : undefined;
  }

  // Ownership lives on songs, including songs restored without their originals.
  async function check(song: AudioSong) {
    const stored = await db.songs.get(song.id);
    if (stored && (!isAudio(stored) || stored.audio.sha256 !== song.audio.sha256)) {
      throw new Error('Wrong original');
    }
    const owner = await find(song.audio.sha256);
    if (owner && owner.id !== song.id) throw new DuplicateAudioError(owner.id);
    if (stored && isAudio(stored)) {
      const current = await complete(db, stored.fileId);
      if (current?.sha256 === song.audio.sha256 && current.size === stored.audio.size) return;
      return { ...stored, fileId: song.fileId, fileName: song.fileName };
    }
    return song;
  }

  return {
    find,
    async open(fileId) {
      const row = await db.transaction('r', db.audioFiles, db.audioBlocks, () => complete(db, fileId));
      return row && { index: row.index, source: source(db, row) };
    },
    async cover(fileId) {
      const row = await db.audioFiles.get(fileId);
      return row?.ready ? row.cover : undefined;
    },
    async save(song, file, index, cover, signal) {
      signal.throwIfAborted();
      if (!db.isOpen()) await db.open();
      // Serialize retries of the same destination. Other file IDs can stage in parallel.
      const session = `save:${song.fileId}`;
      const sha256 = song.audio.sha256;
      async function stage() {
        const candidate = await db.transaction('r', tables, () => check(song));
        if (!candidate) return;
        if (!file.size || file.size !== candidate.audio.size) throw new Error('Wrong file size');
        signal.throwIfAborted();
        // An incomplete original may still occupy the requested key. Never overwrite
        // its blocks in place, even when the caller reuses the original file ID.
        const occupied = (await db.audioFiles.get(song.fileId)) || (await blocks(db, song.fileId).count());
        const key = occupied ? crypto.randomUUID() : song.fileId;
        await db.audioFiles.add({ fileId: key, sha256, session, ready: false });
        try {
          for (let offset = 0; offset < file.size; offset += BLOCK) {
            signal.throwIfAborted();
            const bytes = file.slice(offset, offset + BLOCK);
            if (bytes.size !== Math.min(BLOCK, file.size - offset)) throw new Error('Truncated audio block');
            await db.audioBlocks.add({ fileId: key, index: offset / BLOCK, bytes });
          }
          signal.throwIfAborted();
          await db.transaction('rw', tables, async (tx) => {
            const abort = () => tx.abort();
            signal.addEventListener('abort', abort, { once: true });
            tx.on('complete', () => signal.removeEventListener('abort', abort));
            tx.on('abort', () => signal.removeEventListener('abort', abort));
            signal.throwIfAborted();
            const next = await check(song);
            if (!next) {
              await blocks(db, key).delete();
              await db.audioFiles.delete(key);
              return;
            }
            const staged = await db.audioFiles.get(key);
            if (
              !staged ||
              staged.ready ||
              staged.session !== session ||
              (await blocks(db, key).count()) !== Math.ceil(file.size / BLOCK)
            ) {
              throw new Error('Incomplete audio staging');
            }
            const previous = await db.songs.get(song.id);
            if (key !== song.fileId && previous?.fileId !== song.fileId) throw new Error('File ID in use');
            if (previous?.fileId) await removeAudio(db, previous.fileId);
            if (key !== song.fileId) await db.audioFiles.delete(key);
            await db.audioFiles.put({
              fileId: song.fileId,
              sha256,
              ready: true,
              size: file.size,
              index,
              cover,
              ...(key !== song.fileId && { blockId: key }),
            });
            await db.songs.put(next);
          });
        } catch (error) {
          await db.transaction('rw', db.audioFiles, db.audioBlocks, async () => {
            const row = await db.audioFiles.get(key);
            if (row && !row.ready && row.session === session) {
              await blocks(db, key).delete();
              await db.audioFiles.delete(key);
            }
          });
          signal.throwIfAborted();
          throw error;
        }
      }
      const locks = globalThis.navigator?.locks;
      if (locks) await locks.request(lockName(db, session), { signal }, stage);
      else await stage();
    },
  };
}
