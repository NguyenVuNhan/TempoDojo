import { wantedPieces, type FrameLoop } from './audio/loader';
import type { openDecoder } from './local-decoder';
import { PIECE_FRAMES } from './types';

export type LoaderCallbacks = {
  onPiece(index: number, parts: Int16Array[]): void;
  onDrop(index: number): void;
  onError(error: Error): void;
};

/** The decoder owns a single seek cursor. Keep one request in flight. */
export class LocalLoader {
  private readonly held = new Set<number>();
  private wanted: number[] = [];
  private pending?: { index: number; controller: AbortController };
  private disposed = false;

  constructor(
    private readonly frames: number,
    private readonly decoder: Awaited<ReturnType<typeof openDecoder>>,
    private readonly callbacks: LoaderCallbacks,
  ) {}

  update(reading: number, loop: FrameLoop): void {
    if (this.disposed) return;
    const wanted = new Set(wantedPieces(reading, loop, this.frames));
    if (loop) {
      wanted.add(Math.floor(loop.a / PIECE_FRAMES));
      wanted.add(Math.floor((loop.b - 1) / PIECE_FRAMES));
    }
    this.wanted = [...wanted].slice(0, 8);
    if (this.pending && !this.wanted.includes(this.pending.index)) {
      this.pending.controller.abort();
      this.pending = undefined;
    }
    for (const index of this.held) {
      if (this.wanted.includes(index)) continue;
      this.held.delete(index);
      this.callbacks.onDrop(index);
    }
    this.next();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.pending?.controller.abort();
    this.decoder.close();
    this.held.clear();
  }

  private next(): void {
    if (this.pending || this.disposed) return;
    const index = this.wanted.find(i => !this.held.has(i));
    if (index === undefined) return;
    const controller = new AbortController();
    this.pending = { index, controller };
    this.decoder.read(index, controller.signal).then(pcm => {
      if (controller.signal.aborted) return;
      this.pending = undefined;
      this.held.add(index);
      this.callbacks.onPiece(index, [pcm]);
      this.next();
    }, error => {
      if (controller.signal.aborted) return;
      this.pending = undefined;
      this.callbacks.onError(error instanceof Error ? error : new Error(String(error)));
    });
  }
}
