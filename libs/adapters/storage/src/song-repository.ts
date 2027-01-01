import { liveQuery } from 'dexie';
import type { Song } from '@tempodojo/core-songlab';
import { createSheetRepositoryFromDb, type SheetRepository } from './sheet-repository';
import type { TempoDojoDb } from './db';
import { removeAudio } from './audio-repository';

export interface StoredFile {
  id: string;
  name: string;
  type: string;
  bytes: Uint8Array;
  size: number;
  addedAt: number;
}

export interface FileRepository {
  put(f: StoredFile): Promise<void>;
  get(id: string): Promise<StoredFile | undefined>;
  remove(id: string): Promise<void>;
  all(): Promise<StoredFile[]>;
  replaceAll(fs: StoredFile[]): Promise<void>;
}

export interface SongRepository {
  list(): Promise<Song[]>;
  get(id: string): Promise<Song | undefined>;
  /** Observes a song disappearing, including removal from another tab. */
  watchRemoval?(id: string, onRemoved: () => void): () => void;
  put(s: Song): Promise<void>;
  /** Writes an edit; false, and nothing written, when the song has been removed. */
  replace(s: Song): Promise<boolean>;
  remove(id: string): Promise<void>;
  replaceAll(ss: Song[]): Promise<void>;
}

export function createSongRepositoriesFromDb(db: TempoDojoDb): {
  sheets: SheetRepository;
  songs: SongRepository;
  files: FileRepository;
} {
  const songs: SongRepository = {
    async list(): Promise<Song[]> {
      const rows = await db.songs.toArray();
      return rows.sort((a, b) => {
        if (a.lastOpenedAt !== null && b.lastOpenedAt !== null) {
          if (b.lastOpenedAt !== a.lastOpenedAt) {
            return b.lastOpenedAt - a.lastOpenedAt;
          }
        } else if (a.lastOpenedAt !== null) {
          return -1;
        } else if (b.lastOpenedAt !== null) {
          return 1;
        }
        return b.createdAt - a.createdAt;
      });
    },

    async get(id: string): Promise<Song | undefined> {
      return db.songs.get(id);
    },

    watchRemoval(id, onRemoved) {
      const subscription = liveQuery(() => db.songs.get(id)).subscribe((song) => {
        if (!song) onRemoved();
      });
      return () => subscription.unsubscribe();
    },

    async put(s: Song): Promise<void> {
      await db.songs.put(s);
    },

    async replace(s: Song): Promise<boolean> {
      return db.transaction('rw', db.songs, async () => {
        if (!(await db.songs.get(s.id))) return false;
        await db.songs.put(s);
        return true;
      });
    },

    async remove(id: string): Promise<void> {
      await db.transaction('rw', [db.songs, db.files, db.sheets, db.audioFiles, db.audioBlocks], async () => {
        const existing = await db.songs.get(id);
        await db.songs.delete(id);
        await db.sheets.delete(id);
        const fileId = existing?.fileId;
        if (fileId && !(await db.songs.filter((song) => song.fileId === fileId).first())) {
          if (existing.kind === 'audio') await removeAudio(db, fileId);
          else await db.files.delete(fileId);
        }
      });
    },

    async replaceAll(ss: Song[]): Promise<void> {
      await db.transaction('rw', [db.songs, db.sheets, db.audioFiles, db.audioBlocks], async () => {
        const originals = new Set(ss.filter(song => song.kind === 'audio').map(song => song.fileId));
        for (const row of await db.audioFiles.toArray()) {
          if (row.ready && !originals.has(row.fileId)) await removeAudio(db, row.fileId);
        }
        const keep = new Set(ss.map((song) => song.id));
        await db.sheets.bulkDelete((await db.sheets.toCollection().primaryKeys()).filter((id) => !keep.has(id)));
        await db.songs.clear();
        if (ss.length > 0) {
          await db.songs.bulkPut(ss);
        }
      });
    },
  };

  const files: FileRepository = {
    async put(f: StoredFile): Promise<void> {
      await db.files.put(f);
    },

    async get(id: string): Promise<StoredFile | undefined> {
      return db.files.get(id);
    },

    async remove(id: string): Promise<void> {
      await db.files.delete(id);
    },

    async all(): Promise<StoredFile[]> {
      return db.files.toArray();
    },

    async replaceAll(fs: StoredFile[]): Promise<void> {
      await db.transaction('rw', db.files, async () => {
        await db.files.clear();
        if (fs.length > 0) {
          await db.files.bulkPut(fs);
        }
      });
    },
  };

  return { songs, files, sheets: createSheetRepositoryFromDb(db) };
}

export async function storageUsage(): Promise<{ usedBytes: number; quotaBytes: number } | null> {
  try {
    if (typeof navigator === 'undefined' || typeof navigator.storage?.estimate !== 'function') {
      return null;
    }
    const { usage, quota } = await navigator.storage.estimate();
    return {
      usedBytes: usage ?? 0,
      quotaBytes: quota ?? 0,
    };
  } catch {
    return null;
  }
}
