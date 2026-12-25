export const PARTS = ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other'] as const;
export type Part = (typeof PARTS)[number];

export const SAMPLE_RATE = 44100;
/** Frames in one stored piece of a part (5 seconds). */
export const PIECE_FRAMES = 220500;
export const PEAKS_PER_SECOND = 50;

/** Times are in seconds. */
export type Beat = { t: number; down: boolean };
/** Includes `a`, excludes `b`. Seconds. */
export type Range = { a: number; b: number };

export type SongStatus = 'waiting' | 'downloading' | 'splitting' | 'ready' | 'failed';
export type Song = {
  id: string;
  title: string;
  artist: string;
  duration: number;
  frames: number;
  status: SongStatus;
  progress: number;
  error: string | null;
  addedAt: string;
  openedAt?: number | null;
  hasVideo?: boolean;
  /** Split for TempoDojo, which gets the picture from YouTube. */
  soundOnly?: boolean;
  sourceUrl?: string;
  /** The song that is the same recording, when this one wasn't split for that reason. */
  sameAs?: string | null;
  /** Who has it on their list in TempoDojo. */
  people?: string[];
};

export type SongState = {
  speed: number;
  click: boolean;
  clickVolume: number;
  loop: (Range & { on: boolean }) | null;
  parts: Record<Part, { volume: number; mute: boolean }>;
  /** null means use the detected beats. */
  beats: Beat[] | null;
};

export type WorkerState = 'ok' | 'away' | 'outdated';

export type SongDetail = {
  song: Song;
  beats: Beat[];
  peaks: Record<Part, number[]>;
  state: SongState;
  near: boolean;
};

/** What the server says about a song that no longer exists. */
export const DELETED = 'This song was deleted.';
/** What the server says when a file couldn't be read as audio. */
export const UNREADABLE = "This file couldn't be read as audio.";
