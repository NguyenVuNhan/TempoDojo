import { useCallback, useEffect, useRef, useState } from 'react';
import { api, SignedOut } from './api';
import { PlayerEngine, type EngineOptions } from './audio/engine';
import { keptAudio } from './audio/keep';
import { DELETED, PARTS, type Beat, type Part, type Range, type SongDetail, type SongState } from './types';

const SAVE_DELAY_MS = 500;
const SAVE_RETRY_MS = 5000;
/** Audio already on the device plays on without asking the server, so ask now and then. */
const STILL_THERE_MS = 30_000;
const NOT_SAVED = "Your last change isn't saved yet. Check your connection.";

type CreateEngine = (options: EngineOptions) => Promise<PlayerEngine>;
type BeatEditFn = (b: Beat[], r: Range) => { beats: Beat[]; range?: Range };
/** What to put back; only what the change touched. */
type HistoryEntry = Partial<Pick<SongState, 'beats' | 'loop'>>;

function computeGains(state: SongState, solo: Part | null): Record<Part, number> {
  const gains = {} as Record<Part, number>;
  for (const part of PARTS) {
    const settings = state.parts[part];
    // Solo overrides mute on the soloed part while silencing every other part.
    const audible = solo !== null ? part === solo : !settings.mute;
    gains[part] = audible ? settings.volume : 0;
  }
  return gains;
}

function effectiveLoop(state: SongState): Range | null {
  return state.loop && state.loop.on ? { a: state.loop.a, b: state.loop.b } : null;
}

function clickLevel(state: SongState): number {
  return state.click ? state.clickVolume : 0;
}

function syncEngine(
  engine: PlayerEngine,
  next: SongState,
  prev: SongState | null,
  detectedBeats: Beat[],
  nextSolo: Part | null,
  prevSolo: Part | null,
): void {
  if (!prev || next.speed !== prev.speed) {
    engine.setSpeed(next.speed);
  }
  if (!prev || next.parts !== prev.parts || nextSolo !== prevSolo) {
    engine.setGains(computeGains(next, nextSolo));
  }
  const nextLoop = effectiveLoop(next);
  const prevLoop = prev ? effectiveLoop(prev) : null;
  if (!prev || nextLoop?.a !== prevLoop?.a || nextLoop?.b !== prevLoop?.b || (nextLoop === null) !== (prevLoop === null)) {
    engine.setLoop(nextLoop);
  }
  if (!prev || next.beats !== prev.beats) {
    engine.setBeats(next.beats ?? detectedBeats);
  }
  if (!prev || clickLevel(next) !== clickLevel(prev)) {
    engine.setClick(clickLevel(next));
  }
}

