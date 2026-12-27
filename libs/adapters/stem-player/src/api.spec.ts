import { AWAY, createStemApi, patiently } from './api';
import type { StemSong } from './contract';
import { StemError } from './contract';

const SAMPLE_SONG: StemSong = {
  id: 'song-1',
  video: 'dQw4w9WgXcQ',
  title: 'Example Song',
  artist: 'Example Artist',
  status: 'ready',
  progress: 100,
  error: null,
  worker: 'ok',
  duration: 180,
  frames: 7_938_000,
  pieces: 30,
  shift: 0,
};

function jsonResponse(body: unknown, status = 200, contentType = 'application/json; charset=utf-8'): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': contentType },
  });
}

function htmlResponse(status: number): Response {
  return new Response('<!doctype html><html><body>TempoDojo</body></html>', {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

function expectStemError(err: unknown, kind: StemError['kind'], message: string): void {
  expect(err).toBeInstanceOf(StemError);
  expect((err as StemError).kind).toBe(kind);
  expect((err as StemError).message).toBe(message);
}

async function catchError(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
    return undefined;
  } catch (err) {
    return err;
  }
}

describe('createStemApi', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('activate posts code and label as JSON to /api/stem/activate', async () => {
    const ask = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ name: 'Sam' }));
    const api = createStemApi(ask);

    const result = await api.activate('ABCD-1234', 'Kitchen iPad');

    expect(result).toEqual({ name: 'Sam' });
    expect(ask).toHaveBeenCalledTimes(1);
    const [url, init] = ask.mock.calls[0];
    expect(url).toBe('/api/stem/activate');
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(String(init?.body))).toEqual({ code: 'ABCD-1234', label: 'Kitchen iPad' });
  });

  it('me gets /api/stem/me', async () => {
    const ask = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ name: 'Sam' }));
    const api = createStemApi(ask);

    const result = await api.me();

    expect(result).toEqual({ name: 'Sam' });
    const [url, init] = ask.mock.calls[0];
    expect(url).toBe('/api/stem/me');
    expect(init?.method).toBe('GET');
  });

  it('deactivate posts to /api/stem/deactivate and accepts 204', async () => {
    const ask = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));
    const api = createStemApi(ask);

    await expect(api.deactivate()).resolves.toBeUndefined();
    const [url, init] = ask.mock.calls[0];
    expect(url).toBe('/api/stem/deactivate');
    expect(init?.method).toBe('POST');
    expect(init?.body).toBeUndefined();
  });

  it('add posts the YouTube link as JSON to /api/stem/songs', async () => {
    const ask = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(SAMPLE_SONG));
    const api = createStemApi(ask);

    const result = await api.add('dQw4w9WgXcQ');

    expect(result).toEqual(SAMPLE_SONG);
    const [url, init] = ask.mock.calls[0];
    expect(url).toBe('/api/stem/songs');
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(String(init?.body))).toEqual({
      link: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    });
  });

  it('song gets /api/stem/songs/<id> with encodeURIComponent', async () => {
    const ask = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(SAMPLE_SONG));
    const api = createStemApi(ask);

    const result = await api.song('a/b c?d');

    expect(result).toEqual(SAMPLE_SONG);
    const [url, init] = ask.mock.calls[0];
    expect(url).toBe('/api/stem/songs/a%2Fb%20c%3Fd');
    expect(init?.method).toBe('GET');
  });

  it('remove deletes /api/stem/songs/<id> with encodeURIComponent and accepts 204', async () => {
    const ask = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));
    const api = createStemApi(ask);

    await expect(api.remove('a/b c')).resolves.toBeUndefined();
    const [url, init] = ask.mock.calls[0];
    expect(url).toBe('/api/stem/songs/a%2Fb%20c');
    expect(init?.method).toBe('DELETE');
  });

  it('remove treats 404 JSON (gone) as done', async () => {
    const ask = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ detail: 'Not found.' }, 404));
    const api = createStemApi(ask);

    await expect(api.remove('missing-id')).resolves.toBeUndefined();
  });

  it('used posts to /api/stem/songs/<id>/used with encodeURIComponent and accepts 204', async () => {
    const ask = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));
    const api = createStemApi(ask);

    await expect(api.used('a/b c')).resolves.toBeUndefined();
    const [url, init] = ask.mock.calls[0];
    expect(url).toBe('/api/stem/songs/a%2Fb%20c/used');
    expect(init?.method).toBe('POST');
    expect(init?.body).toBeUndefined();
  });

  it('pieceUrl formats zero-padded piece URL with encoded segments', () => {
    const api = createStemApi(vi.fn<typeof fetch>());

    expect(api.pieceUrl('a/b c', 'drums', 7)).toBe('/api/stem/songs/a%2Fb%20c/drums/0007.m4a');
    expect(api.pieceUrl('song-1', 'no_drums', 123)).toBe('/api/stem/songs/song-1/no_drums/0123.m4a');
  });

  it('treats 401 as JSON as signed-out with detail', async () => {
    const ask = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ detail: 'Device pass expired.' }, 401));
    const api = createStemApi(ask);

    expectStemError(await catchError(api.me()), 'signed-out', 'Device pass expired.');
  });

  it('treats 401 as HTML as away', async () => {
    const ask = vi.fn<typeof fetch>().mockResolvedValue(htmlResponse(401));
    const api = createStemApi(ask);

    expectStemError(await catchError(api.me()), 'away', AWAY);
  });

  it('treats 200 as HTML as away', async () => {
    const ask = vi.fn<typeof fetch>().mockResolvedValue(htmlResponse(200));
    const api = createStemApi(ask);

    expectStemError(await catchError(api.me()), 'away', AWAY);
  });

  it('treats 404 as JSON as gone with detail for song', async () => {
    const ask = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ detail: 'Song not on list.' }, 404));
    const api = createStemApi(ask);

    expectStemError(await catchError(api.song('missing')), 'gone', 'Song not on list.');
  });

  it('treats 502 as away without retrying', async () => {
    const ask = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ detail: 'Bad gateway' }, 502));
    const api = createStemApi(ask);

    expectStemError(await catchError(api.me()), 'away', AWAY);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it.each([
    [403, 'Not allowed.'],
    [409, 'Already exists.'],
    [422, 'Bad link.'],
    [429, 'Too many tries.'],
    [507, 'List is full.'],
  ])('treats %i JSON as refused with its detail', async (status, detail) => {
    const ask = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ detail }, status));
    const api = createStemApi(ask);

    expectStemError(await catchError(api.add('dQw4w9WgXcQ')), 'refused', detail);
  });

  it('treats 200 on deactivate, remove and used as away', async () => {
    const ask = vi.fn<typeof fetch>().mockImplementation(async () => jsonResponse({ ok: true }, 200));
    const api = createStemApi(ask);

    expectStemError(await catchError(api.deactivate()), 'away', AWAY);
    expectStemError(await catchError(api.remove('song-1')), 'away', AWAY);
    expectStemError(await catchError(api.used('song-1')), 'away', AWAY);
  });

  it('treats success missing expected fields or non-object JSON as away', async () => {
    const ask = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({}))
      .mockResolvedValueOnce(jsonResponse({ id: 'song-1' }))
      .mockResolvedValueOnce(jsonResponse(['not', 'object']));
    const api = createStemApi(ask);

    expectStemError(await catchError(api.me()), 'away', AWAY);
    expectStemError(await catchError(api.song('song-1')), 'away', AWAY);
    expectStemError(await catchError(api.me()), 'away', AWAY);
  });

  it('treats a network error as away', async () => {
    const ask = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch'));
    const api = createStemApi(ask);

    expectStemError(await catchError(api.me()), 'away', AWAY);
  });

  it('treats a body that never ends as away after limitMs', async () => {
    vi.useFakeTimers();
    let aborted = false;
    const ask = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
      init?.signal?.addEventListener('abort', () => {
        aborted = true;
      });
      const stream = new ReadableStream<Uint8Array>();
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    const api = createStemApi(ask, 5000);

    const pending = catchError(api.me());
    await vi.advanceTimersByTimeAsync(4999);
    expect(aborted).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    expectStemError(await pending, 'away', AWAY);
    expect(aborted).toBe(true);
  });
});

