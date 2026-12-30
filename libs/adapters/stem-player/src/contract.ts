import type { SheetAnswer, SheetMark, SheetNews } from '@tempodojo/core-drumsheet';
import type { MySections, SectionChange, SectionsAnswer, SongLevels } from '@tempodojo/core-songlab';
import type { VideoPlayer } from '@tempodojo/youtube';

export type StemStatus = 'waiting' | 'downloading' | 'splitting' | 'ready' | 'failed';

/** What STEM says about a song on this person's list. duration, frames and pieces are 0 until it is ready. */
export interface StemSong {
  id: string;
  video: string;
  title: string;
  artist: string;
  status: StemStatus;
  progress: number;
  error: string | null;
  worker: 'ok' | 'away' | 'outdated';
  duration: number;
  frames: number;
  pieces: number;
  /** What is at `t` in the split is at `t + shift` in the video. From -20 to 20 s. */
  shift: number;
  /** Seconds in the split, and 1 on the first beat of a bar. Missing from an older STEM. */
  beats?: [t: number, down: 0 | 1][];
  /** Found sections and drum marks. Missing from an older STEM or if malformed. */
  sections?: SectionsAnswer;
  sheet?: SheetNews;
}

/**
 * signed-out: this device's pass no longer counts. gone: the song isn't on the list.
 * away: STEM can't be asked now, try again. refused: STEM said no, and `message` says why.
 */
export type StemErrorKind = 'signed-out' | 'gone' | 'away' | 'refused';

export class StemError extends Error {
  constructor(
    public readonly kind: StemErrorKind,
    message: string,
  ) {
    super(message);
    this.name = 'StemError';
  }
}

/** Every call rejects with a StemError. */
export interface StemApi {
  activate(code: string, label: string): Promise<{ name: string }>;
  me(): Promise<{ name: string }>;
  deactivate(): Promise<void>;
  /** Also takes a song that is on the list already, and retries one that failed. */
  add(youtubeId: string): Promise<StemSong>;
  song(id: string): Promise<StemSong>;
  remove(id: string): Promise<void>;
  /** Playing started. */
  used(id: string): Promise<void>;
  sheet(id: string): Promise<SheetAnswer>;
  saveMarks(id: string, marks: SheetMark[]): Promise<{ kept: string[]; marksAt: number }>;
  saveSections(
    id: string,
    body: MySections & { changes: SectionChange[] },
  ): Promise<{ mine: MySections; kept: string[] }>;
  pieceUrl(id: string, part: string, index: number): string;
}

export type LostReason = 'signed-out' | 'gone' | 'broken';

export interface SplitState {
  /** Play was pressed, and this is what the song waits for. */
  waiting: 'picture' | 'sound' | null;
  /** The wait has taken 3 s for the picture or 10 s for the sound. */
  long: boolean;
  /** The picture can't be shown. The song plays without it. */
  soundOnly: boolean;
  /** The browser refused to start the sound. */
  blocked: boolean;
  /** The split can't be played any more. Final. */
  lost: LostReason | null;
}

/** A split song with its picture. Times are times of the video. `play` must be called inside a tap or key press. */
export interface SplitPlayer extends VideoPlayer {
  /** Repeats this part without a gap in the sound. */
  setLoop(range: { a: number; b: number } | null): void;
  /** After each complete time through the loop. */
  onLoopPass(cb: () => void): () => void;
  setDrums(on: boolean): void;
  /** 0–100 for each part; a missing part is 100. Drums stay silent while drums are off. */
  setLevels(levels: SongLevels): void;
  /** 0–100; 0 is off. Does nothing for a song without beats. */
  setClick(volume: number): void;
  /** Clicks twice for every beat one feels. */
  setDouble(on: boolean): void;
  playWithoutPicture(): void;
  /** Pauses and stops following the picture while false; sound keeps going. On at first. */
  showPicture(on: boolean): void;
  state(): SplitState;
  onState(cb: (state: SplitState) => void): () => void;
}
