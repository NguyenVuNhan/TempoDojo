import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  parseYoutubeId,
  sectionsFromMarkers,
  type FoundSections,
  type ScoreInfo,
  type Song,
  type SongKind,
  type SongStem,
} from '@tempodojo/core-songlab';
import { DuplicateAudioError } from '@tempodojo/storage';
import { readBytes } from '../platform/readBytes';
import { fileKind, isAudioSong, saveRecording } from './audio-import';
import { SongImportError, type PlayerFactories, type SongRepos, type StemLibrary } from './types';

const SCORE_EXTENSIONS = new Set(['gp', 'gp3', 'gp4', 'gp5', 'gpx', 'gp7', 'xml', 'musicxml', 'mxl']);

function sortSongs(list: Song[]): Song[] {
  return [...list].sort((a, b) => {
    if (a.lastOpenedAt !== b.lastOpenedAt) {
      if (a.lastOpenedAt === null) return 1;
      if (b.lastOpenedAt === null) return -1;
      return b.lastOpenedAt - a.lastOpenedAt;
    }
    return b.createdAt - a.createdAt;
  });
}

function splitFileName(name: string): { base: string; ext: string } {
  const dot = name.lastIndexOf('.');
  if (dot < 0) return { base: name, ext: '' };
  return {
    base: dot > 0 ? name.slice(0, dot) : name,
    ext: name.slice(dot + 1).toLowerCase(),
  };
}

function isPdfHeader(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 37 && bytes[1] === 80 && bytes[2] === 68 && bytes[3] === 70;
}

function withoutProtected(song: Song): Song {
  const copy = { ...song };
  delete copy.stem;
  delete copy.found;
  return copy;
}

// One instance per read of the store. Old player callbacks keep the old instance.
class LibrarySession {
  readonly sheets?: SongRepos['sheets'];

  constructor({ sheets }: SongRepos) {
    // Receipts for uploaded marks can arrive after the player closes.
    if (sheets) {
      this.sheets = {
        get: (id) => sheets.get(id),
        all: () => sheets.all(),
        update: async (id, change) => {
          if (this.writable) await this.save(() => sheets.update(id, change));
        },
      };
    }
  }

  rows: Song[] = [];
  ready = false;
  restoring = false;
  private pending = new Set<Promise<unknown>>();

  get writable() {
    return this.ready && !this.restoring;
  }

  async save<T>(start: () => Promise<T>): Promise<T> {
    if (!this.writable) throw new DOMException('Library changed', 'AbortError');
    const request = start();
    this.pending.add(request);
    try {
      return await request;
    } finally {
      this.pending.delete(request);
    }
  }

  // Close the gate before storage changes, even while the result sheet is still open.
  async applyRestore(apply: () => Promise<void>) {
    this.restoring = true;
    try {
      await Promise.allSettled(this.pending);
      await apply();
    } catch (error) {
      this.restoring = false;
      throw error;
    }
  }
}