describe('patiently', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('gets through 20 s of 502 with 1, 2, 4, then 5 s waits and then succeeds', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const ask = vi.fn<typeof fetch>().mockImplementation(async () => {
      if (Date.now() < 20_000) return htmlResponse(502);
      return jsonResponse({ name: 'Sam' });
    });
    const api = createStemApi(ask);
    const times: number[] = [];

    const promise = patiently(
      () => {
        times.push(Date.now());
        return api.me();
      },
      { forMs: 30_000 },
    );

    await vi.runAllTimersAsync();
    await expect(promise).resolves.toEqual({ name: 'Sam' });
    expect(times).toEqual([0, 1_000, 3_000, 7_000, 12_000, 17_000, 22_000]);
  });

  it('stops on 401 at once without retrying', async () => {
    vi.useFakeTimers();
    const call = vi.fn<() => Promise<void>>().mockRejectedValue(new StemError('signed-out', 'Expired.'));

    const err = await catchError(patiently(call, { forMs: 30_000 }));

    expectStemError(err, 'signed-out', 'Expired.');
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('gives up after forMs and rejects with the last error', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    let count = 0;
    const call = vi.fn<() => Promise<void>>().mockImplementation(async () => {
      count += 1;
      throw new StemError('away', `fail ${count}`);
    });

    const pending = catchError(patiently(call, { forMs: 10_000 }));
    await vi.advanceTimersByTimeAsync(10_000);
    const err = await pending;

    expectStemError(err, 'away', `fail ${count}`);
    expect(count).toBeGreaterThan(1);
    expect(Date.now()).toBe(10_000);
  });

  it('stops at once with signal.reason when aborted during wait', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const reason = new Error('cancelled');
    const call = vi.fn<() => Promise<void>>().mockRejectedValue(new StemError('away', AWAY));

    const pending = catchError(patiently(call, { forMs: 30_000, signal: controller.signal }));
    await vi.advanceTimersByTimeAsync(500);
    controller.abort(reason);

    expect(await pending).toBe(reason);
    expect(call).toHaveBeenCalledTimes(1);
  });
});