export function useSong(
  id: string,
  person: string,
  createEngine: CreateEngine = PlayerEngine.create,
  attempt = 0,
) {
  const [detail, setDetail] = useState<SongDetail | null>(null);
  const [state, setState] = useState<SongState | null>(null);
  const [engine, setEngine] = useState<PlayerEngine | null>(null);
  const [solo, setSolo] = useState<Part | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [canUndo, setCanUndo] = useState(false);
  const [loadTick, setLoadTick] = useState(0);

  const createEngineRef = useRef(createEngine);
  createEngineRef.current = createEngine;
  const mountedRef = useRef(true);
  const idRef = useRef(id);
  const personRef = useRef(person);
  const nextPersonRef = useRef(person);
  nextPersonRef.current = person;
  const prevAttemptRef = useRef(attempt);
  const prevIdRef = useRef(id);
  const prevPersonRef = useRef(person);
  const detailRef = useRef<SongDetail | null>(null);
  const stateRef = useRef<SongState | null>(null);
  const engineRef = useRef<PlayerEngine | null>(null);
  const soloRef = useRef<Part | null>(null);
  const historyRef = useRef<HistoryEntry[]>([]);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Settings changed here but not saved yet. Sending only these keeps edits made on another device.
  const unsavedRef = useRef<Partial<SongState> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const wasDeleted = useCallback(() => {
    engineRef.current?.pause();
    unsavedRef.current = null;
    setError(DELETED);
  }, []);

  useEffect(() => {
    if (!engine) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      api.listSongs().then(
        ({ songs }) => {
          if (engineRef.current === engine && !songs.some((song) => song.id === id)) wasDeleted();
        },
        () => {},
      );
    }, STILL_THERE_MS);
    return () => clearInterval(timer);
  }, [engine, id, wasDeleted]);

  const flushSave = useCallback((keepalive: boolean) => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const changes = unsavedRef.current;
    const songId = idRef.current;
    const savePerson = personRef.current;
    if (!changes || !songId) return;
    unsavedRef.current = null;
    const request = keepalive ? api.saveState(songId, changes, true) : api.saveState(songId, changes);
    void request.then(
      () => {
        if (mountedRef.current && idRef.current === songId && personRef.current === savePerson) {
          setError((shown) => (shown === NOT_SAVED ? null : shown));
        }
      },
      (err: unknown) => {
        if (!mountedRef.current || idRef.current !== songId || personRef.current !== savePerson) return;
        if (err instanceof Error && err.message === DELETED) {
          wasDeleted();
          return;
        }
        if (!(err instanceof SignedOut)) setError(NOT_SAVED);
        unsavedRef.current = { ...changes, ...unsavedRef.current };
        timerRef.current ??= setTimeout(() => {
          timerRef.current = null;
          flushSave(false);
        }, SAVE_RETRY_MS);
      },
    );
  }, [wasDeleted]);

  const scheduleSave = useCallback(() => {
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      flushSave(false);
    }, SAVE_DELAY_MS);
  }, [flushSave]);

  const commitState = useCallback(
    (changes: Partial<SongState>) => {
      const prev = stateRef.current;
      const loaded = detailRef.current;
      if (!prev) return;
      const next = { ...prev, ...changes };
      unsavedRef.current = { ...unsavedRef.current, ...changes };
      stateRef.current = next;
      setState(next);
      if (engineRef.current && loaded) {
        syncEngine(engineRef.current, next, prev, loaded.beats, soloRef.current, soloRef.current);
      }
      scheduleSave();
    },
    [scheduleSave],
  );

  useEffect(() => {
    let cancelled = false;
    let createdEngine: PlayerEngine | null = null;
    const effectPerson = person;
    idRef.current = id;
    personRef.current = person;
    unsavedRef.current = null;
    historyRef.current = [];
    soloRef.current = null;
    detailRef.current = null;
    stateRef.current = null;
    engineRef.current = null;

    setDetail(null);
    setState(null);
    setEngine(null);
    setSolo(null);
    setError(null);
    setCanUndo(false);

    const onEngineError = (event: Event) => {
      if (cancelled) return;
      const detailError = 'error' in event && event.error instanceof Error ? event.error.message : 'Playback error.';
      setError(detailError);
    };

    void (async () => {
      try {
        const loaded = await api.getSong(id);
        if (cancelled) return;
        detailRef.current = loaded;
        stateRef.current = loaded.state;
        setDetail(loaded);
        setState(loaded.state);

        keptAudio.played(id);
        const nextEngine = await createEngineRef.current({
          frames: loaded.song.frames,
          near: loaded.near,
          pieceUrl: api.pieceUrl(id),
          fetch: (url, init) => keptAudio.get(url, () => fetch(url, init)),
        });
        if (cancelled) {
          nextEngine.dispose();
          return;
        }
        createdEngine = nextEngine;
        engineRef.current = nextEngine;
        nextEngine.addEventListener('error', onEngineError);
        syncEngine(nextEngine, stateRef.current ?? loaded.state, null, loaded.beats, soloRef.current, null);
        const loop = effectiveLoop(stateRef.current ?? loaded.state);
        if (loop) nextEngine.seek(loop.a);
        setEngine(nextEngine);
      } catch (err: unknown) {
        if (!cancelled && !(err instanceof SignedOut)) {
          setError(err instanceof Error ? err.message : String(err));
        }
      }
    })();

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushSave(true);
    };
    const onPageHide = () => flushSave(true);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (nextPersonRef.current === effectPerson) {
        flushSave(true);
      } else {
        unsavedRef.current = null;
      }
      if (createdEngine) {
        createdEngine.removeEventListener('error', onEngineError);
        createdEngine.dispose();
      }
      engineRef.current = null;
    };
  }, [id, person, loadTick, flushSave]);

  useEffect(() => {
    const attemptChanged = attempt !== prevAttemptRef.current;
    const sameSong = id === prevIdRef.current && person === prevPersonRef.current;
    prevAttemptRef.current = attempt;
    prevIdRef.current = id;
    prevPersonRef.current = person;
    if (!attemptChanged || !sameSong) return;
    if (detailRef.current && engineRef.current) {
      flushSave(false);
    } else {
      setLoadTick((n) => n + 1);
    }
  }, [attempt, id, person, flushSave]);

  const update = useCallback(
    (patch: Partial<SongState>) => {
      const { loop } = patch;
      if (loop && stateRef.current?.loop && loop.on !== stateRef.current.loop.on) {
        // Undo puts ranges back; it doesn't turn the loop on or off again.
        historyRef.current = historyRef.current.map((entry) => (entry.loop ? { ...entry, loop: { ...entry.loop, on: loop.on } } : entry));
      }
      commitState(patch);
    },
    [commitState],
  );

  const toggleSolo = useCallback((part: Part) => {
    const nextSolo = soloRef.current === part ? null : part;
    soloRef.current = nextSolo;
    setSolo(nextSolo);
    const current = stateRef.current;
    if (engineRef.current && current) {
      engineRef.current.setGains(computeGains(current, nextSolo));
    }
  }, []);

  const remember = useCallback((entry: HistoryEntry) => {
    historyRef.current = [...historyRef.current, entry];
    setCanUndo(true);
  }, []);

  /** Moves the range and adds an undo step. Turning it on or off is `update`. */
  const setLoop = useCallback(
    (loop: SongState['loop']) => {
      const current = stateRef.current;
      if (!current) return;
      const old = current.loop;
      if (old?.a === loop?.a && old?.b === loop?.b && old?.on === loop?.on) return;
      remember({ loop: old });
      commitState({ loop });
    },
    [commitState, remember],
  );

  const edit = useCallback(
    (fn: BeatEditFn): Range | undefined => {
      const current = stateRef.current;
      const loaded = detailRef.current;
      if (!current || !loaded || !current.loop) return undefined;

      const currentBeats = current.beats ?? loaded.beats;
      const currentRange: Range = { a: current.loop.a, b: current.loop.b };
      const result = fn(currentBeats, currentRange);

      remember(result.range ? { beats: current.beats, loop: current.loop } : { beats: current.beats });

      commitState({
        beats: result.beats,
        ...(result.range ? { loop: { ...result.range, on: current.loop.on } } : {}),
      });
      return result.range;
    },
    [commitState, remember],
  );

  const undo = useCallback(() => {
    const entry = historyRef.current.at(-1);
    if (!stateRef.current || !entry) return;
    historyRef.current = historyRef.current.slice(0, -1);
    setCanUndo(historyRef.current.length > 0);
    commitState(entry);
  }, [commitState]);

  const reset = useCallback(() => {
    const current = stateRef.current;
    if (!current || current.beats === null) return;
    remember({ beats: current.beats });
    commitState({ beats: null });
  }, [commitState, remember]);

  const beats = state && detail ? (state.beats ?? detail.beats) : [];

  return {
    detail,
    state,
    engine,
    solo,
    error,
    beats,
    update,
    setLoop,
    toggleSolo,
    edit,
    undo,
    reset,
    canUndo,
  };
}
