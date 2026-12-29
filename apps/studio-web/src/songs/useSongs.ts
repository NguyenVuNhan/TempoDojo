import { useCallback, useEffect, useRef, useState } from 'react';
import {
  parseYoutubeId,
  sectionsFromMarkers,
  type FoundSections,
  type ScoreInfo,
  type Song,
  type SongKind,
  type SongStem,
} from '@tempodojo/core-songlab';
import { readBytes } from '../platform/readBytes';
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

/** Manages the persisted song library, file imports, YouTube links, and sort order. */
export function useSongs(
  repos: SongRepos,
  probe: PlayerFactories['probeScore'],
  now: () => number = Date.now,
  makeId: () => string = () => crypto.randomUUID(),
): StemLibrary {
  const [songs, setSongs] = useState<Song[]>([]);
  const [loaded, setLoaded] = useState(false);

  const songsRef = useRef(songs);
  const nowRef = useRef(now);
  nowRef.current = now;
  const makeIdRef = useRef(makeId);
  makeIdRef.current = makeId;
  const probeRef = useRef(probe);
  probeRef.current = probe;

  const setSongsNow = useCallback((fn: (prev: Song[]) => Song[]) => {
    const next = fn(songsRef.current);
    songsRef.current = next;
    setSongs(next);
  }, []);

  useEffect(() => {
    let cancelled = false;
    repos.songs.list().then((list) => {
      if (cancelled) return;
      setSongsNow(() => sortSongs(list));
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [repos, setSongsNow]);

  const importFile = useCallback(
    async (file: File): Promise<Song> => {
      const { base, ext } = splitFileName(file.name);
      let kind: SongKind;
      if (SCORE_EXTENSIONS.has(ext)) {
        kind = 'gp';
      } else if (ext === 'pdf') {
        kind = 'pdf';
      } else {
        throw new SongImportError('unsupported');
      }

      const bytes = await readBytes(file);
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

      const nextId = makeIdRef.current;
      const fileId = nextId();
      const songId = nextId();
      const sections = info ? sectionsFromMarkers(info, nextId) : [];
      const title = info && info.title.trim() ? info.title : base;
      const timestamp = nowRef.current();

      await repos.files.put({
        id: fileId,
        name: file.name,
        type: file.type || 'application/octet-stream',
        bytes,
        size: bytes.length,
        addedAt: timestamp,
      });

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

      await repos.songs.put(song);
      setSongsNow((prev) => sortSongs([...prev, song]));
      return song;
    },
    [repos, setSongsNow],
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

      await repos.songs.put(song);
      setSongsNow((prev) => sortSongs([...prev, song]));
      return song;
    },
    [repos, setSongsNow],
  );

  const fill = useCallback<StemLibrary['fill']>(
    async (songId, found) => {
      const existing = songsRef.current.find((s) => s.id === songId);
      if (!existing) return;
      const title = existing.title === 'YouTube video' && found.title ? found.title : existing.title;
      const bpm =
        found.bpm != null && (existing.bpm === null || existing.bpm === found.countedBpm)
          ? found.bpm
          : existing.bpm;
      if (title === existing.title && bpm === existing.bpm) return;
      const updated = { ...existing, title, bpm };
      setSongsNow((prev) => prev.map((s) => (s.id === songId ? updated : s)));
      await repos.songs.put(updated);
    },
    [repos, setSongsNow],
  );

  const update = useCallback(
    async (song: Song): Promise<void> => {
      const existing = songsRef.current.find((s) => s.id === song.id) ?? (await repos.songs.get(song.id));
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
      await repos.songs.put(merged);
    },
    [repos, setSongsNow],
  );

  const rename = useCallback(
    async (id: string, title: string): Promise<void> => {
      const nextTitle = title.trim();
      if (!nextTitle) return;
      const existing = songsRef.current.find((s) => s.id === id) ?? (await repos.songs.get(id));
      if (!existing || existing.title === nextTitle) return;
      const updated: Song = { ...existing, title: nextTitle };
      setSongsNow((prev) => sortSongs(prev.map((s) => (s.id === id ? updated : s))));
      await repos.songs.put(updated);
    },
    [repos, setSongsNow],
  );

  const setStem = useCallback(
    async (songId: string, stem: SongStem | null): Promise<void> => {
      const existing = songsRef.current.find((s) => s.id === songId) ?? (await repos.songs.get(songId));
      if (!existing) return;
      const updated: Song = { ...existing, stem };
      setSongsNow((prev) => sortSongs(prev.map((s) => (s.id === songId ? updated : s))));
      await repos.songs.put(updated);
    },
    [repos, setSongsNow],
  );

  const setFound = useCallback(
    async (
      songId: string,
      make: (now: FoundSections | null) => FoundSections | null,
    ): Promise<void> => {
      const existing = songsRef.current.find((s) => s.id === songId) ?? (await repos.songs.get(songId));
      if (!existing) return;
      const now = existing.found ?? null;
      const next = make(now);
      if (next === now) return;
      const updated: Song = { ...existing, found: next };
      setSongsNow((prev) => sortSongs(prev.map((s) => (s.id === songId ? updated : s))));
      await repos.songs.put(updated);
    },
    [repos, setSongsNow],
  );

  const touch = useCallback(
    async (id: string): Promise<void> => {
      const existing = songsRef.current.find((s) => s.id === id) ?? (await repos.songs.get(id));
      if (!existing) return;
      const updated: Song = { ...existing, lastOpenedAt: nowRef.current() };
      setSongsNow((prev) => sortSongs(prev.map((s) => (s.id === id ? updated : s))));
      await repos.songs.put(updated);
    },
    [repos, setSongsNow],
  );

  const remove = useCallback(
    async (id: string): Promise<void> => {
      setSongsNow((prev) => prev.filter((s) => s.id !== id));
      await repos.songs.remove(id);
    },
    [repos, setSongsNow],
  );

  const file = useCallback((id: string) => repos.files.get(id), [repos]);

  return {
    loaded,
    songs,
    importFile,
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
