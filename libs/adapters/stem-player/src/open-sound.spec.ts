import { PlayerEngine, type AudioSetup } from './audio/engine';
import { CANNOT_PLAY, findUnpacker } from './audio/pieces';
import type { FromWorklet, ToWorklet } from './audio/core';
import type { StemApi, StemSong } from './contract';
import { findSmall, openSound } from './open-sound';
import { FakeEngine } from './test-fakes';
import { PIECE_FRAMES, SAMPLE_RATE } from './types';

const PAD = 4096;
const SMALL_DELAY = 512;

function makeSong(pieces = 4): StemSong {
  return {
    id: 'song-1',
    video: 'dQw4w9WgXcQ',
    title: 'Example Song',
    artist: 'Example Artist',
    status: 'ready',
    progress: 100,
    error: null,
    worker: 'ok',
    duration: (pieces * PIECE_FRAMES) / SAMPLE_RATE,
    frames: pieces * PIECE_FRAMES,
    pieces,
    shift: 0,
  };
}

const testApi: Pick<StemApi, 'pieceUrl'> = {
  pieceUrl: (id, part, index) => `/api/stem/songs/${id}/${part}/${String(index).padStart(4, '0')}.m4a`,
};

function makeAudioBuffer(left: Float32Array, right?: Float32Array): AudioBuffer {
  const channels = right ? [left, right] : [left];
  return {
    length: left.length,
    numberOfChannels: channels.length,
    getChannelData: (index: number) => channels[index],
  } as unknown as AudioBuffer;
}

function smallClickSamples(delay = SMALL_DELAY): Float32Array {
  const samples = new Float32Array(PAD + delay + 16);
  samples[PAD + delay] = 0.8;
  return samples;
}

function isFlac(file: ArrayBuffer): boolean {
  const bytes = new Uint8Array(file, 0, 4);
  return bytes[0] === 0x66 && bytes[1] === 0x4c && bytes[2] === 0x61 && bytes[3] === 0x43;
}

class FakeAudioContext extends EventTarget {
  state = 'suspended';
  currentTime = 0;
  outputLatency = 0;
  destination = {};

  constructor(private readonly decode: (file: ArrayBuffer) => Promise<AudioBuffer>) {
    super();
  }

  decodeAudioData(file: ArrayBuffer): Promise<AudioBuffer> {
    return this.decode(file);
  }

  async resume(): Promise<void> {
    this.setState('running');
  }

  async close(): Promise<void> {
    this.setState('closed');
  }

  setState(next: string): void {
    this.state = next;
    this.dispatchEvent(new Event('statechange'));
  }
}

function audioResponse(): Response {
  return new Response(new Uint8Array(16), {
    status: 200,
    headers: { 'Content-Type': 'audio/mp4' },
  });
}

