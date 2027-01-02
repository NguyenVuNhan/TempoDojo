import type { FoundSections, ScoreInfo, Song, SongStem } from '@tempodojo/core-songlab';
import type { NotationOptions, NotationPlayer, SheetView, SheetViewOptions } from '@tempodojo/notation';
import type { PdfDoc } from '@tempodojo/pdf';
import type { inspectAudio, openLocal, SplitPlayer, StemApi, StemSong } from '@tempodojo/stem-player';
import type { AudioRepository, FileRepository, SheetRepository, SongRepository, storageUsage, StoredFile } from '@tempodojo/storage';
import type { VideoPlayer } from '@tempodojo/youtube';

/** Platform players behind interfaces, so song screens are tested with fakes. */
export interface PlayerFactories {
  inspectAudio?: typeof inspectAudio;
  openLocal?: typeof openLocal;
  notation(el: HTMLElement, opts: NotationOptions): NotationPlayer;
  sheet?(el: HTMLElement, opts: SheetViewOptions): Promise<SheetView>;
  video(el: HTMLElement, videoId: string): VideoPlayer;
  split?(el: HTMLElement, song: StemSong, drums: boolean, api: StemApi): SplitPlayer;
  pdf(bytes: Uint8Array): Promise<PdfDoc>;
  /** Reads a GP/MusicXML file far enough for its title, bars and markers; rejects NotationError. */
  probeScore(bytes: Uint8Array): Promise<ScoreInfo>;
}

export interface SongRepos {
  sheets?: SheetRepository;
  audio?: AudioRepository;
  usage?: typeof storageUsage;
  songs: SongRepository;
  files: FileRepository;
}

export type SongImportErrorCode =
  | 'unsupported' | 'unreadable-score' | 'unreadable-pdf' | 'bad-youtube-link'
  | 'unreadable-audio' | 'not-loaded' | 'wrong-original' | 'too-large' | 'too-long' | 'full';

export class SongImportError extends Error {
  constructor(public readonly code: SongImportErrorCode, detail = '') {
    super(IMPORT_MESSAGES[code].replace('[size]', detail) +
      (code === 'too-large' || code === 'too-long' ? ' ' + detail : ''));
    this.name = 'SongImportError';
  }
}

/** What the drummer reads for each import problem. */
export const IMPORT_MESSAGES: Record<SongImportErrorCode, string> = {
  unsupported: 'TempoDojo opens Guitar Pro, MusicXML and PDF files.',
  'unreadable-audio': 'We couldn’t read this recording. Try an MP3 or a PCM WAV.',
  'not-loaded': 'This part of TempoDojo didn’t load. Check your connection and try again.',
  'wrong-original': 'That’s a different file. Your practice is unchanged.',
  'too-large': 'Choose a file of 300 MB or less.',
  'too-long': 'Choose a recording of three hours or less.',
  full: 'There isn’t enough room. Free up [size] and try again.',
  'unreadable-score': 'This file could not be opened as a Guitar Pro or MusicXML score.',
  'unreadable-pdf': 'This file is not a readable PDF.',
  'bad-youtube-link': 'That is not a YouTube link.',
};

/** The song library: what useSongs returns and the Songs screen and players use. */
export interface SongLibrary {
  loaded: boolean;
  /** Last opened first, then newest added. */
  songs: Song[];
  importFile(file: File, signal?: AbortSignal): Promise<Song>;
  relink?(songId: string, file: File, signal?: AbortSignal): Promise<void>;
  hasOriginal?(fileId: string): Promise<boolean>;
  /** Rejects SongImportError('bad-youtube-link'). Title falls back to "YouTube video". */
  addYoutube(input: { url: string; title: string; bpm: number | null }): Promise<Song>;
  /** The only way to change a title by hand. `update` keeps what is stored. */
  rename(id: string, title: string): Promise<void>;
  update(song: Song): Promise<void>;
  remove(id: string): Promise<void>;
  /** Marks the song as just opened. */
  touch(id: string): Promise<void>;
  file(id: string): Promise<StoredFile | undefined>;
}

export interface StemLibrary extends SongLibrary {
  fill(songId: string, found: { title?: string; bpm?: number | null; countedBpm?: number | null }): Promise<void>;
  /** The only way to change a song's stem part. `update` keeps what is stored. */
  setStem(songId: string, stem: SongStem | null): Promise<void>;
  /** The only way to change `found`. `make` gets what is stored now. */
  setFound(songId: string, make: (now: FoundSections | null) => FoundSections | null): Promise<void>;
}
