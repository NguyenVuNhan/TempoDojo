/** A video player bound to one element. Times are seconds. */
export interface VideoPlayer {
  /** Resolves when the video can be controlled; rejects VideoError('unavailable') if it cannot load. */
  ready: Promise<void>;
  play(): void;
  pause(): void;
  /** Never starts a video that has not been played yet. */
  seek(sec: number): void;
  /** Keeps the video silent. Call it again to undo YouTube's own sound button. */
  mute?(): void;
  time(): number;
  duration(): number;
  setRate(rate: number): void;
  /** Playback rates this video allows. */
  rates(): number[];
  /** The speed the player says it plays. */
  rate?(): number;
  /** Fires on every change, also one nobody asked for. */
  onRate?(cb: (rate: number) => void): () => void;
  onPlaying(cb: (playing: boolean) => void): () => void;
  /** Fires when the video reaches its end, just before onPlaying(false). */
  onEnded?(cb: () => void): () => void;
  /** Fires when the video fails after it was ready, for example because embedding is not allowed. */
  onError?(cb: () => void): () => void;
  /** A finger went into the picture. Where is not known. */
  onTap?(cb: () => void): () => void;
  destroy(): void;
}

export class VideoError extends Error {
  constructor(public readonly code: 'unavailable') {
    super(code);
    this.name = 'VideoError';
  }
}
