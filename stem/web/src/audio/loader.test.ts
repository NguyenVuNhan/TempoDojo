import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { PIECE_FRAMES } from '../types';
import { PieceLoader, wantedPieces } from './loader';

const P = PIECE_FRAMES;

describe('wantedPieces', () => {
  test('mid-song: this piece, the next three, then the one behind', () => {
    expect(wantedPieces(10 * P + 5, null, 60 * P)).toEqual([10, 11, 12, 13, 9]);
  });

  test('stops at the end of the song', () => {
    expect(wantedPieces(58 * P, null, 59.5 * P)).toEqual([58, 59, 57]);
  });

  test('a loop inside one piece needs only that piece and its neighbour behind', () => {
    expect(wantedPieces(5 * P + 100, { a: 5 * P + 50, b: 5 * P + 9000 }, 60 * P)).toEqual([5, 4]);
  });

  test('follows a loop back to its start', () => {
    expect(wantedPieces(9 * P, { a: 2 * P, b: 9 * P + 50 }, 60 * P).slice(0, 4)).toEqual([9, 2, 3, 4]);
  });

  test('keeps the start of a long loop ready', () => {
    const wanted = wantedPieces(20 * P, { a: 2 * P, b: 40 * P }, 60 * P);
    expect(wanted).toEqual([20, 21, 22, 23, 2, 3, 19]);
  });

  test('never wants more than 8', () => {
    for (let at = 0; at < 60; at++) expect(wantedPieces(at * P, { a: 2 * P, b: 50 * P }, 60 * P).length).toBeLessThanOrEqual(8);
  });
});

