import type { SheetAnswer, SheetMark } from '@tempodojo/core-drumsheet';
import type { TempoDojoDb } from './db';

export interface StoredSheet {
  /** Set only after fetching full statements with drums, strokes and wedges. */
  format?: 2;
  songId: string;
  answer: SheetAnswer;
  /** Not in STEM yet, oldest first. */
  unsent: SheetMark[];
  beats: [t: number, down: 0 | 1][];
  duration: number;
}

export interface SheetRepository {
  get(songId: string): Promise<StoredSheet | undefined>;
  all(): Promise<StoredSheet[]>;
  /** A late answer must neither recreate a deleted song's sheet nor lose newer edits. */
  update(songId: string, change: (now: StoredSheet | undefined) => StoredSheet | undefined): Promise<void>;
}

export function createSheetRepositoryFromDb(db: TempoDojoDb): SheetRepository {
  return {
    get: (id) => db.sheets.get(id),
    all: () => db.sheets.toArray(),
    async update(songId, change) {
      await db.transaction('rw', [db.songs, db.sheets], async () => {
        if (!(await db.songs.get(songId))) return;
        const row = change(await db.sheets.get(songId));
        if (row) await db.sheets.put(row);
      });
    },
  };
}
