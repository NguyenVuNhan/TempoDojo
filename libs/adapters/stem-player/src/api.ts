import type { StemApi, StemSong } from './contract';
import { StemError } from './contract';

export const AWAY = "STEM can't be reached right now.";

const BASE = '/api/stem';
const DEFAULT_LIMIT_MS = 25_000;
const RETRY_DELAYS_MS = [1_000, 2_000, 4_000, 5_000];

function away(): StemError {
  return new StemError('away', AWAY);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function readJsonObject(response: Response): Promise<Record<string, unknown> | null> {
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().startsWith('application/json')) return null;
  const text = await response.text();
  try {
    const parsed: unknown = JSON.parse(text);
    return isObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

async function throwForError(response: Response): Promise<never> {
  if (response.status !== 507 && (response.status < 400 || response.status >= 500)) {
    throw away();
  }
  const data = await readJsonObject(response);
  if (!data) throw away();
  const detail = typeof data.detail === 'string' ? data.detail : response.statusText || AWAY;
  if (response.status === 401) throw new StemError('signed-out', detail);
  if (response.status === 404) throw new StemError('gone', detail);
  throw new StemError('refused', detail);
}

function encode(part: string): string {
  return encodeURIComponent(part);
}

export function createStemApi(
  ask: typeof fetch = (input, init) => fetch(input, init),
  limitMs = DEFAULT_LIMIT_MS,
): StemApi {
  async function request<T>(
    method: string,
    path: string,
    body: unknown,
    handleOk: (response: Response) => Promise<T>,
  ): Promise<T> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(away());
      }, limitMs);
    });

    const headers = body === undefined ? undefined : { 'Content-Type': 'application/json' };
    const init: RequestInit = {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    };

    const run = async (): Promise<T> => {
      const response = await ask(`${BASE}${path}`, init);
      if (!response.ok) return throwForError(response);
      return handleOk(response);
    };

    try {
      return await Promise.race([run(), timeout]);
    } catch (err) {
      if (err instanceof StemError) throw err;
      throw away();
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  async function requestJson(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<Record<string, unknown>> {
    return request(method, path, body, async (response) => {
      if (response.status === 204) throw away();
      const data = await readJsonObject(response);
      if (!data) throw away();
      return data;
    });
  }

  async function requestEmpty(method: string, path: string): Promise<void> {
    await request(method, path, undefined, async (response) => {
      if (response.status !== 204) throw away();
    });
  }

  function parseName(data: Record<string, unknown>): { name: string } {
    if (typeof data.name !== 'string') throw away();
    return { name: data.name };
  }

  function parseSong(data: Record<string, unknown>): StemSong {
    if (typeof data.id !== 'string' || typeof data.status !== 'string') throw away();
    return data as unknown as StemSong;
  }

  return {
    async activate(code, label) {
      return parseName(await requestJson('POST', '/activate', { code, label }));
    },
    async me() {
      return parseName(await requestJson('GET', '/me'));
    },
    async deactivate() {
      await requestEmpty('POST', '/deactivate');
    },
    async add(youtubeId) {
      return parseSong(
        await requestJson('POST', '/songs', {
          link: `https://www.youtube.com/watch?v=${youtubeId}`,
        }),
      );
    },
    async song(id) {
      return parseSong(await requestJson('GET', `/songs/${encode(id)}`));
    },
    async remove(id) {
      try {
        await requestEmpty('DELETE', `/songs/${encode(id)}`);
      } catch (err) {
        if (err instanceof StemError && err.kind === 'gone') return;
        throw err;
      }
    },
    async used(id) {
      await requestEmpty('POST', `/songs/${encode(id)}/used`);
    },
    pieceUrl(id, part, index) {
      return `${BASE}/songs/${encode(id)}/${encode(part)}/${String(index).padStart(4, '0')}.m4a`;
    },
  };
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function raceAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const onAbort = (): void => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

/** Repeats a call that fails with 'away' after 1, 2, 4 and then every 5 s, until `forMs` is over. Other errors pass at once. */
export async function patiently<T>(
  call: () => Promise<T>,
  options: { forMs: number; signal?: AbortSignal },
): Promise<T> {
  const { forMs, signal } = options;
  const deadline = Date.now() + forMs;
  let attempt = 0;

  while (true) {
    if (signal?.aborted) throw signal.reason;
    try {
      return await raceAbort(call(), signal);
    } catch (err) {
      if (signal?.aborted) throw signal.reason;
      if (!(err instanceof StemError) || err.kind !== 'away') throw err;
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw err;
      const delay = RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)];
      attempt += 1;
      await wait(Math.min(delay, remaining), signal);
    }
  }
}
