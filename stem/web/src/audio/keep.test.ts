import { describe, expect, test, vi } from 'vitest';
import { KEEP_BYTES, KeptAudio } from './keep';

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flush(turns = 12): Promise<void> {
  for (let i = 0; i < turns; i += 1) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}

function bytes(size: number, fill = 7): Uint8Array<ArrayBuffer> {
  return new Uint8Array(new ArrayBuffer(size)).fill(fill);
}

function responseOf(size: number, fill = 7, status = 200): Response {
  return new Response(bytes(size, fill), { status });
}

class FakeCache {
  readonly entries = new Map<string, { status: number; statusText: string; headers: Headers; body: Uint8Array<ArrayBuffer> }>();
  onPut: ((url: string, response: Response) => Promise<void> | void) | null = null;
  onMatch: ((url: string) => Promise<void> | void) | null = null;
  onKeys: (() => Promise<void> | void) | null = null;
  onDelete: ((url: string) => Promise<void> | void) | null = null;

  private keyOf(request: RequestInfo | URL): string {
    // Like a browser, treats a short address and its full form as the same.
    const url = typeof request === 'string' || request instanceof URL ? String(request) : request.url;
    return url.replace('https://app.test', '');
  }

  async match(request: RequestInfo | URL): Promise<Response | undefined> {
    const key = this.keyOf(request);
    if (this.onMatch) await this.onMatch(key);
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    return new Response(entry.body.slice(), {
      status: entry.status,
      statusText: entry.statusText,
      headers: new Headers(entry.headers),
    });
  }

  async put(request: RequestInfo | URL, response: Response): Promise<void> {
    const key = this.keyOf(request);
    if (this.onPut) await this.onPut(key, response);
    const buf = new Uint8Array(await response.arrayBuffer());
    this.entries.set(key, {
      status: response.status,
      statusText: response.statusText,
      headers: new Headers(response.headers),
      body: buf,
    });
  }

  async delete(request: RequestInfo | URL): Promise<boolean> {
    const key = this.keyOf(request);
    if (this.onDelete) await this.onDelete(key);
    return this.entries.delete(key);
  }

  async keys(): Promise<readonly Request[]> {
    if (this.onKeys) await this.onKeys();
    return [...this.entries.keys()].map((key) => {
      const absolute = key.startsWith('http') ? key : `https://app.test${key}`;
      return new Request(absolute);
    });
  }

  async matchAll(): Promise<readonly Response[]> {
    return [];
  }

  async add(): Promise<void> {}
  async addAll(): Promise<void> {}
}

class FakeCacheStorage {
  readonly stores = new Map<string, FakeCache>();
  openedNames: string[] = [];
  onOpen: ((name: string) => Promise<void> | void) | null = null;
  onDelete: ((name: string) => Promise<void> | void) | null = null;

  async open(name: string): Promise<Cache> {
    this.openedNames.push(name);
    if (this.onOpen) await this.onOpen(name);
    let cache = this.stores.get(name);
    if (!cache) {
      cache = new FakeCache();
      this.stores.set(name, cache);
    }
    return cache as unknown as Cache;
  }

  async delete(name: string): Promise<boolean> {
    if (this.onDelete) await this.onDelete(name);
    return this.stores.delete(name);
  }

  async has(name: string): Promise<boolean> {
    return this.stores.has(name);
  }

  async keys(): Promise<string[]> {
    return [...this.stores.keys()];
  }

  async match(): Promise<Response | undefined> {
    return undefined;
  }
}

class FakeStorage implements Storage {
  readonly data = new Map<string, string>();
  onGet: ((key: string) => void) | null = null;
  onSet: ((key: string, value: string) => void) | null = null;
  onRemove: ((key: string) => void) | null = null;

  get length(): number {
    return this.data.size;
  }

  clear(): void {
    this.data.clear();
  }

