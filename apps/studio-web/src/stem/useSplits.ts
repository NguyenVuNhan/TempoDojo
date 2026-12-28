import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Song, SongStem } from '@tempodojo/core-songlab';
import { AWAY, patiently, StemError, type StemSong } from '@tempodojo/stem-player';
import type { StemLibrary } from '../songs/types';
import { foundIn } from './fill-song';
import type { Stem } from './types';
import { mergeFound } from './useFoundSections';

export type SplitView =
  | { kind: 'none' }
  | { kind: 'offer'; error: string | null }
  | { kind: 'checking' }
  | { kind: 'waiting'; forPc: boolean }
  | { kind: 'downloading' }
  | { kind: 'splitting'; percent: number }
  | { kind: 'failed'; error: string }
  | { kind: 'away' }
  | { kind: 'ready' };

export interface Splits {
  view(song: Song): SplitView;
  /** Asks for the split. Also "Try again". Never rejects. */
  ask(song: Song): Promise<void>;
  /** After a song was removed: takes it off the person's list. Never rejects. */
  forget(song: Song): Promise<void>;
}

const DEFAULT_POLL_MS = 5_000;
const ASK_LIMIT_MS = 30_000;
const AWAY_DELAYS_MS = [5_000, 10_000, 20_000, 30_000];
const AWAY_VIEW_AFTER_MS = 60_000;
const FALLBACK_FAILED_ERROR = 'Could not split this song.';

interface KnownStem {
  fromId: string | null;
  stem: SongStem;
}

interface PollState {
  awaySince: number | null;
  awayStep: number;
  lastAnswerAt: number | null;
}

function isPageVisible(): boolean {
  return typeof document === 'undefined' ? true : document.visibilityState !== 'hidden';
}

function viewFromStemSong(song: StemSong): SplitView {
  switch (song.status) {
    case 'waiting':
      return { kind: 'waiting', forPc: song.worker !== 'ok' };
    case 'downloading':
      return { kind: 'downloading' };
    case 'splitting':
      return { kind: 'splitting', percent: song.progress };
    case 'failed':
      return { kind: 'failed', error: song.error || FALLBACK_FAILED_ERROR };
    case 'ready':
      return { kind: 'ready' };
  }
}

function sameView(a: SplitView | undefined, b: SplitView): boolean {
  if (!a || a.kind !== b.kind) return false;
  switch (b.kind) {
    case 'offer':
      return a.kind === 'offer' && a.error === b.error;
    case 'waiting':
      return a.kind === 'waiting' && a.forPc === b.forPc;
    case 'splitting':
      return a.kind === 'splitting' && a.percent === b.percent;
    case 'failed':
      return a.kind === 'failed' && a.error === b.error;
    default:
      return true;
  }
}

function errorMessage(err: unknown): string {
  return err instanceof Error && err.message ? err.message : AWAY;
}

