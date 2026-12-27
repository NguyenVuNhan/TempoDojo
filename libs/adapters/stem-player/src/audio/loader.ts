import { DELETED, PARTS, PIECE_FRAMES, type Part } from '../types';

export type PieceUrl = (part: Part, index: number) => string;
export type FrameLoop = { a: number; b: number } | null;

const AHEAD = 3;
const MAX_PIECES = 8;
const PARALLEL = 2;
const RETRY_MS = [500, 1000, 2000, 4000];
/** A phone that loses signal can leave a request hanging without ever failing. */
const TIMEOUT_MS = 15_000;

/** The pieces worth having in memory, most urgent first. All arguments are in frames. */
export function wantedPieces(reading: number, loop: FrameLoop, totalFrames: number): number[] {
  const last = Math.ceil(totalFrames / PIECE_FRAMES) - 1;
  const current = Math.min(last, Math.floor(reading / PIECE_FRAMES));
  const active = loop !== null && reading < loop.b ? loop : null;
  const loopFirst = active ? Math.floor(active.a / PIECE_FRAMES) : 0;
  const loopLast = active ? Math.floor((active.b - 1) / PIECE_FRAMES) : last;

  const wanted = new Set([current]);
  let next = current;
  for (let i = 0; i < AHEAD; i++) {
    if (next < loopLast) next++;
    else if (active) next = loopFirst;
    else break;
    wanted.add(next);
  }
  if (active) {
    wanted.add(loopFirst);
    if (loopFirst < loopLast) wanted.add(loopFirst + 1);
  }
  if (current > 0) wanted.add(current - 1);
  return [...wanted].slice(0, MAX_PIECES);
}

class MissingPiece extends Error {}

const MISSING_PART = 'Part of this song is missing from the library.';

async function readDetail(response: Response): Promise<string | null> {
  try {
    const body = (await response.json()) as { detail?: unknown };
    return typeof body?.detail === 'string' ? body.detail : null;
  } catch {
    return null;
  }
}

type Options = {
  totalFrames: number;
  pieceUrl: PieceUrl;
  /** Turns a file into this many frames of interleaved 16-bit stereo. */
  decode: (file: ArrayBuffer, frames: number) => Promise<Int16Array>;
  onPiece: (index: number, parts: Int16Array[]) => void;
  onDrop: (index: number) => void;
  onError: (error: Error) => void;
  onSignedOut?: () => void;
  fetch?: (url: string, init?: RequestInit) => Promise<Response>;
};

/** Keeps the audio around the playhead loaded, through dropped connections. */
export class PieceLoader {
  private readonly options: Options;
  private readonly held = new Set<number>();
  private readonly missing = new Set<number>();
  private readonly loading = new Map<number, AbortController>();
  private wanted: number[] = [];
  private signedOut = false;

  constructor(options: Options) {
    this.options = options;
  }

  update(reading: number, loop: FrameLoop): void {
    this.wanted = wantedPieces(reading, loop, this.options.totalFrames);
    for (const [index, controller] of this.loading) {
      if (!this.wanted.includes(index)) {
        controller.abort();
        this.loading.delete(index);
      }
    }
    for (const index of this.held) {
      if (!this.wanted.includes(index)) {
        this.held.delete(index);
        this.options.onDrop(index);
      }
    }
    this.startNext();
  }

  dispose(): void {
    this.wanted = [];
    for (const controller of this.loading.values()) controller.abort();
    this.loading.clear();
  }

  private startNext(): void {
    for (const index of this.wanted) {
      if (this.loading.size >= PARALLEL) return;
      if (!this.held.has(index) && !this.loading.has(index) && !this.missing.has(index)) void this.load(index);
    }
  }

  private async load(index: number): Promise<void> {
    const controller = new AbortController();
    this.loading.set(index, controller);
    try {
      const parts = await Promise.all(PARTS.map((part) => this.loadPart(part, index, controller.signal)));
      if (controller.signal.aborted) return;
      this.held.add(index);
      this.options.onPiece(index, parts);
    } catch (error) {
      if (controller.signal.aborted) return;
      controller.abort();
      this.missing.add(index);
      this.options.onError(error as Error);
    }
    this.loading.delete(index);
    this.startNext();
  }

  private async loadPart(part: Part, index: number, signal: AbortSignal): Promise<Int16Array> {
    const get = this.options.fetch ?? ((url: string, init?: RequestInit) => fetch(url, init));
    const frames = Math.min(PIECE_FRAMES, this.options.totalFrames - index * PIECE_FRAMES);
    for (let attempt = 0; ; attempt++) {
      const request = new AbortController();
      const stop = () => request.abort(signal.reason);
      signal.addEventListener('abort', stop, { once: true });
      const timer = setTimeout(() => request.abort(new Error('The request took too long.')), TIMEOUT_MS);
      try {
        const response = await get(this.options.pieceUrl(part, index), { signal: request.signal });
        if (response.status === 401) {
          if (!this.signedOut) {
            this.signedOut = true;
            this.options.onSignedOut?.();
          }
          throw new Error('Sign in again to continue.');
        }
        if (response.status === 404) {
          const detail = await readDetail(response);
          throw new MissingPiece(detail === DELETED ? DELETED : MISSING_PART);
        }
        if (!response.ok) throw new Error(`The server answered ${response.status}.`);
        this.signedOut = false;
        return await this.options.decode(await response.arrayBuffer(), frames);
      } catch (error) {
        if (error instanceof MissingPiece || signal.aborted) throw error;
        await wait(RETRY_MS[Math.min(attempt, RETRY_MS.length - 1)], signal);
      } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', stop);
      }
    }
  }
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(signal.reason);
    }, { once: true });
  });
}