  getItem(key: string): string | null {
    if (this.onGet) this.onGet(key);
    return this.data.get(key) ?? null;
  }

  key(index: number): string | null {
    return [...this.data.keys()][index] ?? null;
  }

  removeItem(key: string): void {
    if (this.onRemove) this.onRemove(key);
    this.data.delete(key);
  }

  setItem(key: string, value: string): void {
    if (this.onSet) this.onSet(key, value);
    this.data.set(key, value);
  }
}

function makeEnv(options: { limit?: number; clock?: () => number } = {}) {
  const caches = new FakeCacheStorage();
  const storage = new FakeStorage();
  const kept = new KeptAudio({
    caches: caches as unknown as CacheStorage,
    storage,
    limit: options.limit,
    now: options.clock,
  });
  return { caches, storage, kept };
}

function readJson(storage: FakeStorage): Record<string, { playedAt: number; pieces: Record<string, number> }> {
  const raw = storage.data.get('audio-1');
  return raw ? JSON.parse(raw) : {};
}

describe('KeptAudio', () => {
  test('exports KEEP_BYTES as 1_000_000_000', () => {
    expect(KEEP_BYTES).toBe(1_000_000_000);
  });

  test('uses cache and storage key audio-1, returns unread response on miss, and serves hit without loading', async () => {
    let time = 1234;
    const { caches, storage, kept } = makeEnv({ clock: () => time });
    const flacUrl = '/api/songs/song-1/parts/vocals/0.flac';
    const m4aUrl = '/api/songs/song-1/small/drums/1.m4a';
    const loadFlac = vi.fn(async () => responseOf(120, 42));
    const loadM4a = vi.fn(async () => responseOf(80, 99));

    kept.played('song-1');
    const first = await kept.get(flacUrl, loadFlac);
    expect(loadFlac).toHaveBeenCalledTimes(1);
    expect(first.bodyUsed).toBe(false);
    expect(new Uint8Array(await first.arrayBuffer())).toEqual(bytes(120, 42));

    time = 2000;
    const small = await kept.get(m4aUrl, loadM4a);
    expect(loadM4a).toHaveBeenCalledTimes(1);
    expect(small.bodyUsed).toBe(false);
    expect(new Uint8Array(await small.arrayBuffer())).toEqual(bytes(80, 99));

    await flush();

    expect(new Set(caches.openedNames)).toEqual(new Set(['audio-1']));
    const record = readJson(storage);
    expect(record['song-1']).toEqual({
      playedAt: 1234,
      pieces: {
        [flacUrl]: 120,
        [m4aUrl]: 80,
      },
    });

    const hitLoad = vi.fn(async () => responseOf(1, 0));
    const cached = await kept.get(flacUrl, hitLoad);
    expect(hitLoad).not.toHaveBeenCalled();
    expect(new Uint8Array(await cached.arrayBuffer())).toEqual(bytes(120, 42));
  });

  test('keeps only status 200 responses', async () => {
    const { caches, storage, kept } = makeEnv();
    for (const status of [206, 404, 500]) {
      const url = `/api/songs/s-${status}/parts/vocals/0.flac`;
      const res = await kept.get(url, async () => responseOf(50, 3, status));
      expect(res.status).toBe(status);
      expect(res.bodyUsed).toBe(false);
      expect((await res.arrayBuffer()).byteLength).toBe(50);
    }
    await flush();
    const cache = caches.stores.get('audio-1');
    expect(cache?.entries.size ?? 0).toBe(0);
    expect(storage.data.has('audio-1')).toBe(false);
  });

  test('does not wait for saving to finish before resolving get', async () => {
    const { caches, kept } = makeEnv();
    const gate = deferred<void>();
    const cache = (await caches.open('audio-1')) as unknown as FakeCache;
    cache.onPut = async () => {
      await gate.promise;
    };

    const url = '/api/songs/s1/parts/bass/0.flac';
    const response = await kept.get(url, async () => responseOf(64, 5));
    expect(response.bodyUsed).toBe(false);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes(64, 5));

    gate.resolve();
    await flush();
    expect(cache.entries.has(url)).toBe(true);
  });

  test('swallows save failures in cache or storage with no unhandled rejections', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const { caches, storage, kept } = makeEnv();
      const cache = (await caches.open('audio-1')) as unknown as FakeCache;
      cache.onPut = () => {
        throw new Error('QuotaExceededError');
      };

      const url1 = '/api/songs/s1/parts/vocals/0.flac';
      const r1 = await kept.get(url1, async () => responseOf(40, 1));
      expect(new Uint8Array(await r1.arrayBuffer())).toEqual(bytes(40, 1));
      await flush();
      expect(cache.entries.has(url1)).toBe(false);
      expect(storage.data.has('audio-1')).toBe(false);

      cache.onPut = null;
      storage.onSet = () => {
        throw new Error('QuotaExceededError');
      };
      const url2 = '/api/songs/s1/parts/vocals/1.flac';
      const r2 = await kept.get(url2, async () => responseOf(40, 2));
      expect(new Uint8Array(await r2.arrayBuffer())).toEqual(bytes(40, 2));
      await flush();
      expect(cache.entries.has(url2)).toBe(false);
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  test('rejects get with the exact same error when load rejects', async () => {
    const { kept } = makeEnv();
    const boom = new Error('network down');
    await expect(
      kept.get('/api/songs/s1/parts/vocals/0.flac', async () => {
        throw boom;
      }),
    ).rejects.toBe(boom);
  });

  test('evicts whole least recently played songs over the limit and never evicts the current song', async () => {
    let time = 10;
    const { caches, storage, kept } = makeEnv({ limit: 150, clock: () => time });

    kept.played('song-a');
    await kept.get('/api/songs/song-a/parts/vocals/0.flac', async () => responseOf(40, 1));
    await kept.get('/api/songs/song-a/parts/drums/0.flac', async () => responseOf(40, 2));
    await flush();

    time = 20;
    kept.played('song-b');
    await kept.get('/api/songs/song-b/parts/vocals/0.flac', async () => responseOf(50, 3));
    await flush();

    // Total is 130 (<= 150). Touch song-a so song-b becomes the oldest.
    time = 30;
    kept.played('song-a');
    // Save song-c as current; total becomes 130 + 60 = 190 -> evicts song-b (50) leaving 140.
    time = 40;
    kept.played('song-c');
    await kept.get('/api/songs/song-c/parts/vocals/0.flac', async () => responseOf(60, 4));
    await flush();

    const cache = caches.stores.get('audio-1')!;
    expect(cache.entries.has('/api/songs/song-b/parts/vocals/0.flac')).toBe(false);
    expect(cache.entries.has('/api/songs/song-a/parts/vocals/0.flac')).toBe(true);
    expect(cache.entries.has('/api/songs/song-a/parts/drums/0.flac')).toBe(true);
    expect(cache.entries.has('/api/songs/song-c/parts/vocals/0.flac')).toBe(true);
    expect(Object.keys(readJson(storage)).sort()).toEqual(['song-a', 'song-c']);

    // Even if current song has an older timestamp, another song is evicted instead.
    time = 5;
    kept.played('song-c');
    await kept.get('/api/songs/song-c/parts/drums/0.flac', async () => responseOf(40, 5));
    await flush();

    expect(cache.entries.has('/api/songs/song-a/parts/vocals/0.flac')).toBe(false);
    expect(cache.entries.has('/api/songs/song-a/parts/drums/0.flac')).toBe(false);
    expect(cache.entries.has('/api/songs/song-c/parts/vocals/0.flac')).toBe(true);
    expect(cache.entries.has('/api/songs/song-c/parts/drums/0.flac')).toBe(true);
    expect(Object.keys(readJson(storage))).toEqual(['song-c']);
  });

  test('does not keep new pieces when only the current song would remain over the limit', async () => {
    const { caches, storage, kept } = makeEnv({ limit: 100 });
    kept.played('only-song');

    const p0 = '/api/songs/only-song/parts/vocals/0.flac';
    const p1 = '/api/songs/only-song/parts/vocals/1.flac';
    await kept.get(p0, async () => responseOf(80, 1));
    await flush();

    const r1 = await kept.get(p1, async () => responseOf(40, 2));
    expect(new Uint8Array(await r1.arrayBuffer())).toEqual(bytes(40, 2));
    await flush();

    const cache = caches.stores.get('audio-1')!;
    expect(cache.entries.has(p0)).toBe(true);
    expect(cache.entries.has(p1)).toBe(false);
    expect(readJson(storage)['only-song'].pieces).toEqual({ [p0]: 80 });
  });

  test('serializes concurrent saves so parallel pieces do not overwrite each other in storage', async () => {
    const { storage, kept } = makeEnv({ limit: 1000 });
    kept.played('song-1');

    const urls = [
      '/api/songs/song-1/parts/vocals/0.flac',
      '/api/songs/song-1/parts/drums/0.flac',
      '/api/songs/song-1/parts/bass/0.flac',
      '/api/songs/song-1/parts/guitar/0.flac',
      '/api/songs/song-1/parts/piano/0.flac',
      '/api/songs/song-1/parts/other/0.flac',
    ];
    await Promise.all(urls.map((url, i) => kept.get(url, async () => responseOf(20 + i, i))));
    await flush();

    const pieces = readJson(storage)['song-1'].pieces;
    expect(Object.keys(pieces).sort()).toEqual([...urls].sort());
    urls.forEach((url, i) => {
      expect(pieces[url]).toBe(20 + i);
    });
  });

  test('onlyThese removes audio of any other song from cache and storage', async () => {
    const { caches, storage, kept } = makeEnv();
    kept.played('keep me');
    await kept.get('/api/songs/keep%20me/parts/vocals/0.flac', async () => responseOf(30, 1));
    kept.played('drop-1');
    await kept.get('/api/songs/drop-1/small/drums/0.m4a', async () => responseOf(30, 2));
    kept.played('drop-2');
    await kept.get('/api/songs/drop-2/parts/bass/0.flac', async () => responseOf(30, 3));
    await flush();

    await kept.onlyThese(['keep me']);
    const cache = caches.stores.get('audio-1')!;
    expect([...cache.entries.keys()]).toEqual(['/api/songs/keep%20me/parts/vocals/0.flac']);
    expect(Object.keys(readJson(storage))).toEqual(['keep me']);
  });

  test('clear removes everything from cache and storage', async () => {
    const { caches, storage, kept } = makeEnv();
    kept.played('song-1');
    await kept.get('/api/songs/song-1/parts/vocals/0.flac', async () => responseOf(50, 1));
    await flush();

    await kept.clear();
    expect(caches.stores.has('audio-1')).toBe(false);
    expect(storage.data.has('audio-1')).toBe(false);
  });

  test('clear during a running save does not leave that piece behind', async () => {
    const { caches, storage, kept } = makeEnv();
    const putGate = deferred<void>();
    const cache = (await caches.open('audio-1')) as unknown as FakeCache;
    cache.onPut = async () => {
      await putGate.promise;
    };

    const url = '/api/songs/song-1/parts/vocals/0.flac';
    await kept.get(url, async () => responseOf(50, 9));
    await flush(3);

    const clearing = kept.clear();
    putGate.resolve();
    await clearing;
    await flush();

    expect(caches.stores.has('audio-1')).toBe(false);
    expect(storage.data.has('audio-1')).toBe(false);
  });

  test('clear before a running save reaches cache.put prevents it from being written', async () => {
    const { caches, storage, kept } = makeEnv();
    const bodyGate = deferred<ArrayBuffer>();
    const url = '/api/songs/song-1/parts/vocals/0.flac';
    const response = responseOf(50, 9);
    const originalClone = response.clone.bind(response);
    response.clone = () => {
      const cloned = originalClone();
      cloned.arrayBuffer = () => bodyGate.promise;
      return cloned;
    };

    await kept.get(url, async () => response);
    await kept.clear();

    bodyGate.resolve(bytes(50, 9).buffer);
    await flush();

    expect(caches.stores.has('audio-1')).toBe(false);
    expect(storage.data.has('audio-1')).toBe(false);
  });

  test('onlyThese during a running save for an excluded song does not leave that piece behind', async () => {
    const { caches, storage, kept } = makeEnv();
    const bodyGate = deferred<ArrayBuffer>();
    const url = '/api/songs/drop-me/parts/vocals/0.flac';
    const response = responseOf(50, 9);
    const originalClone = response.clone.bind(response);
    response.clone = () => {
      const cloned = originalClone();
      cloned.arrayBuffer = () => bodyGate.promise;
      return cloned;
    };

    await kept.get(url, async () => response);
    await kept.onlyThese(['keep-me']);

    bodyGate.resolve(bytes(50, 9).buffer);
    await flush();

    expect(caches.stores.get('audio-1')?.entries.has(url) ?? false).toBe(false);
    expect(readJson(storage)['drop-me']).toBeUndefined();
  });

  test('handles cache emptied with sizes left in storage without double counting', async () => {
    const { caches, storage, kept } = makeEnv({ limit: 100 });
    kept.played('song-a');
    const a0 = '/api/songs/song-a/parts/vocals/0.flac';
    await kept.get(a0, async () => responseOf(60, 1));
    await flush();

    kept.played('song-b');
    const b0 = '/api/songs/song-b/parts/vocals/0.flac';
    await kept.get(b0, async () => responseOf(40, 2));
    await flush();

    // Browser empties the cache while storage retains sizes.
    caches.stores.clear();

    const loadAgain = vi.fn(async () => responseOf(60, 8));
    const replayed = await kept.get(a0, loadAgain);
    expect(loadAgain).toHaveBeenCalledTimes(1);
    expect(new Uint8Array(await replayed.arrayBuffer())).toEqual(bytes(60, 8));
    await flush();

    // song-a must be counted once (60), not twice (120), so song-b's size record is untouched.
    expect(readJson(storage)['song-a'].pieces).toEqual({ [a0]: 60 });
    expect(readJson(storage)['song-b'].pieces).toEqual({ [b0]: 40 });
    expect(caches.stores.get('audio-1')?.entries.has(a0)).toBe(true);
  });

  test('handles storage emptied while cache still holds audio', async () => {
    const { caches, storage, kept } = makeEnv();
    const url0 = '/api/songs/song-a/parts/vocals/0.flac';
    const url1 = '/api/songs/song-a/parts/vocals/1.flac';
    await kept.get(url0, async () => responseOf(30, 1));
    await flush();

    storage.data.clear();

    const neverCalled = vi.fn(async () => responseOf(30, 2));
    const hit = await kept.get(url0, neverCalled);
    expect(neverCalled).not.toHaveBeenCalled();
    expect(new Uint8Array(await hit.arrayBuffer())).toEqual(bytes(30, 1));

    await kept.get(url1, async () => responseOf(45, 3));
    await flush();
    expect(readJson(storage)['song-a'].pieces).toEqual({ [url1]: 45 });

    await kept.onlyThese(['other']);
    expect(caches.stores.get('audio-1')?.entries.size).toBe(0);
  });

  test('does not throw or reject when caches or storage are missing or throw on every call', async () => {
    const missing = new KeptAudio({ caches: undefined, storage: undefined });
    const url = '/api/songs/s1/parts/vocals/0.flac';
    const res = await missing.get(url, async () => responseOf(20, 4));
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes(20, 4));
    expect(() => missing.played('s1')).not.toThrow();
    await expect(missing.onlyThese(['s2'])).resolves.toBeUndefined();
    await expect(missing.clear()).resolves.toBeUndefined();

    const brokenCaches = {
      open: async () => {
        throw new Error('blocked');
      },
      delete: async () => {
        throw new Error('blocked');
      },
      has: async () => {
        throw new Error('blocked');
      },
      keys: async () => {
        throw new Error('blocked');
      },
      match: async () => {
        throw new Error('blocked');
      },
    } as unknown as CacheStorage;

    const brokenStorage: Storage = {
      length: 0,
      clear: () => {
        throw new Error('blocked');
      },
      getItem: () => {
        throw new Error('blocked');
      },
      key: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };

    const broken = new KeptAudio({ caches: brokenCaches, storage: brokenStorage });
    const res2 = await broken.get(url, async () => responseOf(20, 6));
    expect(new Uint8Array(await res2.arrayBuffer())).toEqual(bytes(20, 6));
    expect(() => broken.played('s1')).not.toThrow();
    await expect(broken.onlyThese(['s2'])).resolves.toBeUndefined();
    await expect(broken.clear()).resolves.toBeUndefined();
    await flush();
  });

  test('does not throw when default globalThis.caches and globalThis.localStorage getters throw', async () => {
    const originalCaches = Object.getOwnPropertyDescriptor(globalThis, 'caches');
    const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'caches', {
      configurable: true,
      get() {
        throw new Error('SecurityError');
      },
    });
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('SecurityError');
      },
    });

    try {
      const kept = new KeptAudio();
      const res = await kept.get('/api/songs/s1/parts/vocals/0.flac', async () => responseOf(10, 2));
      expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes(10, 2));
      expect(() => kept.played('s1')).not.toThrow();
      await expect(kept.onlyThese([])).resolves.toBeUndefined();
      await expect(kept.clear()).resolves.toBeUndefined();
    } finally {
      if (originalCaches) Object.defineProperty(globalThis, 'caches', originalCaches);
      else delete (globalThis as { caches?: CacheStorage }).caches;
      if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
      else delete (globalThis as { localStorage?: Storage }).localStorage;
    }
  });

  test('preserves a newer played() timestamp written while a save is awaiting cache.put', async () => {
    let time = 100;
    const { caches, storage, kept } = makeEnv({ clock: () => time });
    const putGate = deferred<void>();
    const cache = (await caches.open('audio-1')) as unknown as FakeCache;
    cache.onPut = async () => {
      await putGate.promise;
    };

    kept.played('song-1');
    await kept.get('/api/songs/song-1/parts/vocals/0.flac', async () => responseOf(30, 1));
    await flush(3);

    time = 500;
    kept.played('song-1');
    putGate.resolve();
    await flush();

    expect(readJson(storage)['song-1'].playedAt).toBe(500);
  });

  test('recovers from corrupt JSON in storage and skips caching non-audio URLs', async () => {
    const { caches, storage, kept } = makeEnv();
    storage.data.set('audio-1', '{not valid json');

    const other = await kept.get('/api/songs/song-1/beats.json', async () => responseOf(10, 1));
    expect(other.bodyUsed).toBe(false);
    expect(new Uint8Array(await other.arrayBuffer())).toEqual(bytes(10, 1));

    const audio = await kept.get('/api/songs/song-1/parts/vocals/0.flac', async () => responseOf(20, 2));
    expect(new Uint8Array(await audio.arrayBuffer())).toEqual(bytes(20, 2));
    await flush();

    expect(caches.stores.get('audio-1')?.entries.has('/api/songs/song-1/beats.json')).toBe(false);
    expect(readJson(storage)['song-1'].pieces).toEqual({
      '/api/songs/song-1/parts/vocals/0.flac': 20,
    });
  });
});
