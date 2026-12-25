import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { SongState } from './types';

const mockReportSignedOut = vi.hoisted(() => vi.fn());
vi.mock('./session', () => ({ reportSignedOut: mockReportSignedOut }));

import { api, SignedOut } from './api';

beforeEach(() => {
  mockReportSignedOut.mockClear();
});

afterEach(() => vi.unstubAllGlobals());

async function keepaliveFor(beatCount: number) {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetch);
  const beats = Array.from({ length: beatCount }, (_, i) => ({ t: i + 0.123, down: false }));
  await api.saveState('0123456789ab', { beats } as SongState, true);
  return fetch.mock.calls[0][1].keepalive;
}

function stubXhr(mode: { status?: number; responseText?: string; error?: boolean }) {
  class FakeXhr {
    upload: { onprogress: ((event: ProgressEvent) => void) | null } = { onprogress: null };
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onabort: (() => void) | null = null;
    status = mode.status ?? 200;
    statusText = '';
    responseText = mode.responseText ?? '';
    open() {}
    send() {
      queueMicrotask(() => {
        if (mode.error) this.onerror?.();
        else this.onload?.();
      });
    }
  }
  vi.stubGlobal('XMLHttpRequest', FakeXhr);
}

test('listSongs returns songs and worker state', async () => {
  const payload = { songs: [], worker: 'away' as const };
  vi.stubGlobal('fetch', async () => Response.json(payload));
  await expect(api.listSongs()).resolves.toEqual(payload);
});

test('uses keepalive only for saves the browser will accept', async () => {
  expect(await keepaliveFor(700)).toBe(true);
  expect(await keepaliveFor(4000)).toBe(false);
});

test('shows the message the server sent', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ detail: 'This song is not ready yet.' }, { status: 409 }));
  await expect(api.getSong('0123456789ab')).rejects.toThrow('This song is not ready yet.');
});

test('says in plain words when the app cannot be reached', async () => {
  vi.stubGlobal('fetch', async () => {
    throw new TypeError('Failed to fetch');
  });
  const message = "Can't reach the app. Check your connection.";
  await expect(api.listSongs()).rejects.toThrow(message);
  await expect(api.remove('0123456789ab')).rejects.toThrow(message);

  stubXhr({ error: true });
  await expect(api.addSong(new File(['a'], 'a.mp3'))).rejects.toThrow(message);
});

test('every call that gets 401 reports signed out and throws SignedOut', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ detail: 'Not signed in.' }, { status: 401 }));
  stubXhr({ status: 401, responseText: JSON.stringify({ detail: 'Not signed in.' }) });

  const calls = [
    () => api.listSongs(),
    () => api.addSong(new File(['a'], 'a.mp3')),
    () => api.addLink('https://www.youtube.com/watch?v=abc'),
    () => api.getSong('0123456789ab'),
    () => api.rename('0123456789ab', { title: 'New' }),
    () => api.remove('0123456789ab'),
    () => api.retry('0123456789ab'),
    () => api.saveState('0123456789ab', { speed: 80 }),
  ];

  for (let i = 0; i < calls.length; i++) {
    let caught: unknown;
    try {
      await calls[i]();
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(SignedOut);
    expect((caught as Error).message).toBe('Sign in again to continue.');
    expect(mockReportSignedOut).toHaveBeenCalledTimes(i + 1);
  }
});

test('addLink posts the link and resolves to the returned song', async () => {
  const song = {
    id: 'yt-1',
    title: 'YouTube Track',
    artist: 'Artist',
    duration: 0,
    frames: 0,
    status: 'downloading',
    progress: 0,
    error: null,
    addedAt: '2026-12-24T00:00:00Z',
    hasVideo: true,
    sourceUrl: 'https://www.youtube.com/watch?v=abc',
  };
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json(song, { status: 201 }));
  vi.stubGlobal('fetch', fetch);

  const url = 'https://www.youtube.com/watch?v=abc';
  await expect(api.addLink(url)).resolves.toEqual(song);

  expect(fetch).toHaveBeenCalledWith('/api/songs/link', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ link: url }),
  });
});

test('videoUrl returns the encoded video endpoint path', () => {
  expect(api.videoUrl('abc')).toBe('/api/songs/abc/video');
  expect(api.videoUrl('a/b c')).toBe('/api/songs/a%2Fb%20c/video');
});
