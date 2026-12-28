import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { videoTitle } from './video-title';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('videoTitle', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('requests YouTube oEmbed with encoded watch address and omit credentials', async () => {
    const ask = vi.fn<typeof fetch>(async () => jsonResponse({ title: 'Rosanna' }));
    const id = 'dQw4w9WgXcQ';

    const title = await videoTitle(id, ask);

    expect(title).toBe('Rosanna');
    expect(ask).toHaveBeenCalledTimes(1);
    const [url, init] = ask.mock.calls[0];
    expect(url).toBe(
      `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(
        `https://www.youtube.com/watch?v=${id}`,
      )}`,
    );
    expect(init?.credentials).toBe('omit');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(Object.keys(init ?? {}).sort()).toEqual(['credentials', 'signal']);
  });

  it('trims the title and cuts it to 200 characters', async () => {
    const long = `   ${'a'.repeat(250)}   `;
    const ask = vi.fn<typeof fetch>(async () => jsonResponse({ title: long }));

    const title = await videoTitle('dQw4w9WgXcQ', ask);

    expect(title).toBe('a'.repeat(200));
  });

  it('returns null for empty, whitespace-only, missing, or non-string titles', async () => {
    const cases: unknown[] = [
      { title: '' },
      { title: '   \t\n  ' },
      {},
      { title: 123 },
      null,
      [],
    ];

    for (const body of cases) {
      const ask = vi.fn<typeof fetch>(async () => jsonResponse(body));
      expect(await videoTitle('dQw4w9WgXcQ', ask)).toBeNull();
    }
  });

  it('returns null for invalid JSON', async () => {
    const ask = vi.fn<typeof fetch>(async () => new Response('not json', { status: 200 }));

    expect(await videoTitle('dQw4w9WgXcQ', ask)).toBeNull();
  });

  it('returns null for non-ok responses such as unknown or private videos', async () => {
    for (const status of [400, 401, 403, 404, 500]) {
      const ask = vi.fn<typeof fetch>(async () => jsonResponse({ error: 'nope' }, status));
      expect(await videoTitle('dQw4w9WgXcQ', ask)).toBeNull();
    }
  });

  it('returns null when fetch rejects or throws synchronously', async () => {
    const rejecting = vi.fn<typeof fetch>(async () => {
      throw new TypeError('Failed to fetch');
    });
    expect(await videoTitle('dQw4w9WgXcQ', rejecting)).toBeNull();

    const throwing = vi.fn<typeof fetch>(() => {
      throw new Error('offline');
    });
    expect(await videoTitle('dQw4w9WgXcQ', throwing)).toBeNull();
  });

  it('returns null and aborts the request after 6 seconds', async () => {
    let seenSignal: AbortSignal | null | undefined;
    const ask = vi.fn<typeof fetch>(async (_input, init) => {
      seenSignal = init?.signal;
      return await new Promise<Response>(() => undefined);
    });

    const pending = videoTitle('dQw4w9WgXcQ', ask);

    await vi.advanceTimersByTimeAsync(5_999);
    expect(seenSignal?.aborted).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toBeNull();
    expect(seenSignal?.aborted).toBe(true);
  });

  it('returns null without calling ask when caller signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const ask = vi.fn<typeof fetch>(async () => jsonResponse({ title: 'Should not load' }));

    expect(await videoTitle('dQw4w9WgXcQ', ask, controller.signal)).toBeNull();
    expect(ask).not.toHaveBeenCalled();
  });

  it('returns null and aborts the request when caller signal aborts mid-flight', async () => {
    let seenSignal: AbortSignal | null | undefined;
    const ask = vi.fn<typeof fetch>(async (_input, init) => {
      seenSignal = init?.signal;
      return await new Promise<Response>(() => undefined);
    });
    const controller = new AbortController();

    const pending = videoTitle('dQw4w9WgXcQ', ask, controller.signal);
    controller.abort();

    expect(await pending).toBeNull();
    expect(seenSignal?.aborted).toBe(true);
  });

  it('uses global fetch when ask is omitted', async () => {
    const globalFetch = vi.fn<typeof fetch>(async () => jsonResponse({ title: 'Snowman' }));
    vi.stubGlobal('fetch', globalFetch);

    const title = await videoTitle('gset79KMmt0');

    expect(title).toBe('Snowman');
    expect(globalFetch).toHaveBeenCalledTimes(1);
  });
});
