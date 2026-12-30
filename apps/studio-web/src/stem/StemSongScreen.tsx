import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from 'react';
import type { SongStem } from '@tempodojo/core-songlab';
import { patiently, StemError, type LostReason, type StemSong } from '@tempodojo/stem-player';
import type { SheetRepository } from '@tempodojo/storage';
import { StatusLine } from '../hud/StatusLine';
import { CodeSheet } from '../settings/CodeSection';
import { SongName } from '../songs/SongName';
import { YoutubePlayerScreen, type YoutubePlayerScreenProps } from '../songs/YoutubePlayerScreen';
import type { StemLibrary } from '../songs/types';
import { foundIn } from './fill-song';
import type { Stem } from './types';
import { useDrumSheet } from './useDrumSheet';
import { mergeFound, useFoundSections } from './useFoundSections';
import '../songs/song-player.css';

const CHECK_LIMIT_MS = 30_000;

type NormalNote =
  | { kind: 'progress' }
  | { kind: 'failed' }
  | { kind: 'away' }
  | { kind: 'signed-out' }
  | { kind: 'refused'; message: string }
  | { kind: 'broken' };

type Mode =
  | { kind: 'loading' }
  | { kind: 'split'; song: StemSong; run: number }
  | { kind: 'normal'; note: NormalNote | null; run: number };

function raceAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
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

export type StemSongScreenProps = Omit<YoutubePlayerScreenProps, 'library' | 'split' | 'note' | 'finding' | 'tools'> & {
  library: StemLibrary;
  stem: Stem;
  sheets?: SheetRepository;
};

function PlayerWithSheet({ stem, loaded, sheets, ...props }: YoutubePlayerScreenProps & {
  stem: Stem;
  loaded: StemSong | null;
  sheets: SheetRepository;
}) {
  const tools = useDrumSheet(props.song, stem, loaded, Boolean(props.song.doubleBeats), sheets);
  return <YoutubePlayerScreen {...props} tools={tools} />;
}

