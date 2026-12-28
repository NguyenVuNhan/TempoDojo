import { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  applyChange,
  invert,
  shownList,
  type FoundSections,
  type MySections,
  type SectionChange,
  type Song,
} from '@tempodojo/core-songlab';
import { StemError, type StemSong } from '@tempodojo/stem-player';
import type { StemLibrary } from '../songs/types';
import type { Stem } from './types';

export interface FoundTools {
  found: FoundSections | null;
  change(step: Pick<SectionChange, 'op' | 'before' | 'after'>): void;
  undo(): void;
  right(): void;
  /** Asks STEM again if it was still waiting, at most every 30 s. */
  look(): void;
}

const SEND_DEBOUNCE_MS = 2_000;
const LOOK_THROTTLE_MS = 30_000;
const MAX_UNDO = 20;
const MAX_BATCH = 10;
const MAX_BODY_BYTES = 15_000;

const utf8Encoder = new TextEncoder();

function makeId(): string {
  return crypto.randomUUID();
}

function nextChangedAt(now: FoundSections, at: number): number {
  return now.mine ? Math.max(at, now.mine.changedAt + 1) : at;
}

function buildBatch(
  mine: MySections,
  unsent: SectionChange[],
): (MySections & { changes: SectionChange[] }) | null {
  const limit = Math.min(MAX_BATCH, unsent.length);
  for (let count = limit; count >= 1; count -= 1) {
    const body: MySections & { changes: SectionChange[] } = {
      base: mine.base,
      list: mine.list,
      checked: mine.checked,
      changedAt: mine.changedAt,
      changes: unsent.slice(0, count),
    };
    if (utf8Encoder.encode(JSON.stringify(body)).length < MAX_BODY_BYTES) {
      return body;
    }
  }
  return null;
}

/** Merges STEM's `sections` answer into what is stored on the phone. */
export function mergeFound(now: FoundSections | null, answer: StemSong): FoundSections | null {
  const incoming = answer.sections;
  if (!incoming) return now;
  // STEM is splitting the song again. Its old sections stay until the new ones are there.
  if (now && answer.status !== 'ready') return now;

  const unsent = now?.unsent ?? [];
  let mine: MySections | null;
  let undo: SectionChange[];

  if (unsent.length > 0) {
    mine = now?.mine ?? null;
    undo = now?.undo ?? [];
  } else if (incoming.mine && (!now?.mine || incoming.mine.changedAt > now.mine.changedAt)) {
    mine = incoming.mine;
    undo = [];
  } else {
    mine = now?.mine ?? null;
    undo = now?.undo ?? [];
  }

  const next: FoundSections = {
    state: incoming.state,
    run: incoming.run,
    list: incoming.list,
    drums: incoming.drums,
    mine,
    shift: answer.shift,
    duration: answer.duration,
    beats: answer.beats ?? [],
    unsent,
    undo,
  };
  // STEM is asked every few seconds while it works; the same answer again needs no writing.
  return now && JSON.stringify(next) === JSON.stringify({ ...next, ...now }) ? now : next;
}