/** Manages the persisted song library, file imports, YouTube links, and sort order. */
export function useSongs(
  repos: SongRepos,
  probe: PlayerFactories['probeScore'],
  now: () => number = Date.now,
  makeId: () => string = () => crypto.randomUUID(),
  inspect?: PlayerFactories['inspectAudio'],
): StemLibrary & {
  failed: boolean;
  sheets?: SongRepos['sheets'];
  applyRestore: LibrarySession['applyRestore'];
  watchRemoval(id: string): (() => void) | undefined;
} {
  const { audio } = repos;
  const session = useMemo(() => new LibrarySession(repos), [repos]);
  const [snapshot, setSnapshot] = useState<{ session: LibrarySession; songs: Song[] | null }>();
  const current = snapshot?.session === session ? snapshot.songs : undefined;
  const nowRef = useRef(now);
  nowRef.current = now;
  const makeIdRef = useRef(makeId);
  makeIdRef.current = makeId;
  const probeRef = useRef(probe);
  probeRef.current = probe;

  const setSongsNow = useCallback((fn: (prev: Song[]) => Song[]) => {
    if (!session.writable) return;
    session.rows = fn(session.rows);
    setSnapshot({ session, songs: session.rows });
  }, [session]);

  useLayoutEffect(() => {
    let cancelled = false;
    repos.songs.list().then((list) => {
      if (cancelled) return;
      session.ready = true;
      session.rows = sortSongs(list.filter((s) => s.kind !== 'audio' || (audio && isAudioSong(s))));
      setSnapshot({ session, songs: session.rows });
    }, () => {
      if (!cancelled) setSnapshot({ session, songs: null });
    });
    return () => {
      cancelled = true;
      session.ready = false;
    };
  }, [repos, audio, session]);

  const hasOriginal = useCallback(async (fileId: string) => !!(await audio?.open(fileId)), [audio]);

  const readRecording = useCallback(
    async (file: File, signal: AbortSignal, songId?: string) => {
      if (!audio || !inspect) throw new SongImportError('unsupported');
      const current = session.rows.find((s) => s.id === songId);
      const original = current && isAudioSong(current) ? current : undefined;
      if (songId && !original) throw new SongImportError('wrong-original');
      const song = await session.save(() => saveRecording(
        { audio, inspect, usage: repos.usage, now: nowRef.current, makeId: makeIdRef.current },
        file, signal, original,
      )).catch(async (error) => {
        // A different tab can win the save race after this library loaded.
        if (error instanceof DuplicateAudioError) {
          const owner = await repos.songs.get(error.songId);
          signal.throwIfAborted();
          if (!owner || !isAudioSong(owner)) throw new SongImportError('unreadable-audio');
          setSongsNow((prev) => sortSongs([...prev.filter((s) => s.id !== owner.id), owner]));
        }
        throw error;
      });
      setSongsNow((prev) => original
        ? prev.map((s) => s.id === song.id ? { ...s, fileName: song.fileName } : s)
        : sortSongs([...prev, song]));
      return song;
    },
    [session, audio, inspect, repos.songs, repos.usage, setSongsNow],
  );

  const relink = useCallback(async (id: string, file: File, signal = new AbortController().signal) => {
    await readRecording(file, signal, id);
  }, [readRecording]);

  const importFile = useCallback(
    async (file: File, signal = new AbortController().signal): Promise<Song> => {
      const { base, ext } = splitFileName(file.name);
      let kind: SongKind;
      if (audio) {
        kind = await fileKind(file, signal);
        signal.throwIfAborted();
        if (kind === 'audio') return readRecording(file, signal);
      } else if (SCORE_EXTENSIONS.has(ext)) {
        kind = 'gp';
      } else if (ext === 'pdf') {
        kind = 'pdf';
      } else {
        throw new SongImportError('unsupported');
      }

      const bytes = await readBytes(file, audio ? signal : undefined);
      signal.throwIfAborted();
      let info: ScoreInfo | null = null;

      if (kind === 'gp') {
        try {
          info = await probeRef.current(bytes);
        } catch {
          throw new SongImportError('unreadable-score');
        }
      } else if (!isPdfHeader(bytes)) {
        throw new SongImportError('unreadable-pdf');
      }

      signal.throwIfAborted();
      const nextId = makeIdRef.current;
      const fileId = nextId();
      const songId = nextId();
      const sections = info ? sectionsFromMarkers(info, nextId) : [];
      const title = info && info.title.trim() ? info.title : base;
      const timestamp = nowRef.current();

      await session.save(() => repos.files.put({
        id: fileId,
        name: file.name,
        type: file.type || 'application/octet-stream',
        bytes,
        size: bytes.length,
        addedAt: timestamp,
      }));

      if (signal.aborted) {
        await session.save(() => repos.files.remove(fileId));
        signal.throwIfAborted();
      }

      const song: Song = {
        id: songId,
        title,
        kind,
        fileId,
        fileName: file.name,
        youtubeId: null,
        bpm: null,
        sections,
        lastPercent: 100,
        trainer: null,
        createdAt: timestamp,
        lastOpenedAt: null,
      };

      await session.save(() => repos.songs.put(song));
      setSongsNow((prev) => sortSongs([...prev, song]));
      return song;
    },
    [session, repos, setSongsNow, audio, readRecording],
  );

  const addYoutube = useCallback(
    async (input: { url: string; title: string; bpm: number | null }): Promise<Song> => {
      const youtubeId = parseYoutubeId(input.url);
      if (!youtubeId) {
        throw new SongImportError('bad-youtube-link');
      }

      const title = input.title.trim() || 'YouTube video';
      const bpm =
        input.bpm !== null && Number.isFinite(input.bpm) && input.bpm > 0
          ? Math.round(input.bpm)
          : null;

      const song: Song = {
        id: makeIdRef.current(),
        title,
        kind: 'youtube',
        fileId: null,
        fileName: null,
        youtubeId,
        bpm,
        sections: [],
        lastPercent: 100,
        trainer: null,
        createdAt: nowRef.current(),
        lastOpenedAt: null,
      };

      await session.save(() => repos.songs.put(song));
      setSongsNow((prev) => sortSongs([...prev, song]));
      return song;
    },
    [session, repos, setSongsNow],
  );

  const forgetRemoved = useCallback((id: string) => {
    setSongsNow((prev) => prev.filter((s) => s.id !== id));
  }, [setSongsNow]);

  const watchRemoval = useCallback((id: string) =>
    repos.songs.watchRemoval?.(id, () => forgetRemoved(id)), [repos.songs, forgetRemoved]);

  // Another tab may have removed the song since this one read it.
  const write = useCallback(
    async (song: Song) => {
      if (!session.writable) return;
      if (!(await session.save(() => repos.songs.replace(song)))) forgetRemoved(song.id);
    },
    [session, repos, forgetRemoved],
  );

  const fill = useCallback<StemLibrary['fill']>(
    async (songId, found) => {
      const existing = session.rows.find((s) => s.id === songId);
      if (!existing) return;
      const title = existing.title === 'YouTube video' && found.title ? found.title : existing.title;
      const bpm =
        found.bpm != null && (existing.bpm === null || existing.bpm === found.countedBpm)
          ? found.bpm
          : existing.bpm;
      if (title === existing.title && bpm === existing.bpm) return;
      const updated = { ...existing, title, bpm };
      setSongsNow((prev) => prev.map((s) => (s.id === songId ? updated : s)));
      await write(updated);
    },
    [session, setSongsNow, write],
  );

  const update = useCallback(
    async (song: Song): Promise<void> => {
      const existing = session.rows.find((s) => s.id === song.id) ?? (await repos.songs.get(song.id));
      const merged = withoutProtected(song);
      if (existing) {
        merged.bpm ??= existing.bpm;
        merged.title = existing.title;
      }
      if (existing && 'stem' in existing && existing.stem !== undefined) {
        merged.stem = existing.stem;
      }
      if (existing && 'found' in existing && existing.found !== undefined) {
        merged.found = existing.found;
      }
      setSongsNow((prev) => sortSongs(prev.map((s) => (s.id === merged.id ? merged : s))));
      await write(merged);
    },
    [session, repos, setSongsNow, write],
  );

  const rename = useCallback(
    async (id: string, title: string): Promise<void> => {
      const nextTitle = title.trim();
      if (!nextTitle) return;
      const existing = session.rows.find((s) => s.id === id) ?? (await repos.songs.get(id));
      if (!existing || existing.title === nextTitle) return;
      const updated: Song = { ...existing, title: nextTitle };
      setSongsNow((prev) => sortSongs(prev.map((s) => (s.id === id ? updated : s))));
      await write(updated);
    },
    [session, repos, setSongsNow, write],
  );

  const setStem = useCallback(
    async (songId: string, stem: SongStem | null): Promise<void> => {
      const existing = session.rows.find((s) => s.id === songId) ?? (await repos.songs.get(songId));
      if (!existing) return;
      const updated: Song = { ...existing, stem };
      setSongsNow((prev) => sortSongs(prev.map((s) => (s.id === songId ? updated : s))));
      await write(updated);
    },
    [session, repos, setSongsNow, write],
  );

  const setFound = useCallback(
    async (
      songId: string,
      make: (now: FoundSections | null) => FoundSections | null,
    ): Promise<void> => {
      const existing = session.rows.find((s) => s.id === songId) ?? (await repos.songs.get(songId));
      if (!existing) return;
      const now = existing.found ?? null;
      const next = make(now);
      if (next === now) return;
      const updated: Song = { ...existing, found: next };
      setSongsNow((prev) => sortSongs(prev.map((s) => (s.id === songId ? updated : s))));
      await write(updated);
    },
    [session, repos, setSongsNow, write],
  );

  const touch = useCallback(
    async (id: string): Promise<void> => {
      const existing = session.rows.find((s) => s.id === id) ?? (await repos.songs.get(id));
      if (!existing) return;
      const updated: Song = { ...existing, lastOpenedAt: nowRef.current() };
      setSongsNow((prev) => sortSongs(prev.map((s) => (s.id === id ? updated : s))));
      await write(updated);
    },
    [session, repos, setSongsNow, write],
  );

  const remove = useCallback(
    async (id: string): Promise<void> => {
      setSongsNow((prev) => prev.filter((s) => s.id !== id));
      if (session.writable) await session.save(() => repos.songs.remove(id));
    },
    [session, repos, setSongsNow],
  );

  const file = useCallback((id: string) => repos.files.get(id), [repos]);

  return {
    loaded: !!current,
    failed: current === null,
    songs: current ?? [],
    sheets: session.sheets,
    applyRestore: (apply) => session.applyRestore(apply),
    watchRemoval,
    importFile,
    relink: audio && inspect ? relink : undefined,
    hasOriginal: audio ? hasOriginal : undefined,
    addYoutube,
    fill,
    rename,
    update,
    setStem,
    setFound,
    remove,
    touch,
    file,
  };
}