function htmlResponse(status: number): Response {
  return new Response('<!doctype html><html><body>Gateway</body></html>', {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function createHarness(options?: { decode?: (file: ArrayBuffer) => Promise<AudioBuffer> }) {
  const sent: ToWorklet[] = [];
  const decode =
    options?.decode ??
    (async (file: ArrayBuffer) => {
      if (file.byteLength > 64) return makeAudioBuffer(smallClickSamples());
      const samples = new Float32Array(PAD + SMALL_DELAY + 16);
      return makeAudioBuffer(samples, samples);
    });
  const context = new FakeAudioContext(decode);
  const port = {
    onmessage: null as ((event: { data: FromWorklet }) => void) | null,
    postMessage(message: ToWorklet) {
      sent.push(message);
      if (message.type === 'init') queueMicrotask(() => reply({ type: 'ready' }));
    },
  };
  const reply = (data: FromWorklet): void => {
    port.onmessage?.({ data });
  };
  const node = { port, connect: vi.fn(), disconnect: vi.fn() };
  const open = async (): Promise<AudioSetup> => ({ context, node }) as unknown as AudioSetup;
  const create: typeof PlayerEngine.create = (engineOptions, _open, find) =>
    PlayerEngine.create(engineOptions, open, find);

  const deliveredPieces = (): number[] =>
    sent
      .filter((m): m is Extract<ToWorklet, { type: 'piece' }> => m.type === 'piece')
      .map((m) => m.index)
      .sort((a, b) => a - b);

  return { context, sent, reply, create, deliveredPieces };
}

async function catchError(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return error;
  }
}

describe('findSmall', () => {
  it('refuses a browser that can only unpack full quality', async () => {
    const context = new FakeAudioContext(async (file) => {
      if (isFlac(file)) return makeAudioBuffer(smallClickSamples(0));
      throw new Error('Cannot decode m4a');
    }) as unknown as BaseAudioContext;

    const fullOnly = await findUnpacker(context, false);
    expect(fullOnly.quality).toBe('full');

    await expect(findSmall(context)).rejects.toThrow(CANNOT_PLAY);
  });

  it('unpacks small files using the detected delay offset', async () => {
    let calls = 0;
    const pieceLeft = Float32Array.from({ length: PAD + SMALL_DELAY + 8 }, (_, i) => i / 32768);
    const pieceRight = pieceLeft.map((v) => -v);
    const context = new FakeAudioContext(async () => {
      calls++;
      if (calls === 1) return makeAudioBuffer(smallClickSamples(SMALL_DELAY));
      return makeAudioBuffer(pieceLeft, pieceRight);
    }) as unknown as BaseAudioContext;

    const unpacker = await findSmall(context);
    expect(unpacker.quality).toBe('small');

    const decoded = await unpacker.unpack(new ArrayBuffer(8), 3);
    const start = PAD + SMALL_DELAY;
    expect([...decoded]).toEqual([start, -start, start + 1, -(start + 1), start + 2, -(start + 2)]);
  });
});

describe('openSound', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('refuses a browser with only full quality and closes its audio context', async () => {
    const harness = createHarness({
      decode: async (file) => {
        if (isFlac(file)) return makeAudioBuffer(smallClickSamples(0));
        throw new Error('Cannot decode m4a');
      },
    });
    const onLost = vi.fn();

    const err = await catchError(
      openSound(testApi, makeSong(), onLost, {
        create: harness.create,
        ask: vi.fn<typeof fetch>(),
      }),
    );

    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe(CANNOT_PLAY);
    expect(harness.context.state).toBe('closed');
    expect(onLost).not.toHaveBeenCalled();
  });

  it('passes song frames, near: false, piece URLs and findSmall to create', async () => {
    const createSpy = vi.fn<typeof PlayerEngine.create>().mockResolvedValue(
      new FakeEngine(() => 0) as unknown as PlayerEngine,
    );
    const song = makeSong(3);

    const engine = await openSound(testApi, song, vi.fn(), {
      create: createSpy,
      ask: vi.fn<typeof fetch>(),
    });

    expect(createSpy).toHaveBeenCalledTimes(1);
    const [options, openArg, findArg] = createSpy.mock.calls[0];
    expect(options.frames).toBe(song.frames);
    expect(options.near).toBe(false);
    expect(options.pieceUrl('drums', 7, 'small')).toBe('/api/stem/songs/song-1/drums/0007.m4a');
    expect(openArg).toBeUndefined();
    expect(findArg).toBe(findSmall);
    engine.dispose();
  });

  it.each([200, 401, 404])(
    'retries HTML with status %i instead of calling onLost',
    async (status) => {
      vi.useFakeTimers();
      const harness = createHarness();
      const onLost = vi.fn();
      const attempts = new Map<string, number>();
      const ask = vi.fn<typeof fetch>().mockImplementation(async (input) => {
        const url = String(input);
        const count = (attempts.get(url) ?? 0) + 1;
        attempts.set(url, count);
        if (count === 1) return htmlResponse(status);
        return audioResponse();
      });

      const engine = await openSound(testApi, makeSong(2), onLost, {
        create: harness.create,
        ask,
      });

      await vi.advanceTimersByTimeAsync(10);
      expect(harness.deliveredPieces()).toEqual([]);
      expect(onLost).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(600);
      expect(harness.deliveredPieces()).toEqual([0, 1]);
      expect(attempts.get('/api/stem/songs/song-1/drums/0000.m4a')).toBe(2);
      expect(onLost).not.toHaveBeenCalled();

      engine.dispose();
    },
  );

  it('reports signed-out once on 401 JSON even across retries and repeated outages', async () => {
    vi.useFakeTimers();
    const harness = createHarness();
    const onLost = vi.fn();
    let signedOut = true;
    const ask = vi.fn<typeof fetch>().mockImplementation(async () =>
      signedOut ? jsonResponse({ detail: 'Not signed in.' }, 401) : audioResponse(),
    );

    const engine = await openSound(testApi, makeSong(3), onLost, {
      create: harness.create,
      ask,
    });

    await vi.advanceTimersByTimeAsync(5000);
    expect(onLost).toHaveBeenCalledTimes(1);
    expect(onLost).toHaveBeenCalledWith('signed-out');

    // Recover long enough for PieceLoader to reset its signedOut flag, then fail with 401 again.
    signedOut = false;
    await vi.advanceTimersByTimeAsync(5000);
    expect(harness.deliveredPieces()).toEqual([0, 1, 2]);

    signedOut = true;
    engine.seek((2 * PIECE_FRAMES) / SAMPLE_RATE);
    await vi.advanceTimersByTimeAsync(10);
    engine.seek(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(onLost).toHaveBeenCalledTimes(1);

    engine.dispose();
  });

  it('reports gone once on 404 JSON even when multiple pieces fail', async () => {
    vi.useFakeTimers();
    const harness = createHarness();
    const onLost = vi.fn();
    const ask = vi.fn<typeof fetch>().mockImplementation(async () =>
      jsonResponse({ detail: 'Part not found.' }, 404),
    );

    const engine = await openSound(testApi, makeSong(4), onLost, {
      create: harness.create,
      ask,
    });

    await vi.advanceTimersByTimeAsync(5000);
    expect(onLost).toHaveBeenCalledTimes(1);
    expect(onLost).toHaveBeenCalledWith('gone');

    engine.dispose();
  });

  it('reports signed-out and gone at most once each on the same engine', async () => {
    vi.useFakeTimers();
    const harness = createHarness();
    const onLost = vi.fn();
    let status: 401 | 404 = 401;
    const ask = vi.fn<typeof fetch>().mockImplementation(async () =>
      status === 401
        ? jsonResponse({ detail: 'Expired.' }, 401)
        : jsonResponse({ detail: 'This song was deleted.' }, 404),
    );

    const engine = await openSound(testApi, makeSong(2), onLost, {
      create: harness.create,
      ask,
    });

    await vi.advanceTimersByTimeAsync(10);
    expect(onLost).toHaveBeenCalledTimes(1);
    expect(onLost).toHaveBeenLastCalledWith('signed-out');

    status = 404;
    await vi.advanceTimersByTimeAsync(1000);
    expect(onLost).toHaveBeenCalledTimes(2);
    expect(onLost).toHaveBeenLastCalledWith('gone');

    engine.dispose();
  });

  it('asks again after 15 s when a piece body stops halfway and then plays', async () => {
    vi.useFakeTimers();
    const harness = createHarness();
    const onLost = vi.fn();
    const stalledUrl = '/api/stem/songs/song-1/drums/0000.m4a';
    let stalledAttempts = 0;

    const ask = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      if (String(input) === stalledUrl && ++stalledAttempts === 1) {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array([1, 2, 3, 4]));
            init?.signal?.addEventListener(
              'abort',
              () => controller.error(init.signal?.reason ?? new Error('aborted')),
              { once: true },
            );
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { 'Content-Type': 'audio/mp4' },
        });
      }
      return audioResponse();
    });

    const engine = await openSound(testApi, makeSong(1), onLost, {
      create: harness.create,
      ask,
    });

    await engine.play();
    harness.reply({ type: 'buffering', index: 0 });
    expect(engine.playing).toBe(true);
    expect(engine.buffering).toBe(true);

    await vi.advanceTimersByTimeAsync(14_999);
    expect(stalledAttempts).toBe(1);
    expect(harness.deliveredPieces()).toEqual([]);

    // At 15 s the stalled body times out, and after the 0.5 s retry wait it asks again.
    await vi.advanceTimersByTimeAsync(501);
    expect(stalledAttempts).toBe(2);
    expect(harness.deliveredPieces()).toEqual([0]);

    harness.reply({
      type: 'position',
      heard: 0,
      reading: 0,
      contextTime: 0,
      wraps: 0,
      seeks: 0,
      waiting: false,
    });
    expect(engine.playing).toBe(true);
    expect(engine.buffering).toBe(false);
    expect(onLost).not.toHaveBeenCalled();

    engine.dispose();
  });

  it('delivers all wanted pieces after 20 s of 502 without any error or lost event', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const harness = createHarness();
    const onLost = vi.fn();
    const errors: Event[] = [];

    const ask = vi.fn<typeof fetch>().mockImplementation(async () => {
      if (Date.now() < 20_000) return htmlResponse(502);
      return audioResponse();
    });

    const engine = await openSound(testApi, makeSong(6), onLost, {
      create: harness.create,
      ask,
    });
    engine.addEventListener('error', (event) => errors.push(event));

    await vi.advanceTimersByTimeAsync(19_999);
    expect(harness.deliveredPieces()).toEqual([]);
    expect(onLost).not.toHaveBeenCalled();
    expect(errors).toEqual([]);

    await vi.advanceTimersByTimeAsync(6_001);
    expect(harness.deliveredPieces()).toEqual([0, 1, 2, 3]);
    expect(onLost).not.toHaveBeenCalled();
    expect(errors).toEqual([]);

    engine.dispose();
  });

  it('rejects after limitMs (default 15 s) and disposes a late engine', async () => {
    vi.useFakeTimers();
    const onLost = vi.fn();
    let resolveCreate!: (engine: PlayerEngine) => void;
    let capturedOnSignedOut: (() => void) | undefined;

    const create: typeof PlayerEngine.create = (options) => {
      capturedOnSignedOut = options.onSignedOut;
      return new Promise<PlayerEngine>((resolve) => {
        resolveCreate = resolve;
      });
    };

    const opening = openSound(testApi, makeSong(), onLost, { create });
    const outcome = catchError(opening);

    await vi.advanceTimersByTimeAsync(14_999);
    let settled = false;
    void outcome.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    const err = await outcome;
    expect(err).toBeInstanceOf(Error);

    const lateEngine = new FakeEngine(() => 0);
    resolveCreate(lateEngine as unknown as PlayerEngine);
    await Promise.resolve();
    await Promise.resolve();

    expect(lateEngine.disposed).toBe(true);
    capturedOnSignedOut?.();
    expect(onLost).not.toHaveBeenCalled();
  });
});
