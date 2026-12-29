import {
  PIECE_FRAMES,
  wantedPieces,
  type EngineLoader,
  type FrameLoop,
  type LocalLoaderCallbacks,
} from '@tempodojo/stem-player';

export type LocalPieceReader = (pieceIndex: number, signal: AbortSignal) => Promise<Int16Array>;

export type LocalLoaderStats = {
  residentPieces: number;
  peakResidentPieces: number;
  queuedPcmBytes: number;
  peakQueuedPcmBytes: number;
  piecesLoaded: number;
  piecesDropped: number;
  heldIndices: number[];
};

const PARALLEL = 1; // Sequential per worker; avoids redundant seeks inside the worker.

/**
 * Local piece loader reusing stem-player's `wantedPieces` policy.
 * Keeps at most 8 resident 5-second stereo Int16 pieces in memory and cancels
 * out-of-window loads immediately on seek.
 */
export class LocalPieceLoader implements EngineLoader {
  private readonly totalFrames: number;
  private readonly readPiece: LocalPieceReader;
  private readonly callbacks: LocalLoaderCallbacks;
  private readonly held = new Map<number, number>(); // pieceIndex -> byteLength
  private readonly loading = new Map<number, AbortController>();
  private wanted: number[] = [];
  private disposed = false;

  private peakResidentPieces = 0;
  private queuedPcmBytes = 0;
  private peakQueuedPcmBytes = 0;
  private piecesLoaded = 0;
  private piecesDropped = 0;

  constructor(totalFrames: number, readPiece: LocalPieceReader, callbacks: LocalLoaderCallbacks) {
    this.totalFrames = totalFrames;
    this.readPiece = readPiece;
    this.callbacks = callbacks;
  }

  update(reading: number, loop: FrameLoop): void {
    if (this.disposed) return;
    this.wanted = wantedPieces(reading, loop, this.totalFrames);

    for (const [index, controller] of this.loading) {
      if (!this.wanted.includes(index)) {
        controller.abort();
        this.loading.delete(index);
      }
    }

    for (const [index, bytes] of this.held) {
      if (!this.wanted.includes(index)) {
        this.held.delete(index);
        this.queuedPcmBytes = Math.max(0, this.queuedPcmBytes - bytes);
        this.piecesDropped++;
        this.callbacks.onDrop(index);
      }
    }

    this.startNext();
  }

  dispose(): void {
    this.disposed = true;
    this.wanted = [];
    for (const controller of this.loading.values()) controller.abort();
    this.loading.clear();
    this.held.clear();
    this.queuedPcmBytes = 0;
  }

  stats(): LocalLoaderStats {
    return {
      residentPieces: this.held.size,
      peakResidentPieces: this.peakResidentPieces,
      queuedPcmBytes: this.queuedPcmBytes,
      peakQueuedPcmBytes: this.peakQueuedPcmBytes,
      piecesLoaded: this.piecesLoaded,
      piecesDropped: this.piecesDropped,
      heldIndices: [...this.held.keys()].sort((a, b) => a - b),
    };
  }

  resetPeakStats(): void {
    this.peakResidentPieces = this.held.size;
    this.peakQueuedPcmBytes = this.queuedPcmBytes;
  }

  private startNext(): void {
    if (this.disposed) return;
    for (const index of this.wanted) {
      if (this.loading.size >= PARALLEL) return;
      if (!this.held.has(index) && !this.loading.has(index)) {
        void this.load(index);
      }
    }
  }

  private async load(index: number): Promise<void> {
    const controller = new AbortController();
    this.loading.set(index, controller);
    try {
      const pcm = await this.readPiece(index, controller.signal);
      if (controller.signal.aborted || this.disposed || !this.wanted.includes(index)) return;
      const expectedFrames = Math.min(PIECE_FRAMES, Math.max(0, this.totalFrames - index * PIECE_FRAMES));
      const bytes = Math.max(pcm.byteLength, expectedFrames * 4);
      this.held.set(index, bytes);
      this.queuedPcmBytes += bytes;
      this.piecesLoaded++;
      if (this.held.size > this.peakResidentPieces) this.peakResidentPieces = this.held.size;
      if (this.queuedPcmBytes > this.peakQueuedPcmBytes) this.peakQueuedPcmBytes = this.queuedPcmBytes;
      // Single stereo part at index 0; PartMixer initializes all part gains to 1.
      this.callbacks.onPiece(index, [pcm]);
    } catch (error) {
      if (controller.signal.aborted || this.disposed) return;
      this.callbacks.onError(error instanceof Error ? error : new Error(String(error)));
    } finally {
      this.loading.delete(index);
      this.startNext();
    }
  }
}