describe('PieceLoader', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  function setup(respond: (url: string, attempt: number) => Response | Error) {
    const attempts = new Map<string, number>();
    const events: string[] = [];
    const onSignedOut = vi.fn();
    const loader = new PieceLoader({
      totalFrames: 3 * P,
      pieceUrl: (part, index) => `/${part}/${index}`,
      decode: async () => new Int16Array(4),
      onPiece: (index, parts) => events.push(`piece ${index} x${parts.length}`),
      onDrop: (index) => events.push(`drop ${index}`),
      onError: (error) => events.push(`error ${error.message}`),
      onSignedOut,
      fetch: async (url) => {
        const n = (attempts.get(url) ?? 0) + 1;
        attempts.set(url, n);
        const result = respond(url, n);
        if (result instanceof Error) throw result;
        return result;
      },
    });
    return { loader, events, attempts, onSignedOut };
  }

  test('delivers all six parts of a piece together', async () => {
    const { loader, events } = setup(() => new Response('x'));
    loader.update(0, null);
    await vi.advanceTimersByTimeAsync(10);
    expect(events.sort()).toEqual(['piece 0 x6', 'piece 1 x6', 'piece 2 x6']);
  });

  test('keeps retrying after 0.5, 1, 2 and then every 4 seconds until it works', async () => {
    const { loader, events, attempts } = setup((url, n) => (url === '/drums/0' && n < 6 ? new TypeError('offline') : new Response('x')));
    loader.update(0, null);
    const tries = async (ms: number) => {
      await vi.advanceTimersByTimeAsync(ms);
      return attempts.get('/drums/0');
    };
    expect(await tries(499)).toBe(1);
    expect(await tries(2)).toBe(2);
    expect(await tries(1000)).toBe(3);
    expect(await tries(2000)).toBe(4);
    expect(await tries(4000)).toBe(5);
    expect(events).not.toContain('piece 0 x6');
    expect(await tries(4000)).toBe(6);
    expect(events).toContain('piece 0 x6');
    expect(events.some((e) => e.startsWith('error'))).toBe(false);
  });

  test('gives up on a request that hangs for 15 seconds and asks again', async () => {
    let calls = 0;
    const loaded: number[] = [];
    const loader = new PieceLoader({
      totalFrames: P,
      pieceUrl: (part) => part,
      decode: async () => new Int16Array(4),
      onPiece: (index) => loaded.push(index),
      onDrop() {},
      onError() {},
      fetch: (url, init) => {
        if (url !== 'piano' || ++calls > 1) return Promise.resolve(new Response('x'));
        return new Promise((_, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason)));
      },
    });
    loader.update(0, null);
    await vi.advanceTimersByTimeAsync(14_900);
    expect(loaded).toEqual([]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls).toBe(2);
    expect(loaded).toEqual([0]);
  });

  test('a missing file is an error and is not retried', async () => {
    const { loader, events, attempts } = setup((url) => (url === '/piano/1' ? new Response('', { status: 404 }) : new Response('x')));
    loader.update(0, null);
    await vi.advanceTimersByTimeAsync(20000);
    expect(events.filter((e) => e.startsWith('error'))).toEqual(['error Part of this song is missing from the library.']);
    expect(attempts.get('/piano/1')).toBe(1);
  });

  test('a 404 with "Part not found." keeps the missing-part message and is not retried', async () => {
    const { loader, events, attempts } = setup((url) =>
      url === '/piano/1' ? Response.json({ detail: 'Part not found.' }, { status: 404 }) : new Response('x'),
    );
    loader.update(0, null);
    await vi.advanceTimersByTimeAsync(20000);
    expect(events.filter((e) => e.startsWith('error'))).toEqual(['error Part of this song is missing from the library.']);
    expect(attempts.get('/piano/1')).toBe(1);
  });

  test('a 404 with "This song was deleted." reports that exact text and is not retried', async () => {
    const { loader, events, attempts } = setup((url) =>
      url === '/piano/1' ? Response.json({ detail: 'This song was deleted.' }, { status: 404 }) : new Response('x'),
    );
    loader.update(0, null);
    await vi.advanceTimersByTimeAsync(20000);
    expect(events.filter((e) => e.startsWith('error'))).toEqual(['error This song was deleted.']);
    expect(attempts.get('/piano/1')).toBe(1);
  });

  test('a 401 calls onSignedOut once per outage, keeps retrying without onError, and resumes after sign-in', async () => {
    let signedOut = true;
    const { loader, events, attempts, onSignedOut } = setup(() =>
      signedOut ? Response.json({ detail: 'Not signed in.' }, { status: 401 }) : new Response('x'),
    );
    loader.update(0, null);
    await vi.advanceTimersByTimeAsync(10);
    expect(onSignedOut).toHaveBeenCalledTimes(1);
    expect(events.some((e) => e.startsWith('error'))).toBe(false);
    expect(attempts.get('/drums/0')).toBe(1);

    await vi.advanceTimersByTimeAsync(489);
    expect(attempts.get('/drums/0')).toBe(1);
    await vi.advanceTimersByTimeAsync(2);
    expect(attempts.get('/drums/0')).toBe(2);
    await vi.advanceTimersByTimeAsync(1000);
    expect(attempts.get('/drums/0')).toBe(3);
    await vi.advanceTimersByTimeAsync(2000);
    expect(attempts.get('/drums/0')).toBe(4);
    await vi.advanceTimersByTimeAsync(4000);
    expect(attempts.get('/drums/0')).toBe(5);
    expect(onSignedOut).toHaveBeenCalledTimes(1);
    expect(events.some((e) => e.startsWith('error'))).toBe(false);

    signedOut = false;
    await vi.advanceTimersByTimeAsync(4000);
    expect(events.filter((e) => e.startsWith('piece ')).sort()).toEqual(['piece 0 x6', 'piece 1 x6', 'piece 2 x6']);
    expect(events.some((e) => e.startsWith('error'))).toBe(false);

    // Drop piece 0, trigger a new outage, and confirm onSignedOut fires once more.
    loader.update(2 * P, null);
    await vi.advanceTimersByTimeAsync(10);
    signedOut = true;
    loader.update(0, null);
    await vi.advanceTimersByTimeAsync(10);
    expect(onSignedOut).toHaveBeenCalledTimes(2);
    expect(events.some((e) => e.startsWith('error'))).toBe(false);
    loader.dispose();
  });

  test('drops pieces that are no longer wanted and does not fetch held ones again', async () => {
    const { loader, events, attempts } = setup(() => new Response('x'));
    loader.update(0, null);
    await vi.advanceTimersByTimeAsync(10);
    loader.update(2 * P, null);
    await vi.advanceTimersByTimeAsync(10);
    expect(events).toContain('drop 0');
    expect(attempts.get('/vocals/1')).toBe(1);
  });

  test('stops everything when disposed', async () => {
    const { loader, attempts } = setup(() => new TypeError('offline'));
    loader.update(0, null);
    await vi.advanceTimersByTimeAsync(10);
    loader.dispose();
    const before = attempts.get('/vocals/0');
    await vi.advanceTimersByTimeAsync(10000);
    expect(attempts.get('/vocals/0')).toBe(before);
  });
});
