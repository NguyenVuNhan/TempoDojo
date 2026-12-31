import Dexie, { type Table } from 'dexie';
import type { Preset } from '@tempodojo/core-metronome';
import type { Progress } from '@tempodojo/core-ladder';
import type { PracticeEvent } from '@tempodojo/core-practice';
import type { AudioIndex, Song } from '@tempodojo/core-songlab';
import type { StoredSheet } from './sheet-repository';
import type { StoredFile } from './song-repository';

export type StoredAudio = { fileId: string; sha256: string } & (
  | { ready: false; session: string }
  | { ready: true; size: number; index: AudioIndex; cover?: Blob; blockId?: string }
);

interface AudioBlock {
  fileId: string;
  index: number;
  bytes: Blob;
}

export interface RestoreRow {
  session: string;
  kind: string;
  id: string;
  value: unknown;
}

export interface KvRow {
  key: string;
  value: unknown;
}

export class TempoDojoDb extends Dexie {
  presets!: Table<Preset, string>;
  kv!: Table<KvRow, string>;
  progress!: Table<Progress, string>;
  events!: Table<PracticeEvent, string>;
  songs!: Table<Song, string>;
  sheets!: Table<StoredSheet, string>;
  files!: Table<StoredFile, string>;
  audioFiles!: Table<StoredAudio, string>;
  audioBlocks!: Table<AudioBlock, [string, number]>;
  restoreRows!: Table<RestoreRow, [string, string, string]>;

  constructor(name: string) {
    super(name);
    this.version(1).stores({
      presets: 'id, updatedAt',
      kv: 'key',
    });
    this.version(2).stores({
      presets: 'id, updatedAt',
      kv: 'key',
      progress: 'exerciseId, lastPracticedAt',
      events: 'id, at',
    });
    this.version(3).stores({
      presets: 'id, updatedAt',
      kv: 'key',
      progress: 'exerciseId, lastPracticedAt',
      events: 'id, at',
      songs: 'id, lastOpenedAt',
      files: 'id',
    });
    this.version(4).stores({ sheets: 'songId' });
    this.version(5).stores({
      audioFiles: 'fileId,sha256',
      audioBlocks: '[fileId+index],fileId',
      restoreRows: '[session+kind+id],session',
    });
  }
}
