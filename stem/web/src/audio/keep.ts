const CACHE_NAME = 'audio-1';
const STORAGE_KEY = 'audio-1';

export const KEEP_BYTES = 1_000_000_000;

export type KeptAudioOptions = {
  caches?: CacheStorage;
  storage?: Storage;
  limit?: number;
  now?: () => number;
};

type SongRecord = {
  playedAt: number;
  pieces: Record<string, number>;
};

type Index = Record<string, SongRecord>;

const SONG_URL_RE = /\/api\/songs\/([^/?#]+)\/(?:parts|small)\/[^/?#]+\/[^/?#]+(?:[?#].*)?$/;

function songIdFromUrl(url: string): string | null {
  const match = SONG_URL_RE.exec(url);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

function defaultCaches(): CacheStorage | undefined {
  try {
    return globalThis.caches;
  } catch {
    return undefined;
  }
}

function defaultStorage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

function parseIndex(raw: string | null): Index {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const index: Index = {};
    for (const [songId, value] of Object.entries(parsed)) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
      const record = value as { playedAt?: unknown; pieces?: unknown };
      const playedAt =
        typeof record.playedAt === 'number' && Number.isFinite(record.playedAt)
          ? record.playedAt
          : 0;
      const pieces: Record<string, number> = {};
      if (record.pieces && typeof record.pieces === 'object' && !Array.isArray(record.pieces)) {
        for (const [url, size] of Object.entries(record.pieces)) {
          if (typeof size === 'number' && Number.isFinite(size) && size >= 0) {
            pieces[url] = size;
          }
        }
      }
      index[songId] = { playedAt, pieces };
    }
    return index;
  } catch {
    return {};
  }
}

function songBytes(record: SongRecord): number {
  let sum = 0;
  for (const size of Object.values(record.pieces)) sum += size;
  return sum;
}

function totalBytes(index: Index): number {
  let sum = 0;
  for (const record of Object.values(index)) sum += songBytes(record);
  return sum;
}

async function measureResponse(response: Response): Promise<{ size: number; response: Response }> {
  const bytes = await response.arrayBuffer();
  const rebuilt = new Response(bytes, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
  return { size: bytes.byteLength, response: rebuilt };
}

export class KeptAudio {
  private readonly caches: CacheStorage | undefined;
  private readonly storage: Storage | undefined;
  private readonly limit: number;
  private readonly now: () => number;

  private currentSong: string | null = null;
  private generation = 0;
  private pruneSeq = 0;
  private activeSaves = 0;
  private prunes: Array<{ seq: number; allow: Set<string> }> = [];
  // Serializes cache/storage commits so parallel saves and clear() cannot clobber each other.
  private queue: Promise<void> = Promise.resolve();

  constructor(options: KeptAudioOptions = {}) {
    this.caches = 'caches' in options ? options.caches : defaultCaches();
    this.storage = 'storage' in options ? options.storage : defaultStorage();
    this.limit = options.limit ?? KEEP_BYTES;
    this.now = options.now ?? Date.now;
  }

  /** Audio addresses look like /api/songs/<songId>/parts/<part>/<n>.flac or /api/songs/<songId>/small/<part>/<n>.m4a */
  async get(url: string, load: () => Promise<Response>): Promise<Response> {
    const cached = await this.match(url);
    if (cached) return cached;

    const response = await load();
    if (response.status !== 200) return response;

    const songId = songIdFromUrl(url);
    if (songId === null || !this.caches || !this.storage) return response;

    let copy: Response;
    try {
      copy = response.clone();
    } catch {
      return response;
    }

    void this.save(url, songId, copy);
    return response;
  }

  played(songId: string): void {
    this.currentSong = songId;
    const index = this.readIndex();
    const existing = index[songId];
    index[songId] = {
      playedAt: this.now(),
      pieces: existing ? existing.pieces : {},
    };
    this.writeIndex(index);
  }

  onlyThese(songIds: string[]): Promise<void> {
    const allow = new Set(songIds);
    if (this.currentSong !== null && !allow.has(this.currentSong)) {
      this.currentSong = null;
    }
    if (this.activeSaves > 0) {
      this.prunes.push({ seq: ++this.pruneSeq, allow });
    }

    return this.enqueue(async () => {
      if (this.caches) {
        try {
          const cache = await this.caches.open(CACHE_NAME);
          const keys = await cache.keys();
          for (const request of keys) {
            const songId = songIdFromUrl(request.url);
            if (songId === null || !allow.has(songId)) {
              try {
                await cache.delete(request);
              } catch {
                // Keep deleting the remaining entries.
              }
            }
          }
        } catch {
          // Ignore cache errors and still prune the storage record.
        }
      }

      const index = this.readIndex();
      let changed = false;
      for (const songId of Object.keys(index)) {
        if (!allow.has(songId)) {
          delete index[songId];
          changed = true;
        }
      }
      if (changed) this.writeIndex(index);
    });
  }

  clear(): Promise<void> {
    this.generation += 1;
    this.currentSong = null;
    this.prunes = [];

    return this.enqueue(async () => {
      this.removeIndex();
      if (!this.caches) return;
      try {
        await this.caches.delete(CACHE_NAME);
      } catch {
        // Storage was already cleared; ignore cache errors.
      }
    });
  }

  private async match(url: string): Promise<Response | null> {
    if (!this.caches) return null;
    try {
      const cache = await this.caches.open(CACHE_NAME);
      return (await cache.match(url)) ?? null;
    } catch {
      return null;
    }
  }

  private async save(url: string, songId: string, copy: Response): Promise<void> {
    const gen = this.generation;
    const startSeq = this.pruneSeq;
    this.activeSaves += 1;

    try {
      const { size, response } = await measureResponse(copy);
      if (this.isCancelled(gen, startSeq, songId)) return;

      await this.enqueue(async () => {
        if (this.isCancelled(gen, startSeq, songId) || !this.caches) return;

        const plan = this.planEviction(songId, url, size);
        if (!plan.keep) return;

        let cache: Cache;
        try {
          cache = await this.caches.open(CACHE_NAME);
        } catch {
          return;
        }

        if (this.isCancelled(gen, startSeq, songId)) return;

        if (plan.evict.length > 0) {
          await this.deleteSongs(cache, plan.evict);
        }

        if (this.isCancelled(gen, startSeq, songId)) {
          if (plan.evict.length > 0) {
            const index = this.readIndex();
            for (const id of plan.evict) delete index[id];
            this.writeIndex(index);
          }
          return;
        }

        try {
          await cache.put(url, response);
        } catch {
          if (plan.evict.length > 0) {
            const index = this.readIndex();
            for (const id of plan.evict) delete index[id];
            this.writeIndex(index);
          }
          return;
        }

        if (this.isCancelled(gen, startSeq, songId)) {
          try {
            await cache.delete(url);
          } catch {
            // clear()/onlyThese() runs immediately after in the queue.
          }
          return;
        }

        // Re-read synchronously after awaiting cache I/O so a concurrent played() is preserved.
        const index = this.readIndex();
        for (const id of plan.evict) delete index[id];
        const existing = index[songId];
        index[songId] = {
          playedAt: existing ? existing.playedAt : this.now(),
          pieces: { ...(existing ? existing.pieces : {}), [url]: size },
        };
        if (!this.writeIndex(index)) {
          try {
            await cache.delete(url);
          } catch {
            // Nothing else we can do when both storage and cache fail.
          }
        }
      });
    } catch {
      // Background save errors must never escape to the caller.
    } finally {
      this.activeSaves -= 1;
      if (this.activeSaves === 0) this.prunes = [];
    }
  }

  private planEviction(songId: string, url: string, size: number): { keep: boolean; evict: string[] } {
    const index = this.readIndex();
    const oldSize = index[songId]?.pieces[url] ?? 0;
    let total = totalBytes(index) - oldSize + size;
    const evict: string[] = [];

    if (total <= this.limit) return { keep: true, evict };

    const protectedSong = this.currentSong ?? songId;
    const candidates = Object.entries(index)
      .filter(([id]) => id !== protectedSong)
      .sort((a, b) => a[1].playedAt - b[1].playedAt);

    for (const [id, record] of candidates) {
      if (total <= this.limit) break;
      evict.push(id);
      total -= songBytes(record);
    }

    if (total > this.limit || evict.includes(songId)) {
      return { keep: false, evict: [] };
    }
    return { keep: true, evict };
  }

  private async deleteSongs(cache: Cache, songIds: string[]): Promise<void> {
    const targets = new Set(songIds);
    try {
      const keys = await cache.keys();
      for (const request of keys) {
        const id = songIdFromUrl(request.url);
        if (id !== null && targets.has(id)) {
          try {
            await cache.delete(request);
          } catch {
            // Continue deleting remaining pieces.
          }
        }
      }
    } catch {
      const index = this.readIndex();
      for (const id of songIds) {
        for (const pieceUrl of Object.keys(index[id]?.pieces ?? {})) {
          try {
            await cache.delete(pieceUrl);
          } catch {
            // Ignore per-piece errors.
          }
        }
      }
    }
  }

  private isCancelled(gen: number, startSeq: number, songId: string): boolean {
    if (gen !== this.generation) return true;
    return this.prunes.some((rule) => rule.seq > startSeq && !rule.allow.has(songId));
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => {});
    return run;
  }

  private readIndex(): Index {
    if (!this.storage) return {};
    try {
      return parseIndex(this.storage.getItem(STORAGE_KEY));
    } catch {
      return {};
    }
  }

  private writeIndex(index: Index): boolean {
    if (!this.storage) return false;
    try {
      if (Object.keys(index).length === 0) {
        this.storage.removeItem(STORAGE_KEY);
      } else {
        this.storage.setItem(STORAGE_KEY, JSON.stringify(index));
      }
      return true;
    } catch {
      return false;
    }
  }

  private removeIndex(): void {
    if (!this.storage) return;
    try {
      this.storage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage errors.
    }
  }
}

/** The one used by the whole app. */
export const keptAudio = new KeptAudio();