/** `watching` is true while the list is on screen. */
export function useSplits(
  library: StemLibrary,
  stem: Stem | null,
  watching: boolean,
  pollMs = DEFAULT_POLL_MS,
): Splits {
  const [views, setViews] = useState<Map<string, SplitView>>(() => new Map());
  const [isAway, setIsAway] = useState(false);
  const [visible, setVisible] = useState<boolean>(isPageVisible);

  const viewsRef = useRef(views);
  const libraryRef = useRef(library);
  libraryRef.current = library;
  const stemRef = useRef(stem);
  stemRef.current = stem;

  const mountedRef = useRef(true);
  const abortRef = useRef<AbortController>(new AbortController());
  const askingRef = useRef<Set<string>>(new Set());
  const checkedAtRef = useRef<Map<string, number>>(new Map());
  // Bridges local writes until library.songs reflects setStem.
  const knownStemRef = useRef<Map<string, KnownStem>>(new Map());
  const pollStateRef = useRef<PollState>({ awaySince: null, awayStep: 0, lastAnswerAt: null });
  const wakeRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    const controller = new AbortController();
    abortRef.current = controller;
    return () => {
      mountedRef.current = false;
      controller.abort();
    };
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onVisibility = (): void => {
      setVisible(isPageVisible());
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  const setSongView = useCallback((songId: string, next: SplitView) => {
    if (!mountedRef.current) return;
    const current = viewsRef.current.get(songId);
    if (sameView(current, next)) return;
    const updated = new Map(viewsRef.current);
    updated.set(songId, next);
    viewsRef.current = updated;
    setViews(updated);
  }, []);

  const effectiveStem = useCallback((song: Song): SongStem | null => {
    const known = knownStemRef.current.get(song.id);
    if (known) {
      if (song.stem && song.stem.id === known.stem.id && song.stem.ready === known.stem.ready) {
        knownStemRef.current.delete(song.id);
        return song.stem;
      }
      if ((song.stem?.id ?? null) === known.fromId) {
        return known.stem;
      }
      knownStemRef.current.delete(song.id);
    }
    return song.stem ?? null;
  }, []);

  const accessKind = stem?.access.kind ?? null;
  const api = stem?.api ?? null;
  const canPoll = watching && accessKind === 'on' && visible && api !== null;

  useEffect(() => {
    if (accessKind !== 'on') {
      pollStateRef.current = { awaySince: null, awayStep: 0, lastAnswerAt: null };
      checkedAtRef.current.clear();
      knownStemRef.current.clear();
      if (viewsRef.current.size > 0) {
        viewsRef.current = new Map();
        setViews(new Map());
      }
      setIsAway(false);
    }
  }, [accessKind]);

  useEffect(() => {
    if (!canPoll || !api) {
      wakeRef.current = null;
      pollStateRef.current.lastAnswerAt = null;
      pollStateRef.current.awaySince = null;
      pollStateRef.current.awayStep = 0;
      return;
    }

    let active = true;
    let inFlight = false;
    let stoppedForSignedOut = false;
    let pollTimer: ReturnType<typeof setTimeout> | null = null;
    let awayTimer: ReturnType<typeof setTimeout> | null = null;

    const clearTimers = (): void => {
      if (pollTimer !== null) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
      if (awayTimer !== null) {
        clearTimeout(awayTimer);
        awayTimer = null;
      }
    };

    const markAnswered = (now: number): void => {
      if (awayTimer !== null) {
        clearTimeout(awayTimer);
        awayTimer = null;
      }
      pollStateRef.current.awaySince = null;
      pollStateRef.current.awayStep = 0;
      pollStateRef.current.lastAnswerAt = now;
      if (mountedRef.current) setIsAway(false);
    };

    const markAway = (now: number): void => {
      const state = pollStateRef.current;
      if (state.awaySince === null) {
        const last = state.lastAnswerAt;
        state.awaySince = last !== null && now - last <= pollMs + 1_000 ? last : now;
        state.awayStep = 0;
      }
      const elapsed = now - state.awaySince;
      if (elapsed >= AWAY_VIEW_AFTER_MS) {
        if (awayTimer !== null) {
          clearTimeout(awayTimer);
          awayTimer = null;
        }
        if (mountedRef.current) setIsAway(true);
      } else if (awayTimer === null) {
        awayTimer = setTimeout(() => {
          awayTimer = null;
          if (!active || !mountedRef.current) return;
          if (pollStateRef.current.awaySince !== null) setIsAway(true);
        }, AWAY_VIEW_AFTER_MS - elapsed);
      }

      const delay = AWAY_DELAYS_MS[Math.min(state.awayStep, AWAY_DELAYS_MS.length - 1)];
      state.awayStep += 1;
      if (pollTimer !== null) clearTimeout(pollTimer);
      pollTimer = setTimeout(() => {
        pollTimer = null;
        void runPass();
      }, delay);
    };

    const getPollable = (): { song: Song; stem: SongStem }[] => {
      const result: { song: Song; stem: SongStem }[] = [];
      for (const song of libraryRef.current.songs) {
        if (song.kind !== 'youtube' || !song.youtubeId) continue;
        if (askingRef.current.has(song.id)) continue;
        const eff = effectiveStem(song);
        if (!eff || eff.ready) continue;
        const stored = viewsRef.current.get(song.id);
        if (stored?.kind === 'failed' || stored?.kind === 'ready') continue;
        result.push({ song, stem: eff });
      }
      return result;
    };

    const scheduleNext = (): void => {
      if (!active || !mountedRef.current || inFlight || stoppedForSignedOut) return;
      const list = getPollable();
      if (list.length === 0) {
        clearTimers();
        pollStateRef.current.awaySince = null;
        pollStateRef.current.awayStep = 0;
        if (mountedRef.current) setIsAway(false);
        return;
      }

      if (pollStateRef.current.awaySince !== null) {
        if (pollTimer !== null) return;
        const delay =
          AWAY_DELAYS_MS[Math.min(pollStateRef.current.awayStep, AWAY_DELAYS_MS.length - 1)];
        pollTimer = setTimeout(() => {
          pollTimer = null;
          void runPass();
        }, delay);
        return;
      }

      let earliestChecked = Infinity;
      for (const item of list) {
        const checked = checkedAtRef.current.get(item.song.id);
        if (checked === undefined) {
          if (pollTimer !== null) {
            clearTimeout(pollTimer);
            pollTimer = null;
          }
          void runPass();
          return;
        }
        if (checked < earliestChecked) earliestChecked = checked;
      }

      if (pollTimer !== null) return;
      const elapsed = Math.max(0, Date.now() - earliestChecked);
      const waitMs = Math.max(0, pollMs - elapsed);
      if (waitMs === 0) {
        void runPass();
        return;
      }
      pollTimer = setTimeout(() => {
        pollTimer = null;
        void runPass();
      }, waitMs);
    };

    const runPass = async (): Promise<void> => {
      if (!active || !mountedRef.current || inFlight || stoppedForSignedOut) return;
      const list = getPollable();
      if (list.length === 0) {
        scheduleNext();
        return;
      }

      inFlight = true;
      try {
        for (const item of list) {
          if (!active || !mountedRef.current || stoppedForSignedOut) return;
          const latest = libraryRef.current.songs.find((s) => s.id === item.song.id);
          if (!latest || !latest.youtubeId || askingRef.current.has(latest.id)) continue;
          const eff = effectiveStem(latest);
          if (!eff || eff.ready) continue;

          try {
            const answer = await api.song(eff.id);
            if (!active || !mountedRef.current) return;

            const now = Date.now();
            markAnswered(now);
            checkedAtRef.current.set(latest.id, now);
            setSongView(latest.id, viewFromStemSong(answer));
            await libraryRef.current.fill?.(latest.id, foundIn(answer));
            if (!active || !mountedRef.current) return;
            if (answer.sections) {
              await libraryRef.current.setFound?.(latest.id, (cur) => mergeFound(cur, answer));
              if (!active || !mountedRef.current) return;
            }

            if (answer.status === 'ready') {
              const stillThere = libraryRef.current.songs.find((s) => s.id === latest.id);
              if (stillThere) {
                const nextStem: SongStem = {
                  id: answer.id,
                  drums: stillThere.stem?.drums ?? eff.drums,
                  ready: true,
                };
                knownStemRef.current.set(latest.id, {
                  fromId: stillThere.stem?.id ?? null,
                  stem: nextStem,
                });
                await libraryRef.current.setStem(latest.id, nextStem);
                if (!active || !mountedRef.current) return;
              }
            }
          } catch (err) {
            if (!active || !mountedRef.current) return;

            if (err instanceof StemError && err.kind === 'signed-out') {
              stoppedForSignedOut = true;
              clearTimers();
              stemRef.current?.signedOut();
              return;
            }

            if (err instanceof StemError && err.kind === 'away') {
              markAway(Date.now());
              return;
            }

            if (err instanceof StemError && err.kind === 'gone') {
              try {
                const added = await api.add(latest.youtubeId);
                if (!active || !mountedRef.current) return;

                const now = Date.now();
                markAnswered(now);
                checkedAtRef.current.set(latest.id, now);
                setSongView(latest.id, viewFromStemSong(added));

                const stillThere = libraryRef.current.songs.find((s) => s.id === latest.id);
                if (stillThere) {
                  const nextStem: SongStem = {
                    id: added.id,
                    drums: stillThere.stem?.drums ?? eff.drums,
                    ready: added.status === 'ready',
                  };
                  knownStemRef.current.set(latest.id, {
                    fromId: stillThere.stem?.id ?? null,
                    stem: nextStem,
                  });
                  await libraryRef.current.setStem(latest.id, nextStem);
                  await libraryRef.current.fill?.(latest.id, foundIn(added));
                  if (!active || !mountedRef.current) return;
                  if (added.sections) {
                    await libraryRef.current.setFound?.(latest.id, (cur) => mergeFound(cur, added));
                    if (!active || !mountedRef.current) return;
                  }
                }
              } catch (addErr) {
                if (!active || !mountedRef.current) return;
                if (addErr instanceof StemError && addErr.kind === 'signed-out') {
                  stoppedForSignedOut = true;
                  clearTimers();
                  stemRef.current?.signedOut();
                  return;
                }
                if (addErr instanceof StemError && addErr.kind === 'away') {
                  markAway(Date.now());
                  return;
                }
                setSongView(latest.id, { kind: 'failed', error: errorMessage(addErr) });
              }
              continue;
            }

            setSongView(latest.id, { kind: 'failed', error: errorMessage(err) });
          }
        }
      } finally {
        inFlight = false;
        if (
          active &&
          mountedRef.current &&
          !stoppedForSignedOut &&
          pollStateRef.current.awaySince === null
        ) {
          scheduleNext();
        }
      }
    };

    wakeRef.current = scheduleNext;
    scheduleNext();

    return () => {
      active = false;
      wakeRef.current = null;
      clearTimers();
      pollStateRef.current.lastAnswerAt = null;
      pollStateRef.current.awaySince = null;
      pollStateRef.current.awayStep = 0;
    };
  }, [canPoll, api, pollMs, effectiveStem, setSongView]);

  useEffect(() => {
    wakeRef.current?.();
  }, [library.songs]);

  const view = useCallback(
    (song: Song): SplitView => {
      if (!stem || stem.access.kind !== 'on') return { kind: 'none' };
      if (song.kind !== 'youtube' || !song.youtubeId) return { kind: 'none' };

      const eff = effectiveStem(song);
      if (eff?.ready) return { kind: 'ready' };

      const stored = views.get(song.id);

      if (!eff) {
        if (stored?.kind === 'checking') return stored;
        if (stored?.kind === 'offer') return stored;
        return { kind: 'offer', error: null };
      }

      if (stored?.kind === 'checking') return stored;
      if (stored?.kind === 'ready') return stored;
      if (stored?.kind === 'failed') return stored;
      if (isAway) return { kind: 'away' };
      if (stored && stored.kind !== 'offer' && stored.kind !== 'none') return stored;
      return { kind: 'checking' };
    },
    [stem, views, isAway, effectiveStem],
  );

  const ask = useCallback(
    async (song: Song): Promise<void> => {
      if (!mountedRef.current) return;
      const currentStem = stemRef.current;
      if (!currentStem || currentStem.access.kind !== 'on') return;
      if (song.kind !== 'youtube' || !song.youtubeId) return;
      if (askingRef.current.has(song.id)) return;

      const youtubeId = song.youtubeId;
      const hadSplit = Boolean(song.stem);
      askingRef.current.add(song.id);
      setSongView(song.id, { kind: 'checking' });

      try {
        const result = await patiently(() => currentStem.api.add(youtubeId), {
          forMs: ASK_LIMIT_MS,
          signal: abortRef.current.signal,
        });
        if (!mountedRef.current) return;

        const nextStem: SongStem = {
          id: result.id,
          drums: song.stem?.drums ?? false,
          ready: result.status === 'ready',
        };
        knownStemRef.current.set(song.id, { fromId: song.stem?.id ?? null, stem: nextStem });
        checkedAtRef.current.set(song.id, Date.now());
        setSongView(song.id, viewFromStemSong(result));
        await libraryRef.current.setStem(song.id, nextStem);
        await libraryRef.current.fill?.(song.id, foundIn(result));
        if (result.sections && mountedRef.current) {
          await libraryRef.current.setFound?.(song.id, (cur) => mergeFound(cur, result));
        }
      } catch (err) {
        if (!mountedRef.current) return;
        if (err instanceof StemError && err.kind === 'signed-out') {
          stemRef.current?.signedOut();
        }
        const message = errorMessage(err);
        setSongView(
          song.id,
          hadSplit ? { kind: 'failed', error: message } : { kind: 'offer', error: message },
        );
      } finally {
        askingRef.current.delete(song.id);
        if (mountedRef.current) wakeRef.current?.();
      }
    },
    [setSongView],
  );

  const forget = useCallback(async (song: Song): Promise<void> => {
    if (!mountedRef.current) return;
    const currentStem = stemRef.current;
    if (!currentStem || currentStem.access.kind !== 'on') return;
    const stemId = song.stem?.id;
    if (!stemId) return;

    const shared = libraryRef.current.songs.some(
      (other) => other.id !== song.id && other.stem?.id === stemId,
    );
    if (shared) return;

    try {
      await currentStem.api.remove(stemId);
    } catch {
      // Ignored: the entry stays on the list.
    }
  }, []);

  return useMemo(() => ({ view, ask, forget }), [view, ask, forget]);
}