/** Decides once on open whether to play a YouTube song with its split or the normal video. */
export function StemSongScreen(props: StemSongScreenProps): JSX.Element {
  const { song, library, stem, sheets, players, onBack, ...rest } = props;
  const latestSong = library.songs.find((s) => s.id === song.id) ?? song;
  const finding = useFoundSections(latestSong, library, stem);

  const latestSongRef = useRef(latestSong);
  latestSongRef.current = latestSong;
  const libraryRef = useRef(library);
  libraryRef.current = library;
  const stemRef = useRef(stem);
  stemRef.current = stem;
  const playersRef = useRef(players);
  playersRef.current = players;
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  const [drums, setDrums] = useState<boolean>(() => latestSong.stem?.drums ?? false);
  const drumsRef = useRef(drums);
  drumsRef.current = drums;

  // Keeps our local stem writes even if a test double does not mutate library.songs.
  const songStemRef = useRef<SongStem | null>(latestSong.stem ?? null);
  const prevPropStemRef = useRef(latestSong.stem);
  if (latestSong.stem !== prevPropStemRef.current) {
    prevPropStemRef.current = latestSong.stem;
    songStemRef.current = latestSong.stem ?? null;
  }

  const shouldStartRef = useRef<boolean>(stem.access.kind === 'on' && Boolean(latestSong.stem));
  const [mode, setMode] = useState<Mode>(() =>
    shouldStartRef.current ? { kind: 'loading' } : { kind: 'normal', note: null, run: 0 },
  );
  const [codeOpen, setCodeOpen] = useState(false);

  const mountedRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const runRef = useRef(0);
  const lostGoneRef = useRef(false);

  const startRun = useCallback(() => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    runRef.current += 1;
    return { signal: controller.signal, run: runRef.current };
  }, []);

  const toNormal = useCallback((note: NormalNote | null) => {
    abortRef.current?.abort();
    abortRef.current = null;
    runRef.current += 1;
    setMode({ kind: 'normal', note, run: runRef.current });
  }, []);

  const applyAnswer = useCallback(async (answer: StemSong, run: number, fromAdd: boolean) => {
    const songId = latestSongRef.current.id;
    await libraryRef.current.fill?.(songId, foundIn(answer)).catch(() => undefined); // the song still plays without them
    if (!mountedRef.current || run !== runRef.current || abortRef.current?.signal.aborted) return;
    if (answer.sections) {
      await libraryRef.current
        .setFound?.(songId, (now) => mergeFound(now, answer))
        .catch(() => undefined);
      if (!mountedRef.current || run !== runRef.current || abortRef.current?.signal.aborted) return;
    }
    const current = songStemRef.current;

    if (answer.status === 'ready' && answer.frames > 0) {
      const needsStore = fromAdd || !current || !current.ready || current.id !== answer.id;
      if (needsStore) {
        const nextStem: SongStem = { id: answer.id, drums: drumsRef.current, ready: true };
        songStemRef.current = nextStem;
        void libraryRef.current.setStem(songId, nextStem);
      }
      if (playersRef.current.split) {
        setMode({ kind: 'split', song: answer, run });
      } else {
        setMode({ kind: 'normal', note: { kind: 'broken' }, run });
      }
      return;
    }

    if (fromAdd) {
      const nextStem: SongStem = { id: answer.id, drums: drumsRef.current, ready: false };
      songStemRef.current = nextStem;
      void libraryRef.current.setStem(songId, nextStem);
    }

    if (answer.status === 'ready' || answer.status === 'failed') {
      setMode({ kind: 'normal', note: { kind: 'failed' }, run });
    } else {
      setMode({ kind: 'normal', note: { kind: 'progress' }, run });
    }
  }, []);

  const handleFailure = useCallback((err: unknown, run: number) => {
    if (err instanceof StemError) {
      if (err.kind === 'signed-out') {
        stemRef.current.signedOut();
        setMode({ kind: 'normal', note: { kind: 'signed-out' }, run });
        return;
      }
      if (err.kind === 'refused') {
        setMode({ kind: 'normal', note: { kind: 'refused', message: err.message }, run });
        return;
      }
    }
    setMode({ kind: 'normal', note: { kind: 'away' }, run });
  }, []);

  const recoverGone = useCallback(
    async (signal: AbortSignal, run: number) => {
      const youtubeId = latestSongRef.current.youtubeId;
      if (!youtubeId) {
        setMode({ kind: 'normal', note: { kind: 'away' }, run });
        return;
      }

      try {
        const added = await raceAbort(stemRef.current.api.add(youtubeId), signal);
        if (signal.aborted || !mountedRef.current) return;
        await applyAnswer(added, run, true);
      } catch (err) {
        if (signal.aborted || !mountedRef.current) return;
        handleFailure(err, run);
      }
    },
    [applyAnswer, handleFailure],
  );

  const checkSong = useCallback(async () => {
    if (!mountedRef.current) return;
    const currentStem = songStemRef.current;
    if (!currentStem) {
      toNormal(null);
      return;
    }

    const { signal, run } = startRun();
    setMode({ kind: 'loading' });

    try {
      const answer = await patiently(() => stemRef.current.api.song(currentStem.id), {
        forMs: CHECK_LIMIT_MS,
        signal,
      });
      if (signal.aborted || !mountedRef.current) return;
      await applyAnswer(answer, run, false);
    } catch (err) {
      if (signal.aborted || !mountedRef.current) return;
      if (err instanceof StemError && err.kind === 'gone') {
        await recoverGone(signal, run);
        return;
      }
      handleFailure(err, run);
    }
  }, [applyAnswer, handleFailure, recoverGone, startRun, toNormal]);

  useEffect(() => {
    mountedRef.current = true;
    if (shouldStartRef.current) {
      void checkSong();
    }
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, [checkSong]);

  const handleBack = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    onBackRef.current();
  }, []);

  const handleNormal = useCallback(() => {
    toNormal(null);
  }, [toNormal]);

  const handleTryAgain = useCallback(() => {
    void checkSong();
  }, [checkSong]);

  const handleEnterCode = useCallback(() => {
    setCodeOpen(true);
  }, []);

  const handleDrums = useCallback((on: boolean) => {
    if (!mountedRef.current) return;
    drumsRef.current = on;
    setDrums(on);
    const current = songStemRef.current;
    if (!current) return;
    const nextStem: SongStem = { ...current, drums: on };
    songStemRef.current = nextStem;
    void libraryRef.current.setStem(latestSongRef.current.id, nextStem);
  }, []);

  const handleLost = useCallback(
    (why: LostReason) => {
      if (!mountedRef.current) return;
      if (why === 'signed-out') {
        stemRef.current.signedOut();
        toNormal({ kind: 'signed-out' });
        return;
      }
      if (why === 'broken') {
        toNormal({ kind: 'broken' });
        return;
      }
      if (lostGoneRef.current) {
        toNormal({ kind: 'away' });
        return;
      }
      lostGoneRef.current = true;
      const { signal, run } = startRun();
      setMode({ kind: 'loading' });
      void recoverGone(signal, run);
    },
    [recoverGone, startRun, toNormal],
  );

  const splitSong = mode.kind === 'split' ? mode.song : null;
  const openSplitPlayer = players.split;
  const splitProp = useMemo(() => {
    if (!splitSong || !openSplitPlayer) return undefined;
    return {
      open(el: HTMLElement) {
        return openSplitPlayer(el, splitSong, drumsRef.current, stemRef.current.api);
      },
      drums,
      hasBeats: Boolean(splitSong.beats?.length),
      beats: splitSong.beats,
      shift: splitSong.shift,
      onDrums: handleDrums,
      onNormal: handleNormal,
      onLost: handleLost,
      onEnterCode: handleEnterCode,
    };
  }, [splitSong, openSplitPlayer, drums, handleDrums, handleNormal, handleLost, handleEnterCode]);

  const renderNote = (note: NormalNote): JSX.Element => {
    let text: string;
    let buttons: JSX.Element | null = null;

    switch (note.kind) {
      case 'progress':
        text = 'The drums are still being taken out. This is the normal video.';
        break;
      case 'failed':
        text = 'Taking out the drums failed. This is the normal video.';
        break;
      case 'away':
        text = "STEM can't be reached right now. This is the normal video, with drums.";
        buttons = (
          <>
            <button type="button" className="text-button" onClick={handleTryAgain}>
              Try again
            </button>
            <button type="button" className="text-button" onClick={handleEnterCode}>
              Enter a code
            </button>
          </>
        );
        break;
      case 'signed-out':
        text = 'This device is no longer active. This is the normal video, with drums.';
        buttons = (
          <button type="button" className="text-button" onClick={handleEnterCode}>
            Enter a code
          </button>
        );
        break;
      case 'refused':
        text = `${note.message} This is the normal video.`;
        buttons = (
          <button type="button" className="text-button" onClick={handleTryAgain}>
            Try again
          </button>
        );
        break;
      case 'broken':
        text = "This device can't play the song without drums. This is the normal video.";
        break;
    }

    return (
      <div className="stem-note" role="status">
        <p>{text}</p>
        <div>{buttons}</div>
      </div>
    );
  };

  const playerProps = {
    ...rest,
    song: latestSong,
    library,
    players,
    onBack: handleBack,
    split: splitProp,
    finding,
    note: mode.kind === 'normal' && mode.note ? renderNote(mode.note) : undefined,
  };
  return (
    <>
      {mode.kind === 'loading' ? (
        <main className="hud-screen song-screen">
          <StatusLine />
          <header className="song-head">
            <button type="button" className="back-button" onClick={handleBack}>
              Back
            </button>
            <div className="song-id">
              <SongName title={latestSong.title} onRename={(title) => library.rename(song.id, title)} />
            </div>
          </header>
          <div className="stage yt-stage">
            <div className="stage-error">
              <p role="status">Getting the song without drums…</p>
              <button type="button" className="text-button" onClick={handleNormal}>
                Play the normal video
              </button>
            </div>
          </div>
        </main>
      ) : sheets ? (
        <PlayerWithSheet
          key={`${mode.kind}-${mode.run}`}
          {...playerProps}
          stem={stem}
          loaded={splitSong}
          sheets={sheets}
        />
      ) : (
        <YoutubePlayerScreen key={`${mode.kind}-${mode.run}`} {...playerProps} />
      )}
      <CodeSheet
        open={codeOpen}
        stem={stem}
        onClose={() => setCodeOpen(false)}
        onDone={() => {
          void checkSong();
        }}
      />
    </>
  );
}
