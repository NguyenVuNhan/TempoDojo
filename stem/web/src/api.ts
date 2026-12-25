import type { PieceUrl } from './audio/engine';
import { reportSignedOut } from './session';
import type { Song, SongDetail, SongState, WorkerState } from './types';

export class SignedOut extends Error {
  constructor() {
    super('Sign in again to continue.');
    this.name = 'SignedOut';
  }
}

function messageFromJson(text: string): string | null {
  try {
    const body = JSON.parse(text) as { detail?: unknown };
    return typeof body?.detail === 'string' && body.detail ? body.detail : null;
  } catch {
    return null;
  }
}

async function errorFrom(response: Response): Promise<Error> {
  if (response.status === 401) {
    reportSignedOut();
    return new SignedOut();
  }
  const detail = messageFromJson(await response.text());
  return new Error(detail ?? (response.statusText || `Request failed (${response.status})`));
}

const UNREACHABLE = "Can't reach the app. Check your connection.";

async function send(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch {
    throw new Error(UNREACHABLE);
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await send(url, init);
  if (!response.ok) throw await errorFrom(response);
  return (await response.json()) as T;
}

const songPath = (id: string) => `/api/songs/${encodeURIComponent(id)}`;

export const api = {
  listSongs(signal?: AbortSignal): Promise<{ songs: Song[]; worker: WorkerState }> {
    return requestJson<{ songs: Song[]; worker: WorkerState }>('/api/songs', signal ? { signal } : undefined);
  },

  addSong(file: File, onProgress?: (fraction: number) => void, signal?: AbortSignal): Promise<Song> {
    return new Promise((resolve, reject) => {
      const cancelled = () => new DOMException('Upload cancelled.', 'AbortError');
      if (signal?.aborted) {
        reject(cancelled());
        return;
      }
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/songs');
      const abort = () => xhr.abort();
      const cleanup = () => signal?.removeEventListener('abort', abort);
      if (onProgress) {
        xhr.upload.onprogress = (event) => {
          if (event.lengthComputable && event.total > 0) {
            onProgress(event.loaded / event.total);
          }
        };
      }
      xhr.onload = () => {
        cleanup();
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            resolve(JSON.parse(xhr.responseText) as Song);
          } catch {
            reject(new Error('Invalid server response.'));
          }
          return;
        }
        if (xhr.status === 401) {
          reportSignedOut();
          reject(new SignedOut());
          return;
        }
        const detail = messageFromJson(xhr.responseText);
        reject(new Error(detail ?? (xhr.statusText || `Request failed (${xhr.status})`)));
      };
      xhr.onerror = () => {
        cleanup();
        reject(new Error(UNREACHABLE));
      };
      xhr.onabort = () => {
        cleanup();
        reject(cancelled());
      };
      const form = new FormData();
      form.append('file', file);
      signal?.addEventListener('abort', abort, { once: true });
      try {
        xhr.send(form);
      } catch (err) {
        cleanup();
        reject(err);
      }
    });
  },

  addLink(link: string): Promise<Song> {
    return requestJson<Song>('/api/songs/link', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ link }),
    });
  },

  getSong(id: string): Promise<SongDetail> {
    return requestJson<SongDetail>(songPath(id));
  },

  rename(id: string, patch: { title?: string; artist?: string }): Promise<Song> {
    return requestJson<Song>(songPath(id), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
  },

  async remove(id: string): Promise<void> {
    const response = await send(songPath(id), { method: 'DELETE' });
    if (!response.ok) throw await errorFrom(response);
  },

  retry(id: string): Promise<Song> {
    return requestJson<Song>(`${songPath(id)}/retry`, { method: 'POST' });
  },

  /** Saves only the given settings; the rest stay as they are on the server. */
  async saveState(id: string, changes: Partial<SongState>, keepalive = false): Promise<void> {
    const body = JSON.stringify(changes);
    const response = await send(`${songPath(id)}/state`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body,
      // Browsers reject keepalive requests with bodies over 64 KB.
      keepalive: keepalive && body.length < 60_000,
    });
    if (!response.ok) throw await errorFrom(response);
  },

  pieceUrl(id: string): PieceUrl {
    const base = songPath(id);
    return (part, index, quality) =>
      quality === 'full' ? `${base}/parts/${part}/${index}.flac` : `${base}/small/${part}/${index}.m4a`;
  },

  videoUrl(id: string): string {
    return `${songPath(id)}/video`;
  },
};