export function useFoundSections(song: Song, library: StemLibrary, stem: Stem): FoundTools {
  const latestSong = library.songs.find((s) => s.id === song.id) ?? song;
  const found = latestSong.found ?? null;

  const foundRef = useRef<FoundSections | null>(found);
  foundRef.current = found;
  const songIdRef = useRef(song.id);
  songIdRef.current = song.id;
  const stemIdRef = useRef<string | null>(latestSong.stem?.id ?? null);
  stemIdRef.current = latestSong.stem?.id ?? null;
  const libraryRef = useRef(library);
  libraryRef.current = library;
  const stemRef = useRef(stem);
  stemRef.current = stem;

  const mountedRef = useRef(true);
  const sendTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sendingRef = useRef(false);
  const flushAgainRef = useRef(false);
  const refusedRef = useRef(false);
  const lastLookAtRef = useRef<number | null>(null);
  const lookingRef = useRef(false);
  const flushRef = useRef<() => Promise<void>>(async () => undefined);

  const clearSendTimer = useCallback(() => {
    if (sendTimerRef.current !== null) {
      clearTimeout(sendTimerRef.current);
      sendTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      void flushRef.current(); // leaving within the 2 s
      mountedRef.current = false;
      clearSendTimer();
    };
  }, [clearSendTimer]);

  useEffect(() => {
    clearSendTimer();
    refusedRef.current = false;
    flushAgainRef.current = false;
    lastLookAtRef.current = null;
    lookingRef.current = false;
  }, [song.id, clearSendTimer]);

  const flush = useCallback(async () => {
    if (refusedRef.current || !mountedRef.current) return;
    if (stemRef.current.access.kind !== 'on') return;
    if (!stemIdRef.current) return;

    const initial = foundRef.current;
    if (!initial || !initial.mine || initial.unsent.length === 0) return;

    clearSendTimer();
    if (sendingRef.current) {
      flushAgainRef.current = true;
      return;
    }

    sendingRef.current = true;
    const targetSongId = songIdRef.current;

    try {
      while (mountedRef.current && !refusedRef.current) {
        if (stemRef.current.access.kind !== 'on') break;
        if (songIdRef.current !== targetSongId) break;
        const activeStemId = stemIdRef.current;
        if (!activeStemId) break;

        const current = foundRef.current;
        if (!current || !current.mine || current.unsent.length === 0) break;

        const batch = buildBatch(current.mine, current.unsent);
        if (!batch) break;

        let res: { mine: MySections; kept: string[] };
        try {
          res = await stemRef.current.api.saveSections(activeStemId, batch);
        } catch (err) {
          if (!mountedRef.current) return;
          if (err instanceof StemError) {
            if (err.kind === 'signed-out') {
              stemRef.current.signedOut();
              return;
            }
            if (err.kind === 'refused') {
              refusedRef.current = true;
              return;
            }
          }
          // away, gone, 404 or network drop: keep unsent and retry next time.
          return;
        }

        if (!mountedRef.current || songIdRef.current !== targetSongId) return;

        const keptSet = new Set(res.kept);
        await libraryRef.current
          .setFound?.(targetSongId, (now) => {
            if (!now) return now;
            const remaining = now.unsent.filter((c) => !keptSet.has(c.id));
            const removed = remaining.length !== now.unsent.length;

            let nextMine = now.mine;
            let nextUndo = now.undo;
            if (
              remaining.length === 0 &&
              (!now.mine || res.mine.changedAt > now.mine.changedAt)
            ) {
              nextMine = res.mine;
              nextUndo = [];
            }

            if (!removed && nextMine === now.mine) return now;

            const next: FoundSections = {
              ...now,
              mine: nextMine,
              unsent: remaining,
              undo: nextUndo,
            };
            foundRef.current = next;
            return next;
          })
          .catch(() => undefined);

        const allBatchKept = batch.changes.every((c) => keptSet.has(c.id));
        if (!allBatchKept) break;

        if (flushAgainRef.current) {
          flushAgainRef.current = false;
          clearSendTimer();
          continue;
        }
        if (sendTimerRef.current !== null) break;
      }
    } finally {
      sendingRef.current = false;
      flushAgainRef.current = false;
    }
  }, [clearSendTimer]);

  flushRef.current = flush;

  const scheduleSend = useCallback(() => {
    refusedRef.current = false;
    clearSendTimer();
    sendTimerRef.current = setTimeout(() => {
      sendTimerRef.current = null;
      void flush();
    }, SEND_DEBOUNCE_MS);
  }, [clearSendTimer, flush]);

  const accessKind = stem.access.kind;
  const stemId = latestSong.stem?.id ?? null;

  useEffect(() => {
    if (library.loaded && accessKind === 'on' && stemId) {
      void flush();
    }
  }, [library.loaded, accessKind, stemId, song.id, flush]);

  useEffect(() => {
    const onOnline = () => {
      void flush();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        void flush();
      }
    };
    const onPageHide = () => {
      void flush();
    };

    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [flush]);

  const change = useCallback(
    (step: Pick<SectionChange, 'op' | 'before' | 'after'>) => {
      const targetSongId = songIdRef.current;
      void libraryRef.current
        .setFound?.(targetSongId, (now) => {
          if (!now) return now;
          const base = now.mine ? now.mine.base : now.run;
          if (!base) return now;

          const currentList = shownList(now);
          const at = Date.now();
          const entry: SectionChange = {
            id: makeId(),
            at,
            base,
            op: step.op,
            before: step.before,
            after: step.after,
          };
          const nextList = applyChange(currentList, entry);
          if (nextList === currentList) return now;

          const next: FoundSections = {
            ...now,
            mine: {
              base,
              list: nextList,
              checked: false,
              changedAt: nextChangedAt(now, at),
            },
            unsent: [...now.unsent, entry],
            undo: [...now.undo, entry].slice(-MAX_UNDO),
          };
          foundRef.current = next;
          scheduleSend();
          return next;
        })
        .catch(() => undefined);
    },
    [scheduleSend],
  );

  const undo = useCallback(() => {
    const targetSongId = songIdRef.current;
    void libraryRef.current
      .setFound?.(targetSongId, (now) => {
        if (!now || now.undo.length === 0) return now;
        const base = now.mine ? now.mine.base : now.run;
        if (!base) return now;

        const last = now.undo[now.undo.length - 1];
        const restUndo = now.undo.slice(0, -1);
        const at = Date.now();
        const undone = invert(last, { id: makeId(), at });
        const currentList = shownList(now);
        const nextList = applyChange(currentList, undone);
        if (nextList === currentList) {
          const pruned: FoundSections = { ...now, undo: restUndo };
          foundRef.current = pruned;
          return pruned;
        }

        const next: FoundSections = {
          ...now,
          mine: {
            base,
            list: nextList,
            checked: false,
            changedAt: nextChangedAt(now, at),
          },
          unsent: [...now.unsent, undone],
          undo: restUndo,
        };
        foundRef.current = next;
        scheduleSend();
        return next;
      })
      .catch(() => undefined);
  }, [scheduleSend]);

  const right = useCallback(() => {
    const targetSongId = songIdRef.current;
    void libraryRef.current
      .setFound?.(targetSongId, (now) => {
        if (!now || now.mine?.checked) return now;
        const base = now.mine ? now.mine.base : now.run;
        if (!base) return now;

        const list = shownList(now);
        if (list.length === 0) return now;

        const at = Date.now();
        const entry: SectionChange = {
          id: makeId(),
          at,
          base,
          op: 'right',
          before: [],
          after: [],
        };
        const next: FoundSections = {
          ...now,
          mine: {
            base,
            list,
            checked: true,
            changedAt: nextChangedAt(now, at),
          },
          unsent: [...now.unsent, entry],
        };
        foundRef.current = next;
        scheduleSend();
        return next;
      })
      .catch(() => undefined);
  }, [scheduleSend]);

  const look = useCallback(() => {
    if (!mountedRef.current || lookingRef.current) return;
    if (stemRef.current.access.kind !== 'on') return;
    const activeStemId = stemIdRef.current;
    if (!activeStemId) return;

    const current = foundRef.current;
    if (!current || current.state !== 'waiting') return;

    const now = Date.now();
    if (lastLookAtRef.current !== null && now - lastLookAtRef.current < LOOK_THROTTLE_MS) return;

    lastLookAtRef.current = now;
    lookingRef.current = true;
    const targetSongId = songIdRef.current;

    void stemRef.current.api
      .song(activeStemId)
      .then(async (answer) => {
        if (!mountedRef.current || songIdRef.current !== targetSongId) return;
        if (!answer.sections) return;
        await libraryRef.current
          .setFound?.(targetSongId, (cur) => {
            const next = mergeFound(cur, answer);
            if (next !== cur) {
              foundRef.current = next;
            }
            return next;
          })
          .catch(() => undefined);
      })
      .catch((err: unknown) => {
        if (!mountedRef.current) return;
        if (err instanceof StemError && err.kind === 'signed-out') {
          stemRef.current.signedOut();
        }
      })
      .finally(() => {
        lookingRef.current = false;
      });
  }, []);

  return useMemo(
    () => ({
      found,
      change,
      undo,
      right,
      look,
    }),
    [found, change, undo, right, look],
  );
}
