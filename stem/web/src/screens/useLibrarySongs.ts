import { useCallback, useEffect, useRef, useState } from 'react';
import { api, SignedOut } from '../api';
import { keptAudio } from '../audio/keep';
import type { LibraryMemory } from '../libraryMemory';
import type { Song, WorkerState } from '../types';

/** A phone that wakes up can leave a request hanging, which would stop every later refresh. */
const ANSWER_WITHIN_MS = 15000;

type LoadState = { status: 'loading' | 'ready' | 'signed-out' } | { status: 'error'; message: string };
type SongChange = { song: Song | null; atTop: boolean };

function updateSong(list: Song[], id: string, { song, atTop }: SongChange): Song[] {
  if (!song) return list.filter((item) => item.id !== id);
  if (atTop) return [song, ...list.filter((item) => item.id !== id)];
  if (!list.some((item) => item.id === id)) return [song, ...list];
  return list.map((item) => item.id === id ? song : item);
}

export function useLibrarySongs(paused: boolean, announce: (message: string) => void, memory: LibraryMemory) {
  const [songs, setSongs] = useState<Song[]>(() => memory.get().songs ?? []);
  const [worker, setWorker] = useState<WorkerState>(() => memory.get().worker);
  const [loadState, setLoadState] = useState<LoadState>(() =>
    memory.get().songs !== null ? { status: 'ready' } : { status: 'loading' },
  );
  const [showLoading, setShowLoading] = useState(false);
  const [refreshFailures, setRefreshFailures] = useState(0);
  const [hidden, setHidden] = useState(() => document.visibilityState === 'hidden');
  const songsRef = useRef(songs);
  const workerRef = useRef(worker);
  const hasLoaded = useRef(memory.get().songs !== null);
  const cleanedAudio = useRef(false);
  const previousTitleRef = useRef<string | null>(null);
  const hasPending = songs.some((song) => ['waiting', 'downloading', 'splitting'].includes(song.status));
  const hasPendingRef = useRef(hasPending);
  hasPendingRef.current = hasPending;
  const inFlight = useRef<{
    controller: AbortController;
    changes: Map<string, SongChange>;
  } | null>(null);

  const restoreTitle = useCallback(() => {
    if (previousTitleRef.current !== null) {
      document.title = previousTitleRef.current;
      previousTitleRef.current = null;
    }
  }, []);

  const replaceSongs = useCallback((next: Song[]) => {
    songsRef.current = next;
    memory.saveSongs(next, workerRef.current);
    setSongs(next);
  }, [memory]);

  const changeSong = useCallback((id: string, song: Song | null, atTop = false) => {
    const changes = inFlight.current?.changes;
    const change = { song, atTop: atTop || changes?.get(id)?.atTop === true };
    changes?.set(id, change);
    replaceSongs(updateSong(songsRef.current, id, { song, atTop }));
  }, [replaceSongs]);

  const refresh = useCallback(async () => {
    if (paused || (document.visibilityState === 'hidden' && !hasPendingRef.current) || inFlight.current) return;
    const request = { controller: new AbortController(), changes: new Map<string, SongChange>() };
    inFlight.current = request;
    const limit = window.setTimeout(() => request.controller.abort(), ANSWER_WITHIN_MS);
    try {
      const result = await api.listSongs(request.controller.signal);
      if (inFlight.current !== request) return;

      let next = result.songs;
      // Apply changes made while this list was in flight to the server's answer.
      for (const [id, change] of request.changes) next = updateSong(next, id, change);
      if (hasLoaded.current) {
        const before = new Map(songsRef.current.map((song) => [song.id, song.status]));
        const newlyReady: Song[] = [];
        const messages = next.flatMap((song) => {
          const previous = before.get(song.id);
          if (!previous || previous === song.status) return [];
          if (song.status === 'ready') {
            newlyReady.push(song);
            return [`"${song.title}" is ready.`];
          }
          if (song.status === 'failed') return [`"${song.title}" failed.`];
          return [];
        });
        if (messages.length) announce(messages.join(' '));
        if (document.visibilityState === 'hidden' && newlyReady.length > 0) {
          if (previousTitleRef.current === null) previousTitleRef.current = document.title;
          document.title = `Ready: ${newlyReady[0].title}`;
        }
      } else {
        hasLoaded.current = true;
      }
      if (!cleanedAudio.current) {
        cleanedAudio.current = true;
        void keptAudio.onlyThese(next.map((song) => song.id));
      }
      workerRef.current = result.worker;
      replaceSongs(next);
      setWorker(result.worker);
      setLoadState({ status: 'ready' });
      setRefreshFailures(0);
    } catch (err: unknown) {
      if (inFlight.current !== request) return;
      if (err instanceof SignedOut) {
        if (!hasLoaded.current) setLoadState({ status: 'signed-out' });
      } else if (hasLoaded.current) {
        setRefreshFailures((count) => Math.min(count + 1, 2));
      } else {
        const message = err instanceof Error && err.message ? err.message : 'Could not load library.';
        setLoadState({ status: 'error', message });
      }
    } finally {
      window.clearTimeout(limit);
      if (inFlight.current === request) inFlight.current = null;
    }
  }, [announce, paused, replaceSongs]);

  useEffect(() => {
    if (loadState.status !== 'loading') return;
    const timer = window.setTimeout(() => setShowLoading(true), 300);
    return () => window.clearTimeout(timer);
  }, [loadState.status]);

  useEffect(() => {
    if (paused) return;
    const update = () => { void refresh(); };
    const onVisibility = () => {
      const isHidden = document.visibilityState === 'hidden';
      setHidden(isHidden);
      if (!isHidden) {
        restoreTitle();
        void refresh();
      }
    };
    update();
    window.addEventListener('focus', update);
    window.addEventListener('online', update);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', update);
      window.removeEventListener('online', update);
      document.removeEventListener('visibilitychange', onVisibility);
      const request = inFlight.current;
      inFlight.current = null;
      request?.controller.abort();
      restoreTitle();
    };
  }, [paused, refresh, restoreTitle]);

  useEffect(() => {
    if (paused || (hidden && !hasPending)) return;
    const delay = hasPending && !hidden ? 2000 : 30000;
    const timer = window.setInterval(() => void refresh(), delay);
    return () => window.clearInterval(timer);
  }, [hasPending, hidden, paused, refresh]);

  return { songs, songsRef, worker, loadState, showLoading, refreshFailures, refresh, changeSong };
}
