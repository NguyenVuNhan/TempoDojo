import { PieceLoader } from './audio/loader';
import { PARTS, PIECE_FRAMES } from './types';

const PIECES = 60;
const TOTAL_FRAMES = PIECES * PIECE_FRAMES;

describe('PieceLoader memory and abort bounds', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('plays 60 x 6 = 360 pieces from start to end asking once each, at most 12 in flight, and holding at most 8 x 6', async () => {
    vi.useFakeTimers();

    const requests = new Map<string, number>();
    const held = new Map<number, number>();
    const errors: Error[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    let heldParts = 0;
    let maxHeldParts = 0;

    const loader = new PieceLoader({
      totalFrames: TOTAL_FRAMES,
      pieceUrl: (part, index) => `/${part}/${index}`,
      decode: async () => new Int16Array(4),
      onPiece: (index, parts) => {
        held.set(index, parts.length);
        heldParts += parts.length;
        maxHeldParts = Math.max(maxHeldParts, heldParts);
      },
      onDrop: (index) => {
        const count = held.get(index) ?? 0;
        held.delete(index);
        heldParts -= count;
      },
      onError: (error) => errors.push(error),
      fetch: (url, init) => {
        requests.set(url, (requests.get(url) ?? 0) + 1);
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        return new Promise<Response>((resolve, reject) => {
          const timer = setTimeout(() => {
            inFlight--;
            resolve(new Response(new Uint8Array(4)));
          }, 50);
          init?.signal?.addEventListener(
            'abort',
            () => {
              clearTimeout(timer);
              inFlight--;
              reject(init.signal?.reason);
            },
            { once: true },
          );
        });
      },
    });

    for (let piece = 0; piece < PIECES; piece++) {
      loader.update(piece * PIECE_FRAMES, null);
      await vi.advanceTimersByTimeAsync(5000);
    }

    expect(errors).toEqual([]);
    expect(requests.size).toBe(PIECES * PARTS.length);
    for (const [url, count] of requests) {
      expect(count, url).toBe(1);
    }
    expect(maxInFlight).toBe(12);
    expect(maxInFlight).toBeLessThanOrEqual(12);
    expect(maxHeldParts).toBeLessThanOrEqual(8 * PARTS.length);
    expect(inFlight).toBe(0);

    loader.dispose();
  });

  it('never holds more than 8 x 6 parts even across a long loop', async () => {
    vi.useFakeTimers();

    const held = new Map<number, number>();
    const errors: Error[] = [];
    let heldParts = 0;
    let maxHeldParts = 0;
    let inFlight = 0;
    let maxInFlight = 0;

    const loader = new PieceLoader({
      totalFrames: TOTAL_FRAMES,
      pieceUrl: (part, index) => `/${part}/${index}`,
      decode: async () => new Int16Array(4),
      onPiece: (index, parts) => {
        held.set(index, parts.length);
        heldParts += parts.length;
        maxHeldParts = Math.max(maxHeldParts, heldParts);
      },
      onDrop: (index) => {
        const count = held.get(index) ?? 0;
        held.delete(index);
        heldParts -= count;
      },
      onError: (error) => errors.push(error),
      fetch: (_url, init) => {
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        return new Promise<Response>((resolve, reject) => {
          const timer = setTimeout(() => {
            inFlight--;
            resolve(new Response(new Uint8Array(4)));
          }, 50);
          init?.signal?.addEventListener(
            'abort',
            () => {
              clearTimeout(timer);
              inFlight--;
              reject(init.signal?.reason);
            },
            { once: true },
          );
        });
      },
    });

    const loop = { a: 2 * PIECE_FRAMES, b: 50 * PIECE_FRAMES };
    for (let piece = 2; piece < 50; piece++) {
      loader.update(piece * PIECE_FRAMES, loop);
      await vi.advanceTimersByTimeAsync(500);
    }

    expect(errors).toEqual([]);
    expect(maxInFlight).toBeLessThanOrEqual(12);
    expect(maxHeldParts).toBeLessThanOrEqual(8 * PARTS.length);
    expect(heldParts).toBeLessThanOrEqual(8 * PARTS.length);

    loader.dispose();
  });

  it('aborts every open request on dispose in the middle of loading and starts none after', async () => {
    vi.useFakeTimers();

    const signals: AbortSignal[] = [];
    let requests = 0;
    const piecesAfterDispose: number[] = [];
    const errors: Error[] = [];
    let disposed = false;

    const loader = new PieceLoader({
      totalFrames: TOTAL_FRAMES,
      pieceUrl: (part, index) => `/${part}/${index}`,
      decode: async () => new Int16Array(4),
      onPiece: (index) => {
        if (disposed) piecesAfterDispose.push(index);
      },
      onDrop: vi.fn(),
      onError: (error) => errors.push(error),
      fetch: (_url, init) => {
        requests++;
        const signal = init?.signal;
        if (signal) signals.push(signal);
        return new Promise<Response>((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
        });
      },
    });

    loader.update(0, null);
    expect(requests).toBe(12);
    expect(signals).toHaveLength(12);
    expect(signals.every((signal) => !signal.aborted)).toBe(true);

    disposed = true;
    loader.dispose();

    expect(signals.every((signal) => signal.aborted)).toBe(true);
    const countAtDispose = requests;

    await vi.advanceTimersByTimeAsync(60_000);
    expect(requests).toBe(countAtDispose);
    expect(piecesAfterDispose).toEqual([]);
    expect(errors).toEqual([]);
  });
});
