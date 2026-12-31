import type { FoundSections } from './found';

export type SongKind = 'gp' | 'youtube' | 'pdf' | 'audio';

export type AudioInfo = {
  format: 'mp3' | 'wav';
  artist: string;
  size: number;
  sha256: string;
  /** Frames at 44,100 per second after trimming encoder delay. */
  frames: number;
  oneSec: number | null;
  countIn: boolean;
};

export type AudioIndex = {
  version: 1;
  rate: number;
  delay: number;
  padding: number;
  points: [byte: number, frame: number, discardMp3Frames: number, discardPcmFrames: number][];
};

/** Bars are 1-based and inclusive; times are seconds. */
export type LoopRange =
  | { kind: 'bars'; startBar: number; endBar: number }
  | { kind: 'time'; startSec: number; endSec: number };

export interface Section {
  id: string;
  name: string;
  range: LoopRange;
  /** Highest tempo (percent of the original) played cleanly; never lowered. */
  bestCleanPercent: number | null;
  /** Ladder exercise this section needs, e.g. a fill that needs 16th kick doubles. */
  exerciseId: string | null;
  /** Imported from the score's own section markers. */
  fromFile: boolean;
}

/** Loop starts slow and steps toward the target every N passes (percent of original tempo). */
export interface LoopTrainer {
  startPercent: number;
  targetPercent: number;
  stepPercent: number;
  everyPasses: number;
}

/** The split of a YouTube song. Only this device's activation can play it. */
export interface SongStem { id: string; drums: boolean; ready: boolean }

export type SongPart = 'vocals' | 'drums' | 'bass' | 'guitar' | 'piano' | 'other';
export type SongLevels = Partial<Record<SongPart, number>>;
export interface SongMix { levels: SongLevels; click: boolean; clickLevel: number }

export const DEFAULT_MIX: SongMix = { levels: {}, click: false, clickLevel: 60 };

export interface Song {
  id: string;
  title: string;
  kind: SongKind;
  /** Stored file for gp, pdf and audio songs. */
  fileId: string | null;
  fileName: string | null;
  /** The video for youtube songs, or the audio paired with a pdf. */
  youtubeId: string | null;
  /** Original song tempo for the YouTube count-in and audio beat timing. */
  bpm: number | null;
  audio?: AudioInfo;
  sections: Section[];
  /** Last tempo used, percent of the original (100 = as written / recorded). */
  lastPercent: number;
  trainer: LoopTrainer | null;
  /** The last loop set, kept for the next visit. Songs stored before this have none. */
  loop?: LoopRange | null;
  stem?: SongStem | null;
  /** Volumes and click of a split song. Missing: every part 100, click off at 60. */
  mix?: SongMix | null;
  /** Count the song twice as fast as it feels. */
  doubleBeats?: boolean;
  /** Sections found by STEM, with the person's own corrections and undo stack. */
  found?: FoundSections | null;
  createdAt: number;
  lastOpenedAt: number | null;
}

export type AudioSong = Song & { kind: 'audio'; audio: AudioInfo; fileId: string; youtubeId: null };

/** What the notation adapter reports about a loaded score. Bars are 1-based. */
export interface ScoreInfo {
  title: string;
  barCount: number;
  tempo: number;
  markers: { bar: number; name: string }[];
}
