import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Exercise } from '@tempodojo/core-ladder';
import { DEFAULT_SETTINGS, MAX_BPM, MIN_BPM, type MetronomeSettings } from '@tempodojo/core-metronome';
import type { PracticeSource } from '@tempodojo/core-practice';
import { DEFAULT_MIX, YOUTUBE_RATES, nextSpeed, normalizeRange, snapSpeed, SPEED_MAX, SPEED_MIN, trainerFor, type LoopRange, type LoopTrainer, type Section, type Song, type SongMix, type SpeedSteps } from '@tempodojo/core-songlab';
import { feltBeats, feltBpm, tempoFinder, type LostReason, type SplitPlayer, type SplitState, type StemSong } from '@tempodojo/stem-player';
import type { KvRepository } from '@tempodojo/storage';
import type { VideoPlayer } from '@tempodojo/youtube';
import type { MetronomeEngineLike } from '../metronome/useMetronome';
import { Sheet } from '@tempodojo/ui-kit';
import { TapButton } from '../hud/Dock';
import { LoopTrack } from '../hud/LoopTrack';
import { StatusLine } from '../hud/StatusLine';
import { useTaps } from '../hud/useTaps';
import { useKeyboardTransport } from '../platform/useKeyboardTransport';
import { SoundBanner } from '../platform/SoundBanner';
import { useSoundState } from '../platform/useSoundState';
import { useWakeLock } from '../platform/useWakeLock';
import type { FoundTools } from '../stem/useFoundSections';
import type { SheetTools } from '../stem/useDrumSheet';
import { FillBar, type LoopWas, type YoutubeTaps } from './FillBar';
import { loopButtonWords, TOO_SHORT } from './loop-words';
import { MORE_MS, skipTarget } from './useFillTouch';
import { fillSections, type FillSection } from './FillSections';
import { loopName } from './section-choice';
import { useSectionChoice } from './useSectionChoice';
import { SectionClean } from './SectionClean';
import { SectionsButton } from './SectionsButton';
import { SectionsSheet, type FoundFinding } from './SectionsSheet';
import { chapterNotchTimes, formatTime, visibleFoundParts } from './section-marks';
import { SectionStrip } from './SectionStrip';
import type { Correction } from './SheetCorrect';
import { SheetStage } from './SheetStage';
import { SongBar } from './SongBar';
import { SongName } from './SongName';
import { SoundsSheet } from './SoundsSheet';
import { SpeedPanel } from './SpeedPanel';
import type { PlayerFactories, SongLibrary } from './types';
import { useBrief } from './useBrief';
import { useFillScreen } from './useFillScreen';
import { useLoopTrainer } from './useLoopTrainer';
import { useSpeedUse } from './useSpeedUse';
import { ViewButton } from './ViewButton';
import './song-player.css';
import './fill-screen.css';

export interface YoutubePlayerScreenProps {
  song: Song;
  library: SongLibrary;
  players: PlayerFactories;
  engine: MetronomeEngineLike;
  exercises: Exercise[];
  onBack: () => void;
  onOpenExercise: (ex: Exercise) => void;
  onTransport?: (type: 'play' | 'stop', source: PracticeSource) => void;
  pollMs?: number;
  /** Where the use of speeds is remembered. */
  kv?: KvRepository;
  split?: {
    open(el: HTMLElement): SplitPlayer;
    drums: boolean;
    hasBeats?: boolean;
    /** In times of the sound: video time minus `shift`. */
    beats?: StemSong['beats'];
    shift?: number;
    onDrums(on: boolean): void;
    onNormal(): void;
    onLost(why: LostReason): void;
    onEnterCode(): void;
  };
  /** Shown above the controls. */
  note?: ReactNode;
  finding?: FoundTools;
  tools?: SheetTools;
}

/** Shortest A–B loop. */
const MIN_LOOP_SEC = 1;
/** Two looks at the video further apart than this are a jump, not playing. */
const MAX_STEP_SEC = 2.5;
/** The picture is left to YouTube once its clock stands this long while it says it plays. */
const STANDS_MS = 1000;
/** A seek can leave YouTube buffering on a slow connection. */
const SEEK_STALL_MS = 5000;
/** How long YouTube gets to carry out a jump back to A before it is asked again. */
const SEEK_WAIT_MS = 2000;
/** Play was pressed and nothing has moved by now. */
const START_TIMEOUT_MS = 10_000;
/** A jump longer than this that we did not ask for, this soon after a tap, is YouTube's own skip. */
const SKIPPED_SEC = 6;
const SKIPPED_MS = 2500;
/** How long the video may take to arrive at a place we asked for. */
const ARRIVE_MS = 4000;
/** This long after the last tap YouTube has made its last jump: it waits that long for another tap. */
const SETTLE_MS = 700;
/**
 * While the video buffers, its clock repeats what we asked for; YouTube's own jump can show up late.
 * It is watched for that this long after the last tap at most.
 */
const LATE_MS = 6000;
/** Between two asks for A, so that the first one can arrive. */
const ASK_AGAIN_MS = 500;
/** How far beside a place the video may be and still count as there, or as having played there. */
const PLAY_SLACK_SEC = 1.5;
/** A seek to A lands this little before it, at most. */
const SEEK_SLACK_SEC = 0.5;
/** A player that still plays another speed by now refuses the step. */
const REFUSE_SPEED_MS = 500;
const LISTED_HINT = 'YouTube only plays this video at the marked speeds here.';

function roundTenth(sec: number): number {
  return Math.round(sec * 10) / 10;
}

function applyMix(player: SplitPlayer, mix: SongMix, hasBeats: boolean): void {
  player.setLevels(mix.levels);
  player.setClick(hasBeats && mix.click ? mix.clickLevel : 0);
}

function splitHasBeats(split: YoutubePlayerScreenProps['split']): boolean {
  return Boolean(split?.hasBeats ?? split?.beats?.length);
}

/** YouTube player screen: 16:9 video, A/B loop, speed, BPM count-in, loop trainer, and sections. */
export function YoutubePlayerScreen({
  song,
  library,
  players,
  engine,
  exercises,
  onBack,
  onOpenExercise,
  onTransport,
  pollMs = 250,
  kv,
  split,
  note,
  finding,
  tools,
}: YoutubePlayerScreenProps) {
  const [current, setCurrent] = useState<Song>(song);
  const currentRef = useRef(current);
  currentRef.current = current;

  const rawBeats = split?.beats;
  const beatShift = split?.shift ?? 0;
  const baseFelt = useMemo(() => feltBeats(rawBeats), [rawBeats]);
  const baseBpm = useMemo(() => feltBpm(baseFelt), [baseFelt]);
  const felt = useMemo(
    () => (current.doubleBeats ? feltBeats(rawBeats, true) : baseFelt),
    [rawBeats, current.doubleBeats, baseFelt],
  );
  const currentFeltBpm = useMemo(() => feltBpm(felt), [felt]);
  /** By video time, like everything else on this page. */
  const tempoAt = useMemo(() => {
    const find = tempoFinder(felt);
    return (time: number) => find(time - beatShift);
  }, [felt, beatShift]);
  const following = baseBpm !== null && currentFeltBpm !== null && (current.bpm === null || current.bpm === baseBpm);
  const canCountIn = following || current.bpm !== null;

  const followingRef = useRef(following);
  followingRef.current = following;
  const tempoAtRef = useRef(tempoAt);
  tempoAtRef.current = tempoAt;
  const currentFeltBpmRef = useRef(currentFeltBpm);
  currentFeltBpmRef.current = currentFeltBpm;
  const canCountInRef = useRef(canCountIn);
  canCountInRef.current = canCountIn;

  /** The video can be controlled. */
  const [ready, setReady] = useState(false);
  /** The video is heard to play, not only asked to. */
  const [sounding, setSounding] = useState(false);
  /** This device refuses steps of 5, for this visit. */
  const [listed, setListed] = useState(false);
  /** What the player says it plays, in percent; a player that cannot say leaves it null. */
  const [said, setSaid] = useState<number | null>(null);
  /** Under the finger on the track: heard, not saved yet. */
  const [live, setLive] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const saved = song.loop?.kind === 'time' ? song.loop : null;
  const [pointA, setPointA] = useState<number | null>(saved?.startSec ?? null);
  const [pointB, setPointB] = useState<number | null>(saved?.endSec ?? null);
  const [tooShort, setTooShort] = useBrief<true>();
  const [draft, setDraft] = useState<{ a: number; b: number } | null>(null);
  const [count, setCount] = useState<number | null>(null);
  const [loopOn, setLoopOn] = useState(false);
  const [countInOn, setCountInOn] = useState(false);
  const [bpmInput, setBpmInput] = useState(() =>
    following && currentFeltBpm !== null ? String(currentFeltBpm) : song.bpm !== null ? String(song.bpm) : '',
  );
  useEffect(() => {
    if (following && currentFeltBpm !== null) {
      setBpmInput(String(currentFeltBpm));
    }
  }, [following, currentFeltBpm]);
  const [speedOpen, setSpeedOpen] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [sectionsOpen, setSectionsOpen] = useState(false);
  const [soundsOpen, setSoundsOpen] = useState(false);
  const [allSettingsOpen, setAllSettingsOpen] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [stalled, setStalled] = useState(false);
  const [splitState, setSplitState] = useState<SplitState | null>(null);
  const [drums, setDrums] = useState(split?.drums ?? false);
  const [prevSplitDrums, setPrevSplitDrums] = useState(split?.drums);
  if (split?.drums !== prevSplitDrums) {
    setPrevSplitDrums(split?.drums);
    if (split) setDrums(split.drums);
  }
  /** Counts tries at loading the video. */
  const [attempt, setAttempt] = useState(0);
  const [clock, setClock] = useState({ time: 0, duration: 0 });

  const screenRef = useRef<HTMLElement>(null);
  const dockedSlotRef = useRef<HTMLDivElement>(null);
  const restoreSectionsFocusRef = useRef(false);
  const videoSlotRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<VideoPlayer | null>(null);
  const splitPlayerRef = useRef<SplitPlayer | null>(null);
  const drumsRef = useRef(drums);
  drumsRef.current = drums;
  const unavailableRef = useRef(unavailable);
  unavailableRef.current = unavailable;
  const readyRef = useRef(ready);
  readyRef.current = ready;
  const found = finding?.found ?? null;
  const shiftRef = useRef(found?.shift ?? 0);
  shiftRef.current = found?.shift ?? 0;
  const playingRef = useRef(false);
  const previewing = useRef(false);
  const previewingMixRef = useRef(false);
  // Use the requested position until the video catches up, as on the touch trial page.
  const requested = useRef<{ time: number; at: number } | null>(null);
  const readTime = (video: VideoPlayer) => {
    const time = video.time() || 0;
    const target = requested.current;
    if (target && Math.abs(target.time - time) > 1.5 && performance.now() - target.at < 4000) return target.time;
    requested.current = null;
    return time;
  };
  /** The last place we sent the video to. */
  const asked = useRef({ time: 0, at: -Infinity });
  const seekUntil = useRef(0);
  const ask = (video: VideoPlayer | null, time: number) => {
    const at = performance.now();
    // The loop check can retry the same return to A. Don't extend the wait on each retry.
    if (!seekUntil.current || asked.current.time !== time) seekUntil.current = at + SEEK_STALL_MS;
    asked.current = { time, at };
    video?.seek(time);
  };
  /** Taps in YouTube's picture that follow each other closely, and what came of them. */
  const series = useRef<{
    /** The first and the last tap. */
    at: number;
    last: number;
    count: number;
    /** Where the video was at the first tap, and whether that was in the loop. */
    from: number;
    inside: boolean;
    /** YouTube was seen to skip. */
    skipped: boolean;
    /** Watched until then, if later than the usual time after the last tap. */
    until: number;
  } | null>(null);
  /** FillBar's answer to a tap in YouTube's picture. */
  const tapRef = useRef<YoutubeTaps | null>(null);
  const pendingSeek = useRef<number | null>(null);
  const lastSeek = useRef(-Infinity);
  const seekTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(seekTimer.current), []);
  const flushSeek = () => {
    window.clearTimeout(seekTimer.current);
    if (pendingSeek.current === null) return;
    series.current = null;
    requested.current = null;
    ask(videoRef.current, pendingSeek.current);
    pendingSeek.current = null;
    lastSeek.current = performance.now();
  };
  /** What the loop check knows about the current time through the loop. */
  const lap = useRef<{ last: number | null; fromA: boolean; backAt: number }>({ last: null, fromA: false, backAt: -Infinity });
  /** The video ended inside a loop and is being sent back to A. */
  const resuming = useRef(false);
  /** What the practice log was last told. */
  const logged = useRef(false);
  const startTimer = useRef<number | undefined>(undefined);
  const countInRunningRef = useRef(false);
  const countInUnsubRef = useRef<(() => void) | null>(null);
  /** The song's BPM at full speed, for the running count-in. */
  const countInBpmRef = useRef(0);

  const onTransportRef = useRef(onTransport);
  onTransportRef.current = onTransport;
  const engineRef = useRef(engine);
  engineRef.current = engine;
  const libraryRef = useRef(library);
  libraryRef.current = library;
  const playersRef = useRef(players);
  playersRef.current = players;
  const splitRef = useRef(split);
  splitRef.current = split;
  const hasSplit = Boolean(split);
  const anySheetOpen = speedOpen || optionsOpen || sectionsOpen || soundsOpen || allSettingsOpen;
  const fill = useFillScreen({ enabled: true, sheetOpen: anySheetOpen });
  const filling = fill.active;
  const [trackHeld, setTrackHeld] = useState(false);
  const [lit, setLit] = useState<FillSection | null>(null);
  const fillingRef = useRef(filling);
  fillingRef.current = filling;
  const [sheetOpen, setSheetOpen] = useState(false);
  const [anyway, setAnyway] = useState(false);
  const canShowSheet = split && tools && tools.state !== 'absent' && players.sheet;
  const showingSheet = Boolean(canShowSheet && sheetOpen);
  const touch = showingSheet ? 'sheet' : 'ours';
  const pictureOff = useRef(false);
  const [sheetReady, setSheetReady] = useState(false);
  const [selection, setSelection] = useState<Correction | null>(null);
  const canCorrect = showingSheet && sheetReady && !filling && !sectionsOpen && Boolean(tools?.sheet?.bars.length);
  const editing = canCorrect && selection && tools?.sheet?.bars[selection.bar]?.beats[selection.beat] ? selection : null;
  const correctButton = useRef<HTMLButtonElement>(null);
  const hearing = useRef(false);

  useLayoutEffect(() => {
    if (selection && !editing) setSelection(null);
    if (!editing) return;
    const leave = () => setSelection(null);
    window.addEventListener('pagehide', leave);
    return () => window.removeEventListener('pagehide', leave);
  }, [selection, editing]);

  const wasEditing = useRef(false);
  useLayoutEffect(() => {
    if (wasEditing.current && !editing) correctButton.current?.focus({ preventScroll: true });
    wasEditing.current = Boolean(editing);
  }, [editing]);

  const switchView = () => {
    if (!showingSheet) {
      // YouTube must already be paused when React hides the frame.
      splitPlayerRef.current?.showPicture(false);
      pictureOff.current = true;
    }
    setSheetOpen(!showingSheet);
    screenRef.current?.querySelector<HTMLButtonElement>('.song-view')?.focus({ preventScroll: true });
  };

  useLayoutEffect(() => {
    // Seek and resume only once the video box is visible again.
    if (!showingSheet && pictureOff.current) {
      pictureOff.current = false;
      splitPlayerRef.current?.showPicture(true);
      setSheetOpen(false);
    }
  }, [showingSheet]);

  useEffect(() => {
    if (!filling) setAllSettingsOpen(false);
  }, [filling]);

  // Restore focus to More or All settings after closing the docked sheet via Done or Escape.
  useEffect(() => {
    if (sectionsOpen || !restoreSectionsFocusRef.current) return;
    restoreSectionsFocusRef.current = false;
    const selector = fillingRef.current ? '.fill-btn--settings' : '.song-dock-options';
    screenRef.current?.querySelector<HTMLButtonElement>(selector)?.focus({ preventScroll: true });
  }, [sectionsOpen]);

  // Escape outside the docked sheet also closes it; inside, React handles inputs before Sheet.
  useEffect(() => {
    if (!sectionsOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      if (e.target instanceof Node && dockedSlotRef.current?.contains(e.target)) return;
      e.preventDefault();
      restoreSectionsFocusRef.current = true;
      setSectionsOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sectionsOpen]);

  const steps: SpeedSteps = listed ? 'listed' : 'five';
  // The trainer counts passes, so it only owns the speed while something is looping.
  const panelTrainer = current.trainer && trainerFor(current.trainer, steps);
  const activeTrainer = loopOn ? panelTrainer : null;
  const trainer = useLoopTrainer(activeTrainer, current.lastPercent);
  const wanted = live ?? trainer.percent;
  /** What the player is asked for. A stored speed goes on unchanged; a refused step goes to a mark. */
  const sent = listed && !YOUTUBE_RATES.includes(wanted / 100) ? snapSpeed(wanted, steps) : wanted;
  const sentRef = useRef(sent);
  sentRef.current = sent;
  /** What really plays, in percent. */
  const shown = said ?? sent;
  const effectiveRate = shown / 100;
  const effectiveRateRef = useRef(effectiveRate);
  effectiveRateRef.current = effectiveRate;

  useWakeLock(playing);
  const sound = useSoundState(engine, playing);

  /** The speed last chosen by hand on this visit. */
  const chosenSpeed = useRef<number | null>(null);

  const persist = (patch: Partial<Song>) => {
    const next = { ...currentRef.current, ...patch };
    currentRef.current = next;
    setCurrent(next);
    void libraryRef.current.update(next);
  };

  const handleRename = (title: string) => {
    const trimmed = title.trim();
    if (!trimmed || trimmed === currentRef.current.title) return;
    const next = { ...currentRef.current, title: trimmed };
    currentRef.current = next;
    setCurrent(next);
    void libraryRef.current.rename(next.id, trimmed);
  };

  const setLoopPoints = (a: number, b: number) => {
    setTooShort(null);
    setPointA(a);
    setPointB(b);
    persist({ loop: { kind: 'time', startSec: a, endSec: b } });
  };

  const stopCountIn = () => {
    if (!countInRunningRef.current) return;
    setCount(null);
    countInRunningRef.current = false;
    countInUnsubRef.current?.();
    countInUnsubRef.current = null;
    engineRef.current.stop();
  };

  /** The practice log follows the video itself, however it was started or stopped. */
  const log = (on: boolean) => {
    setSounding(on);
    if (logged.current === on) return;
    logged.current = on;
    onTransportRef.current?.(on ? 'play' : 'stop', { kind: 'song', songId: currentRef.current.id });
  };

  const showPlaying = (on: boolean) => {
    window.clearTimeout(startTimer.current);
    playingRef.current = on;
    setPlaying(on);
  };

  useEffect(() => {
    void libraryRef.current.touch(currentRef.current.id);
  }, []);

  useEffect(() => {
    let cancelled = false;

    const el = videoSlotRef.current;
    if (!el) return;

    const splitPlayer = splitRef.current ? splitRef.current.open(el) : null;
    const video: VideoPlayer = splitPlayer ?? playersRef.current.video(el, currentRef.current.youtubeId ?? '');
    videoRef.current = video;
    splitPlayerRef.current = splitPlayer;

    let lostReported = false;
    const handleState = (next: SplitState) => {
      if (cancelled) return;
      setSplitState(next);
      if (next.lost && !lostReported) {
        setSelection(null);
        lostReported = true;
        splitRef.current?.onLost(next.lost);
      }
    };

    let offState: (() => void) | undefined;
    let offLoopPass: (() => void) | undefined;
    if (splitPlayer) {
      if (attempt > 0) splitPlayer.setDrums(drumsRef.current);
      applyMix(splitPlayer, currentRef.current.mix ?? DEFAULT_MIX, splitHasBeats(splitRef.current));
      splitPlayer.setDouble(Boolean(currentRef.current.doubleBeats));
      handleState(splitPlayer.state());
      offState = splitPlayer.onState(handleState);
      offLoopPass = splitPlayer.onLoopPass(() => {
        if (!hearing.current) loopStateRef.current.onPass();
      });
    } else {
      setSplitState(null);
    }

    const offPlaying = video.onPlaying((p) => {
      if (countInRunningRef.current || hearing.current) return;
      if (p) {
        resuming.current = false;
        setStalled(false);
      } else if (resuming.current) return;
      showPlaying(p);
      log(p);
    });

    const offEnded = video.onEnded?.(() => {
      if (hearing.current) {
        setSelection(null);
        return;
      }
      const { loopOn: active, pointA: a, pointB: b, countInOn: countIn } = loopStateRef.current;
      if (!active || a === null || b === null || countInRunningRef.current) return;
      // YouTube rounds the length up, so a loop to the end is over when the video is.
      resuming.current = true;
      const playerOwnsLoop = splitPlayerRef.current !== null && !(countIn && canCountInRef.current);
      backToA.current(playerOwnsLoop ? false : lap.current.fromA);
      if (!countInRunningRef.current) video.play();
    });

    const fail = () => {
      if (cancelled) return;
      setSelection(null);
      stopCountIn();
      setUnavailable(true);
      showPlaying(false);
      log(false);
    };
    const offError = video.onError?.(fail);
    // While a correction is being heard, its speed is not the song's.
    const offRate = video.onRate?.((r) => {
      if (!cancelled && !hearing.current) setSaid(Math.round(r * 100));
    });

    video.ready.then(() => {
      if (cancelled) return;
      if (video.rate && video.onRate) setSaid(Math.round(video.rate() * 100));
      setReady(true);
    }, fail);

    return () => {
      cancelled = true;
      offPlaying();
      offEnded?.();
      offError?.();
      offRate?.();
      offLoopPass?.();
      offState?.();
      stopCountIn();
      window.clearTimeout(startTimer.current);
      if (playingRef.current) video.pause();
      playingRef.current = false;
      log(false);
      video.destroy();
      requested.current = null;
      videoRef.current = null;
      splitPlayerRef.current = null;
    };
  }, [attempt, hasSplit]);

  const splitLoop = useMemo(() =>
    loopOn && pointA !== null && pointB !== null && !(countInOn && canCountIn) ? { a: pointA, b: pointB } : null,
  [loopOn, pointA, pointB, countInOn, canCountIn]);
  useEffect(() => {
    if (!hearing.current) splitPlayerRef.current?.setLoop(splitLoop);
  }, [attempt, hasSplit, splitLoop]);

  const splitLoopRef = useRef(splitLoop);
  splitLoopRef.current = splitLoop;
  const preview = editing?.hearing ? tools?.sheet?.bars[editing.bar] : null;
  const beat = editing?.hearing === 'beat' ? editing.beat : undefined;
  const from = beat === undefined ? preview?.from : preview?.beats[beat].t;
  const to = beat === undefined ? preview?.to : preview?.beats[beat + 1]?.t ?? preview?.to;
  const listening = Boolean(preview);
  const onlyDrums = editing?.onlyDrums;
  const rate = listening ? editing?.rate : undefined;

  // Borrow the player once across range, speed and mix changes. Layout cleanup
  // also runs on Back, before destruction or the picture resuming.
  useLayoutEffect(() => {
    const player = splitPlayerRef.current;
    if (!player || !listening) return;
    const position = player.time();
    const mix = currentRef.current.mix ?? DEFAULT_MIX;
    hearing.current = true;
    player.setDrums(true);
    return () => {
      player.pause();
      player.setLoop(splitLoopRef.current);
      player.setRate(sentRef.current / 100);
      player.setDrums(drumsRef.current);
      applyMix(player, mix, splitHasBeats(splitRef.current));
      player.seek(position);
      hearing.current = false;
    };
  }, [listening]);

  useLayoutEffect(() => {
    const player = splitPlayerRef.current;
    if (!player || !listening) return;
    const mix = currentRef.current.mix ?? DEFAULT_MIX;
    const levels = onlyDrums
      ? { drums: mix.levels.drums || 100, vocals: 0, bass: 0, guitar: 0, piano: 0, other: 0 }
      : mix.levels.drums === 0 ? { ...mix.levels, drums: 100 } : mix.levels;
    applyMix(player, { ...mix, levels }, !onlyDrums && splitHasBeats(splitRef.current));
  }, [listening, onlyDrums]);

  useLayoutEffect(() => {
    if (rate !== undefined) splitPlayerRef.current?.setRate(rate);
  }, [rate]);

  useLayoutEffect(() => {
    const player = splitPlayerRef.current;
    if (!player || from === undefined || to === undefined) return;
    // A rapid seek can be debounced. Play from paused flushes it in this tap.
    player.pause();
    const a = from + beatShift;
    player.setLoop({ a, b: to + beatShift });
    player.seek(a);
    player.play();
  }, [from, to, beatShift]);

  useEffect(() => {
    const video = videoRef.current;
    if (!ready || !video || hearing.current) return;
    video.setRate(sent / 100);
    // Only a step of 5 can be refused: a stored 72 playing as 70 is YouTube rounding down.
    // Its own speeds are never refused. A video that has not started yet may only be answering late.
    if (!sounding || listed || !video.rate || sent % 5 !== 0 || YOUTUBE_RATES.includes(sent / 100)) return;
    const timer = window.setTimeout(() => {
      if (hearing.current || Math.round((video.rate?.() ?? sent / 100) * 100) === sent) return;
      setListed(true);
      // A speed just chosen is kept as it really plays; a stored one nobody touched stays as it is.
      if (chosenSpeed.current === sent && currentRef.current.lastPercent === sent) {
        persist({ lastPercent: snapSpeed(sent, 'listed') });
      }
    }, REFUSE_SPEED_MS);
    return () => window.clearTimeout(timer);
  }, [ready, sent, listed, sounding]);

  const countInSettings = (bpm: number): MetronomeSettings => ({
    ...DEFAULT_SETTINGS,
    bpm: Math.round(bpm * effectiveRateRef.current),
    meter: { beatsPerBar: 4, denominator: 4, beatUnit: 'quarter' },
    subdivision: 1,
    countInBars: 0,
    automator: { speedUp: null, gap: null },
  });

  useEffect(() => {
    if (countInRunningRef.current) engineRef.current.update(countInSettings(countInBpmRef.current));
  }, [effectiveRate]);

  const speedUse = useSpeedUse(kv, {
    playing: sounding && count === null && live === null && !splitState?.waiting && !splitState?.blocked,
    percent: shown,
    counts: !activeTrainer && !listening,
  });

  const loopStateRef = useRef({
    loopOn,
    pointA,
    pointB,
    countInOn,
    onPass: trainer.onPass,
  });
  loopStateRef.current = {
    loopOn,
    pointA,
    pointB,
    countInOn,
    onPass: trainer.onPass,
  };

  // Another loop starts its own count, and the part of it already heard is not a pass.
  const resetTrainer = trainer.reset;
  useEffect(() => {
    lap.current = { last: null, fromA: false, backAt: -Infinity };
    series.current = null;
    resetTrainer();
  }, [pointA, pointB, resetTrainer]);

  /** Sends the video to A. Only a time through that was really played is a pass, and only a pass counts in. */
  const backToA = useRef<(played: boolean) => void>(() => undefined);
  backToA.current = (played) => {
    const { pointA: a, countInOn: countIn, onPass } = loopStateRef.current;
    const video = videoRef.current;
    if (!video || a === null) return;
    lap.current = { last: null, fromA: false, backAt: performance.now() };
    requested.current = null;
    if (played) onPass();
    const countInBaseBpm = followingRef.current
      ? (tempoAtRef.current(a) ?? currentFeltBpmRef.current)
      : currentRef.current.bpm;
    if (played && countIn && countInBaseBpm !== null) {
      stopCountIn();
      countInRunningRef.current = true;
      // In this order: an ended video would start again on the jump.
      ask(video, a);
      video.pause();
      const unsub = engineRef.current.onEvent((e) => {
        if (e.bar < 1) setCount(e.pulse + 1);
        else {
          setCount(null);
          countInRunningRef.current = false;
          countInUnsubRef.current = null;
          unsub();
          engineRef.current.stop();
          videoRef.current?.play();
        }
      });
      countInUnsubRef.current = unsub;
      countInBpmRef.current = countInBaseBpm;
      void engineRef.current.start(countInSettings(countInBaseBpm));
    } else {
      ask(video, a);
    }
  };

  /** Whether playing on from `from`, since `at`, explains that the video is at `time`. */
  const playedTo = (time: number, from: number, at: number) =>
    time >= from - PLAY_SLACK_SEC &&
    time <= from + ((performance.now() - at) / 1000) * effectiveRateRef.current + PLAY_SLACK_SEC;

  const inLoop = (time: number) => {
    const { loopOn: active, pointA: a, pointB: b } = loopStateRef.current;
    return active && a !== null && b !== null && time >= a - SEEK_SLACK_SEC && time < b;
  };

  /** The video was moved, and not by us or by playing. */
  const movedByYoutube = (time: number, from: number, at: number) => {
    if (playedTo(time, from, at)) return false;
    const ours = asked.current;
    // Outside the loop there is no excuse: we never send it there.
    const { loopOn: active } = loopStateRef.current;
    if (active && !inLoop(time)) return true;
    return !(performance.now() - ours.at < ARRIVE_MS && playedTo(time, ours.time, ours.at));
  };

  /** Two taps or more moved the video: it is put right by them, not by the loop check. */
  const skipUnderWay = () => {
    const taps = series.current;
    const video = videoRef.current;
    if (!taps || !video || !taps.inside || performance.now() - taps.last > SKIPPED_MS) return false;
    return taps.skipped || (taps.count > 1 && movedByYoutube(video.time() || 0, taps.from, taps.at));
  };

  useEffect(() => {
    const id = setInterval(() => {
      const { loopOn: active, pointA: a, pointB: b, countInOn: countIn } = loopStateRef.current;
      const video = videoRef.current;
      const seen = lap.current;
      if (!video || !playingRef.current || previewing.current || hearing.current || countInRunningRef.current) {
        seen.last = null;
        return;
      }
      if (!active || a === null || b === null) return;
      if (skipUnderWay()) {
        seen.last = null;
        return;
      }
      const now = readTime(video);
      const playerOwnsLoop = splitPlayerRef.current !== null && !(countIn && canCountInRef.current);
      if (playerOwnsLoop) {
        if (now < b) {
          seen.backAt = -Infinity;
          return;
        }
        if (performance.now() - seen.backAt < SEEK_WAIT_MS) return;
        backToA.current(false);
        return;
      }
      const jumped = seen.last === null || now < seen.last || now - seen.last > MAX_STEP_SEC;
      // A time through counts from A: where a jump lands, or as the video plays across it.
      if (jumped) seen.fromA = Math.abs(now - a) < 1;
      else if (seen.last !== null && seen.last < a && now >= a) seen.fromA = true;
      seen.last = now;
      if (now < b) {
        seen.backAt = -Infinity;
        return;
      }
      if (performance.now() - seen.backAt < SEEK_WAIT_MS) return;
      backToA.current(!jumped && seen.fromA);
    }, pollMs);

    return () => clearInterval(id);
  }, [pollMs]);

  /**
   * The song's own clock has moved, and does not stand while YouTube says it plays: so no advert is on,
   * and our layer and Play may lie over the picture.
   */
  const [clockMoves, setClockMoves] = useState(false);
  const moved = useRef({ time: 0, at: 0 });
  useEffect(() => {
    seekUntil.current = 0;
    setClockMoves(false);
  }, [attempt, hasSplit]);

  // The playhead follows the video at the same rate the loop checks it.
  useEffect(() => {
    const id = setInterval(() => {
      const video = videoRef.current;
      if (!video) return;
      const own = video.time() || 0;
      const last = moved.current;
      const now = performance.now();
      if (!logged.current) moved.current = { time: own, at: now };
      else if (own !== last.time) {
        // Only playing on counts: a jump shows nothing about what is on the screen.
        const landing = seekUntil.current > 0 && own === asked.current.time;
        if (!landing && own > last.time && own - last.time <= MAX_STEP_SEC) {
          seekUntil.current = 0;
          setClockMoves(true);
        }
        moved.current = { time: own, at: now };
      } else if (now - last.at >= STANDS_MS && now >= seekUntil.current) setClockMoves(false);
      const time = roundTenth(readTime(video));
      const duration = Math.floor(video.duration() || 0);
      setClock((c) => (c.time === time && c.duration === duration ? c : { time, duration }));
    }, pollMs);
    return () => clearInterval(id);
  }, [pollMs]);

  const sendTo = (time: number) => {
    requested.current = { time, at: performance.now() };
    setClock((c) => ({ ...c, time: roundTenth(time) }));
    ask(videoRef.current, time);
  };

  /** A place the person chose: no tap before it has a say about it. */
  const seek = (time: number) => {
    series.current = null;
    sendTo(time);
  };

  const skip = (by: number) => {
    sectionChoiceRef.current?.endChoice(false);
    const video = videoRef.current;
    if (!video || !clock.duration) return;
    const counting = countInRunningRef.current;
    const bounds = loopOn && pointA !== null && pointB !== null ? { a: pointA, b: pointB } : null;
    const from = counting && bounds ? bounds.a : readTime(video);
    stopCountIn();
    seek(skipTarget(from, by, clock.duration, bounds));
    if (counting) video.play();
  };

  /** YouTube's double tap moved the video: a loop stays on, as with our own. */
  const youtubeSkipped = useRef<(time: number) => void>(() => undefined);
  youtubeSkipped.current = (time) => {
    const taps = series.current;
    if (!taps) return;
    requested.current = null;
    tapRef.current?.skipped(time > taps.from ? 1 : -1);
    const counting = countInRunningRef.current;
    stopCountIn();
    if (taps.inside && pointA !== null && !inLoop(time)) sendTo(pointA);
    if (counting) videoRef.current?.play();
  };

  /** YouTube may jump again after we have asked for A: the place counts, until it stays in the loop. */
  const putRight = useRef<(time: number) => void>(() => undefined);
  putRight.current = (time) => {
    const now = performance.now();
    const taps = series.current;
    if (!taps?.inside || pointA === null || !loopOn || inLoop(time)) return;
    if (now - taps.last >= SETTLE_MS && now - asked.current.at >= ASK_AGAIN_MS) sendTo(pointA);
  };

  useEffect(() => {
    const video = videoRef.current;
    if (!filling || showingSheet || !video?.onTap) return;
    // A split song's place is the sound's: a skip in its silent picture is put back by the split player,
    // and there is nothing here to correct.
    if (hasSplit) return video.onTap(() => tapRef.current?.tap());
    const off = video.onTap(() => {
      const now = performance.now();
      const before = series.current;
      if (before && now - before.last < MORE_MS) {
        before.last = now;
        before.count += 1;
      } else {
        const from = readTime(video);
        // A skip still being put right goes on being put right.
        const owed = Boolean(before?.skipped && now - before.last < SKIPPED_MS);
        series.current = {
          at: now,
          last: now,
          count: 1,
          from,
          inside: owed ? Boolean(before?.inside) : inLoop(from),
          skipped: owed,
          until: 0,
        };
      }
      tapRef.current?.tap();
    });
    let last: number | null = null;
    const id = setInterval(() => {
      const time = video.time() || 0;
      // With only one tap noticed, a long jump is the only sign of a skip.
      const jumped = last !== null && Math.abs(time - last) > SKIPPED_SEC;
      last = time;
      const taps = series.current;
      const now = performance.now();
      if (!taps || now > Math.max(taps.last + SKIPPED_MS, taps.until)) return;
      if (taps.skipped) {
        if (time === asked.current.time) taps.until = Math.min(now + ASK_AGAIN_MS, taps.last + LATE_MS);
        return putRight.current(time);
      }
      if ((taps.count < 2 && !jumped) || !movedByYoutube(time, taps.from, taps.at)) return;
      taps.skipped = true;
      youtubeSkipped.current(time);
    }, pollMs);
    return () => {
      off();
      clearInterval(id);
    };
  }, [filling, showingSheet, attempt, hasSplit, pollMs]);

  const jump = (time: number) => {
    sectionChoiceRef.current?.endChoice(false);
    if (pointA !== null && pointB !== null && (time < pointA || time >= pointB)) setLoopOn(false);
    seek(time);
  };

  const handleBracketChange = (a: number, b: number) => {
    sectionChoiceRef.current?.endChoice(false);
    const range = normalizeRange({ kind: 'time', startSec: a, endSec: b }, { durationSec: clock.duration });
    if (range.kind !== 'time') return;
    setLoopPoints(range.startSec, range.endSec);
    setLoopOn(true);
  };

  /** Puts one edge at the current time. A mark past the other edge swaps them; B completes the loop. */
  const handleMark = (edge: 'a' | 'b') => {
    sectionChoiceRef.current?.endChoice(false);
    const video = videoRef.current;
    // Keep the displayed target during a seek. Otherwise sample at the tap, between clock ticks.
    const t = requested.current || !video ? clock.time : roundTenth(readTime(video));
    const other = edge === 'a' ? pointB : (pointA ?? 0);
    if (other === null) {
      setPointA(t);
      return;
    }
    if (Math.abs(t - other) < MIN_LOOP_SEC) return setTooShort(true);
    setLoopPoints(Math.min(t, other), Math.max(t, other));
    if (edge === 'b') setLoopOn(true);
  };

  const handleDoubleBeats = (on: boolean) => {
    splitPlayerRef.current?.setDouble(on);
    persist({ doubleBeats: on });
  };

  const commitBpm = () => {
    const trimmed = bpmInput.trim();
    if (trimmed === '') {
      if (baseBpm === null) return;
      const shown = currentFeltBpm ?? baseBpm;
      setBpmInput(String(shown));
      if (currentRef.current.bpm !== baseBpm) {
        persist({ bpm: baseBpm });
      }
      return;
    }
    const n = Number(trimmed);
    if (!Number.isFinite(n)) return;
    const rounded = Math.round(n);
    if (rounded < MIN_BPM || rounded > MAX_BPM) return;
    setBpmInput(String(rounded));
    if (following && rounded === currentFeltBpm) return;
    // Typing the BPM as it is felt takes the doubling back.
    if (rounded === baseBpm && currentRef.current.doubleBeats) handleDoubleBeats(false);
    if (rounded !== currentRef.current.bpm) {
      persist({ bpm: rounded });
    }
  };

  const togglePlay = () => {
    sectionChoiceRef.current?.endChoice(false);
    const video = videoRef.current;
    if (!video || unavailable || !ready) return;
    setStalled(false);
    if (playingRef.current) {
      stopCountIn();
      resuming.current = false;
      showPlaying(false);
      video.pause();
      log(false);
    } else {
      showPlaying(true);
      if (!splitPlayerRef.current) {
        startTimer.current = window.setTimeout(() => {
          if (logged.current) return;
          video.pause();
          showPlaying(false);
          setStalled(true);
        }, START_TIMEOUT_MS);
      }
      video.play();
    }
  };

  const chooseSpeed = (percent: number) => {
    sectionChoiceRef.current?.endChoice(false);
    setLive(null);
    // With only the marks, a quick speed chosen before the refusal plays the nearest one: that is what is kept.
    const kept = listed ? snapSpeed(percent, steps) : percent;
    chosenSpeed.current = kept;
    persist({ lastPercent: kept });
    // Nothing changes for the effect, but YouTube may be playing another speed than the one asked for.
    if (kept === sentRef.current && !hearing.current) videoRef.current?.setRate(kept / 100);
  };

  const nudgeRate = (delta: number) => {
    // The loop trainer sets the speed itself while it is on.
    // At an end of the track or beyond it, the pad that way is off, and so is the arrow.
    if (!ready || activeTrainer || (delta > 0 ? shown >= SPEED_MAX : shown <= SPEED_MIN)) return;
    sectionChoiceRef.current?.endChoice(false);
    const next = nextSpeed(shown, delta > 0 ? 1 : -1, steps);
    if (next !== shown) chooseSpeed(next);
  };

  const correct = () => {
    sectionChoiceRef.current?.endChoice(false);
    const sheet = tools?.sheet;
    const player = splitPlayerRef.current;
    if (!sheet || !player) return;
    const t = player.time() - beatShift;
    const index = sheet.bars.findIndex(item => item.to > t);
    const bar = index < 0 ? sheet.bars.length - 1 : index;
    const beats = sheet.bars[bar].beats;
    const next = beats.findIndex(item => item.t > t);
    const beat = next < 0 ? beats.length - 1 : Math.max(0, next - 1);
    stopCountIn();
    resuming.current = false;
    player.pause();
    showPlaying(false);
    log(false);
    setSelection({ bar, beat, hearing: null, songRate: effectiveRate, rate: effectiveRate, onlyDrums: false });
  };

  // Tapped along with the video, so the song's own tempo is the tapped one at full speed.
  const { tap: tapTempo, taps } = useTaps((tapped) => {
    const bpm = Math.min(MAX_BPM, Math.max(MIN_BPM, Math.round(tapped / effectiveRateRef.current)));
    setBpmInput(String(bpm));
    persist({ bpm });
  });
  const tap = () => {
    sectionChoiceRef.current?.endChoice(false);
    tapTempo();
  };

  useKeyboardTransport({
    toggle: togglePlay,
    nudge: nudgeRate,
    tap,
  });

  const handleLoop = (on: boolean) => {
    sectionChoiceRef.current?.endChoice(false);
    series.current = null;
    setLoopOn(on);
    const time = videoRef.current?.time() ?? 0;
    // From outside, the loop would only start once the song happens to reach it.
    if (on && pointA !== null && pointB !== null && (time < pointA || time >= pointB)) seek(pointA);
  };

  const clearLoop = () => {
    sectionChoiceRef.current?.endChoice(false);
    if (countInRunningRef.current) {
      stopCountIn();
      videoRef.current?.play();
    }
    setLoopOn(false);
    setPointA(null);
    setPointB(null);
    persist({ loop: null });
  };

  const undoLoop = ({ start, end, on }: LoopWas) => {
    setLoopPoints(start, end);
    setLoopOn(on);
    const time = videoRef.current?.time() ?? 0;
    if (on && (time < start || time >= end)) seek(start);
  };

  const handleRemoveLoop = () => {
    clearLoop();
    screenRef.current?.querySelector<HTMLButtonElement>('.dock-play')?.focus();
  };

  const loopFrom = (from: number, to: number) => {
    const a = roundTenth(from);
    const b = roundTenth(to);
    const start = Math.min(a, b);
    const end = Math.max(a, b);
    setLoopPoints(start, end);
    setLoopOn(true);
    seek(start);
  };

  const handleLoopSection = (section: Section) => {
    if (section.range.kind === 'time') loopFrom(section.range.startSec, section.range.endSec);
  };

  const setLoopPointsRef = useRef(setLoopPoints);
  setLoopPointsRef.current = setLoopPoints;
  const stopCountInRef = useRef(stopCountIn);
  stopCountInRef.current = stopCountIn;
  const showPlayingRef = useRef(showPlaying);
  showPlayingRef.current = showPlaying;

  // Keeps one identity per `finding` so the open part editor does not restart its polling timer.
  const sheetFinding = useMemo<FoundFinding | undefined>(() => {
    if (!finding) return undefined;
    return {
      tools: finding,
      time() {
        return (videoRef.current?.time() ?? 0) - shiftRef.current;
      },
      onHear(at: number) {
        sectionChoiceRef.current?.endChoice(false);
        const video = videoRef.current;
        if (!video || unavailableRef.current || !readyRef.current) return;
        const target = Math.max(0, at + shiftRef.current);
        // A loop elsewhere would jump back before the new start, 2 s from here, is heard.
        const { pointA: a, pointB: b } = loopStateRef.current;
        if (a !== null && b !== null && (target < a || target + 2 >= b)) setLoopOn(false);
        stopCountInRef.current();
        setStalled(false);
        if (!playingRef.current) {
          showPlayingRef.current(true);
          if (!splitPlayerRef.current) {
            startTimer.current = window.setTimeout(() => {
              if (logged.current) return;
              video.pause();
              showPlayingRef.current(false);
              setStalled(true);
            }, START_TIMEOUT_MS);
          }
        }
        series.current = null;
        ask(video, target);
        video.play();
      },
      onLoop(start: number, end: number) {
        const shift = shiftRef.current;
        const a = roundTenth(Math.max(0, start + shift));
        const b = roundTenth(Math.max(0, end + shift));
        const loopStart = Math.min(a, b);
        const loopEnd = Math.max(a, b);
        if (loopEnd <= loopStart) return;
        setLoopPointsRef.current(loopStart, loopEnd);
        setLoopOn(true);
        series.current = null;
        ask(videoRef.current, loopStart);
      },
    };
  }, [finding]);

  const closeSectionsForSheet = () => {
    restoreSectionsFocusRef.current = false;
    setSectionsOpen(false);
  };

  const handleSectionsClose = () => {
    restoreSectionsFocusRef.current = true;
    setSectionsOpen(false);
  };

  const handleTrainerChange = (t: LoopTrainer | null) => {
    persist({ trainer: t });
    if (t && !current.trainer && pointA !== null && pointB !== null) setLoopOn(true);
  };

  const handleDrums = (on: boolean) => {
    sectionChoiceRef.current?.endChoice(false);
    setDrums(on);
    splitPlayerRef.current?.setDrums(on);
    splitRef.current?.onDrums(on);
  };

  const lastClickLevelRef = useRef(
    (current.mix?.clickLevel ?? DEFAULT_MIX.clickLevel) > 0
      ? (current.mix?.clickLevel ?? DEFAULT_MIX.clickLevel)
      : DEFAULT_MIX.clickLevel,
  );
  if ((current.mix?.clickLevel ?? 0) > 0) {
    lastClickLevelRef.current = current.mix!.clickLevel;
  }

  const handleClickTrack = (on: boolean) => {
    sectionChoiceRef.current?.endChoice(false);
    const prev = currentRef.current.mix ?? DEFAULT_MIX;
    const clickLevel = on && !(prev.clickLevel > 0) ? lastClickLevelRef.current : prev.clickLevel;
    const next: SongMix = { ...prev, click: on, clickLevel };
    splitPlayerRef.current?.setClick(on ? clickLevel : 0);
    persist({ mix: next });
  };

  const handleClickVolumePreview = (level: number) => {
    const clamped = Math.min(100, Math.max(0, Math.round(level)));
    splitPlayerRef.current?.setClick(clamped);
  };

  const handleClickVolumeCommit = (level: number) => {
    const clamped = Math.min(100, Math.max(0, Math.round(level)));
    const prev = currentRef.current.mix ?? DEFAULT_MIX;
    if (clamped > 0) {
      lastClickLevelRef.current = clamped;
      splitPlayerRef.current?.setClick(clamped);
      persist({ mix: { ...prev, click: true, clickLevel: clamped } });
    } else {
      const keepLevel = prev.clickLevel > 0 ? prev.clickLevel : lastClickLevelRef.current;
      splitPlayerRef.current?.setClick(0);
      persist({ mix: { ...prev, click: false, clickLevel: keepLevel } });
    }
  };

  const handleMixPreview = (next: SongMix) => {
    previewingMixRef.current = true;
    const sp = splitPlayerRef.current;
    if (sp) applyMix(sp, next, splitHasBeats(splitRef.current));
  };

  const handleMixChange = (next: SongMix) => {
    previewingMixRef.current = false;
    const sp = splitPlayerRef.current;
    if (sp) applyMix(sp, next, splitHasBeats(splitRef.current));
    persist({ mix: next });
  };

  const handleSoundsClose = () => {
    setSoundsOpen(false);
    if (previewingMixRef.current) {
      previewingMixRef.current = false;
      const sp = splitPlayerRef.current;
      if (sp) applyMix(sp, currentRef.current.mix ?? DEFAULT_MIX, splitHasBeats(splitRef.current));
    }
  };

  const renderSplitNotice = (): ReactNode => {
    if (!split || !splitState) return null;
    if (splitState.blocked) {
      return (
        <div className="stem-note" role="status">
          <p>Your browser held back the sound. Press Play again.</p>
          <div />
        </div>
      );
    }
    if (splitState.waiting === 'picture') {
      return (
        <div className="stem-note" role="status">
          <p>Waiting for the video…</p>
          <div>
            {splitState.long && (
              <button
                type="button"
                className="text-button"
                onClick={() => splitPlayerRef.current?.playWithoutPicture()}
              >
                Start without the video
              </button>
            )}
          </div>
        </div>
      );
    }
    if (splitState.waiting === 'sound') {
      if (splitState.long) {
        return (
          <div className="stem-note" role="status">
            <p>The sound isn&apos;t coming through. The song goes on by itself when it does.</p>
            <div>
              <button type="button" className="text-button" onClick={() => splitRef.current?.onNormal()}>
                Play the normal video
              </button>
              <button type="button" className="text-button" onClick={() => splitRef.current?.onEnterCode()}>
                Enter a code
              </button>
            </div>
          </div>
        );
      }
      return (
        <div className="stem-note" role="status">
          <p>Loading the sound…</p>
          <div />
        </div>
      );
    }
    if (splitState.soundOnly) {
      return (
        <div className="stem-note" role="status">
          <p>This video can&apos;t play here, so you only hear the song.</p>
          <div />
        </div>
      );
    }
    return null;
  };

  const foundParts = useMemo(
    () => (showingSheet ? visibleFoundParts(found, clock.duration) : []),
    [showingSheet, found, clock.duration],
  );
  /** The found section at a video time, for the sheet's position line. */
  const sectionNameAt = (time: number) =>
    foundParts.find((p) => time >= p.videoStart && (p.isLast ? time <= p.videoEnd : time < p.videoEnd))?.title;
  const allSections = useMemo(
    () => fillSections(found, current.sections, clock.duration),
    [found, current.sections, clock.duration],
  );
  const rows = filling ? allSections : [];

  const abReady = pointA !== null && pointB !== null;
  const setRange: LoopRange | null = abReady ? { kind: 'time', startSec: pointA, endSec: pointB } : null;
  const currentRange = loopOn ? setRange : null;
  const shownA = draft?.a ?? pointA;
  const shownB = draft?.b ?? pointB;

  const sectionChoice = useSectionChoice({
    rows: allSections,
    loop: abReady ? { start: pointA, end: pointB, on: loopOn } : null,
    getPlayhead: () => (videoRef.current ? readTime(videoRef.current) : clock.time),
    onApplyLoop: (start, end, seekTarget) => {
      const a = roundTenth(Math.min(start, end));
      const b = roundTenth(Math.max(start, end));
      setLoopPoints(a, b);
      setLoopOn(true);
      if (seekTarget !== null) seek(roundTenth(seekTarget));
    },
  });
  const sectionChoiceRef = useRef(sectionChoice);
  sectionChoiceRef.current = sectionChoice;

  useEffect(() => {
    sectionChoiceRef.current.endChoice(false);
  }, [filling, speedOpen, optionsOpen, sectionsOpen, soundsOpen, allSettingsOpen, showingSheet]);

  useEffect(() => {
    if (trackHeld) sectionChoiceRef.current.endChoice(false);
  }, [trackHeld]);

  const activeLoopName = useMemo(
    () => (shownA !== null && shownB !== null ? loopName({ start: shownA, end: shownB }, allSections) : null),
    [shownA, shownB, allSections],
  );
  const runNameText = activeLoopName && !activeLoopName.one ? activeLoopName.text : null;
  const stageWidth =
    typeof window !== 'undefined' ? (fill.turned ? window.innerHeight : window.innerWidth) : 0;
  const fillLoopLabel =
    ready && !unavailable
      ? loopButtonWords(pointA, pointB, draft, {
          sections: allSections,
          stageWidth,
          hasExtraToggle: Boolean(split),
        })
      : null;
  const trackEnds =
    clock.duration > 0 ? { now: formatTime(clock.time), total: formatTime(clock.duration) } : { now: '', total: '' };
  const chapterMarks = useMemo(() => chapterNotchTimes(found, clock.duration), [found, clock.duration]);
  const mix = current.mix ?? DEFAULT_MIX;
  const hasBeats = splitHasBeats(split);
  const clickOn = mix.click && mix.clickLevel > 0;
  const headBaseBpm = following ? (tempoAt(clock.time) ?? currentFeltBpm) : current.bpm;

  const markLoop = loopOn && pointA !== null && pointB !== null ? { start: pointA, end: pointB } : null;
  // Pressed again, the mark of the running loop lets the song go on.
  const handleSectionMark = (start: number, end: number, on: boolean) => (on ? setLoopOn(false) : loopFrom(start, end));

  const removeLoopIcon = (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );

  const splitNotice = renderSplitNotice();
  const viewButton = canShowSheet && (
    <ViewButton sheet={showingSheet} filling={filling} onSwitch={switchView} />
  );
  const hasNotice = Boolean(note || splitNotice || sound.blocked || stalled || tooShort);
  const noticeContent = hasNotice ? (
    <>
      {note}
      {splitNotice}
      <SoundBanner blocked={sound.blocked} onResume={() => void sound.resume()} />
      {tooShort && <p role="status" className="deck-hint">{TOO_SHORT}</p>}
      {stalled && (
        <p role="alert" className="deck-hint">
          The video didn&apos;t start. Check your connection, then press Play again.
        </p>
      )}
    </>
  ) : null;

  const waiting = filling && !split && !showingSheet && (unavailable || !clockMoves);
  return (
    <main
      data-waiting={waiting || undefined}
      ref={screenRef}
      className="hud-screen song-screen"
      data-playing={playing}
      data-fill={filling ? 'true' : undefined}
      data-turned={fill.turned ? 'true' : undefined}
      data-docked={sectionsOpen ? 'true' : undefined}
      data-sheet={showingSheet ? 'true' : undefined}
      data-touch={filling ? touch : undefined}
      data-picture={filling && !showingSheet ? 'youtube' : undefined}
      data-correcting={editing ? 'true' : undefined}
    >
      <StatusLine />

      <header className="song-head">
        <button type="button" className="back-button" onClick={() => { setSelection(null); onBack(); }}>
          Back
        </button>
        <div className="song-id">
          <SongName title={current.title} onRename={handleRename} onOpenRename={sectionChoice.endChoice} />
          <p className="song-sub">
            {/* The hint stands where the loop's times will. */}
            {!ready && !unavailable && (
              <span role="status">{split ? 'Getting the song without drums…' : 'Loading video…'}</span>
            )}
            {ready && !abReady && !draft && !unavailable && <span>{pointA === null ? 'Tap or drag A to loop' : 'Now tap or drag B'}</span>}
            {shownA !== null && (
              <span className="in-readout">
                {runNameText ?? `A ${formatTime(shownA)} · B ${shownB !== null ? formatTime(shownB) : '–'}`}
              </span>
            )}
            {loopOn && <span className="in-readout">{`Pass ${trainer.pass + 1}`}</span>}
          </p>
        </div>
        {pointA !== null && count === null && !unavailable && (
          <button type="button" className="yt-clear-loop in-readout" aria-label="Remove loop" onClick={handleRemoveLoop}>
            {removeLoopIcon}
          </button>
        )}
        {count !== null && !showingSheet && (
          <p className="yt-head-count in-readout" aria-hidden="true">
            {count}
          </p>
        )}
        {canCorrect && (
          <button ref={correctButton} type="button" className="correct-open" onClick={correct}>
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="m3 13 10-10 4 4-10 10H3Z" />
            </svg>
            Correct
          </button>
        )}
        {!filling && viewButton}
        <button type="button" className="song-fill" aria-label="Fill screen" onClick={fill.enter}>
          <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false">
            <path d="M3 7V3H7M13 3H17V7M17 13V17H13M7 17H3V13" />
          </svg>
        </button>
        {headBaseBpm !== null && (
          <p className="song-bpm">
            <span className="song-bpm-value">{Math.round(headBaseBpm * effectiveRate)}</span>
            <span className="song-bpm-unit">BPM</span>
          </p>
        )}
      </header>

      <div className="stage yt-stage">
        {unavailable && !showingSheet && (
          <div className="stage-error">
            <p role="alert">This video can&apos;t play here. Check your connection, or that its owner allows it outside YouTube.</p>
            <button
              type="button"
              className="text-button"
              onClick={() => {
                setUnavailable(false);
                setReady(false);
                setSaid(null);
                setAttempt((n) => n + 1);
              }}
            >
              Try again
            </button>
          </div>
        )}
        <div className="yt-video-box" hidden={unavailable || showingSheet}>
          <div ref={videoSlotRef} className="yt-video-slot" />
        </div>
        {showingSheet && tools && players.sheet && (
          <SheetStage
            create={players.sheet}
            turned={fill.turned}
            tools={tools}
            editing={editing}
            onEdit={setSelection}
            onReady={setSheetReady}
            sectionAt={(t) => sectionNameAt(t + beatShift)}
            playing={playing && !countInRunningRef.current}
            count={count}
            anyway={anyway}
            onShow={() => setAnyway(true)}
            onVideo={switchView}
            time={() => (videoRef.current?.time() ?? 0) - beatShift}
            onTap={(t) => {
              if (!editing) return jump(Math.max(0, t + beatShift));
              const beat = tools.sheet?.bars[editing.bar].beats.findIndex(item => item.t === t);
              if (beat !== undefined && beat >= 0) setSelection({ ...editing, beat });
            }}
            loop={loopOn && abReady ? { a: pointA - beatShift, b: pointB - beatShift } : null}
          />
        )}
        {!unavailable && !showingSheet && (count !== null || shownA !== null) && (
          <div className="yt-readout">
            {count !== null ? (
              <p className="stage-count yt-count" aria-hidden="true">
                {count}
              </p>
            ) : (
              shownA !== null && (
                <>
                  {runNameText ? (
                    <span>{runNameText}</span>
                  ) : (
                    <>
                      <span>
                        <small>A</small>
                        {formatTime(shownA)}
                      </span>
                      <span>
                        <small>B</small>
                        {shownB !== null ? formatTime(shownB) : '–'}
                      </span>
                    </>
                  )}
                  {pointA !== null && (
                    <button type="button" className="yt-clear-loop" aria-label="Remove loop" onClick={handleRemoveLoop}>
                      {removeLoopIcon}
                    </button>
                  )}
                  {loopOn && (
                    <span>
                      <small>Pass</small>
                      {trainer.pass + 1}
                    </span>
                  )}
                </>
              )
            )}
          </div>
        )}
      </div>

      <section className="deck" aria-label="Loop">
        {!filling && sectionChoice.announcement && (
          <div className="visually-hidden" aria-live="polite" aria-atomic="true">
            <span key={sectionChoice.announcement.id}>{sectionChoice.announcement.text}</span>
          </div>
        )}
        {!filling && sectionChoice.undo && (
          <div className="deck-undo" role="status">
            <span>{sectionChoice.undo.text}</span>
            <button
              type="button"
              className="text-button"
              onClick={() => {
                const was = sectionChoice.undo!.was;
                sectionChoice.setUndo(null);
                undoLoop(was);
              }}
            >
              Undo
            </button>
          </div>
        )}
        <SectionStrip
          found={found}
          own={current.sections}
          time={clock.time}
          duration={clock.duration}
          loop={markLoop}
          choice={sectionChoice.choice}
          loopNameText={activeLoopName?.text ?? null}
          onChooseSection={sectionChoice.tapSection}
          onEndChoice={sectionChoice.endChoice}
          sheetOpen={anySheetOpen || filling}
          onLoop={handleSectionMark}
        >
          <LoopTrack borders={allSections}
            length={clock.duration}
            a={pointA}
            b={pointB}
            loopOn={loopOn}
            position={clock.time}
            ends={trackEnds}
            slim={filling}
            lit={lit}
            onHeld={setTrackHeld}
            turned={fill.turned}
            step={0.5}
            minGap={MIN_LOOP_SEC}
            marks={chapterMarks}
            describe={(_, v) => formatTime(v)}
            onChange={handleBracketChange}
            onDraft={setDraft}
            onSeek={jump}
            onPreview={(time) => {
              previewing.current = time !== null;
              // Avoid restarting YouTube buffering on every pointer event. Flush on release.
              if (time !== null) pendingSeek.current = time;
              const delay = 120 - (performance.now() - lastSeek.current);
              if (time === null || delay <= 0) {
                flushSeek();
                if (time === null) lastSeek.current = -Infinity;
              } else {
                window.clearTimeout(seekTimer.current);
                seekTimer.current = window.setTimeout(flushSeek, delay);
              }
            }}
            onMark={handleMark}
          />
        </SectionStrip>

        <SectionClean
          sections={current.sections}
          range={currentRange}
          percent={Math.round(effectiveRate * 100)}
          onChange={(sections) => {
            sectionChoiceRef.current.endChoice(false);
            persist({ sections });
          }}
        />

      </section>

      {filling ? (
        <FillBar
          touch={touch}
          tapRef={tapRef}
          waiting={waiting}
          turned={fill.turned}
          held={trackHeld}
          editing={draft !== null}
          onPick={setLit}
          onSkip={ready && !unavailable && clock.duration > 0 ? skip : undefined}
          playing={playing}
          onToggle={togglePlay}
          playDisabled={unavailable || !ready}
          loopOn={loopOn}
          loopDisabled={!abReady}
          onLoop={handleLoop}
          loopText={fillLoopLabel?.text}
          loopDescription={fillLoopLabel?.description}
          points={{ a: pointA, b: pointB }}
          onMark={ready && !unavailable && clock.duration > 0 ? handleMark : undefined}
          onUndoLoop={undoLoop}
          percent={Math.round(effectiveRate * 100)}
          onRemoveLoop={pointA !== null && !unavailable ? clearLoop : undefined}
          drums={drums}
          onDrums={split ? handleDrums : undefined}
          metronome={
            hasBeats && !sectionsOpen
              ? {
                  on: clickOn,
                  bpm: headBaseBpm !== null ? Math.round(headBaseBpm * effectiveRate) : null,
                  volume: mix.clickLevel,
                  onToggle: () => handleClickTrack(!clickOn),
                  onPreviewVolume: handleClickVolumePreview,
                  onCommitVolume: handleClickVolumeCommit,
                }
              : undefined
          }
          onExit={fill.exit}
          viewButton={viewButton}
          onSettings={() => {
            closeSectionsForSheet();
            setAllSettingsOpen(true);
          }}
          count={showingSheet ? null : count}
          notice={noticeContent}
          sections={rows}
          onAddSection={
            clock.duration > 0 && !sectionsOpen
              ? () => {
                  setAllSettingsOpen(false);
                  setSectionsOpen(true);
                }
              : undefined
          }
          time={clock.time}
          duration={clock.duration}
          loop={markLoop}
          onSection={handleSectionMark}
          choice={sectionChoice.choice}
          choiceTimerTick={sectionChoice.timerTick}
          choiceHolding={sectionChoice.holding}
          onChooseSection={sectionChoice.tapSection}
          onChooseSingle={sectionChoice.chooseSingle}
          onEndChoice={sectionChoice.endChoice}
          onChoiceActivity={sectionChoice.resetTimer}
          choiceUndo={sectionChoice.undo}
          onClearChoiceUndo={() => sectionChoice.setUndo(null)}
          choiceAnnouncement={sectionChoice.announcement}
          sheetOpen={anySheetOpen}
        />
      ) : (
        <SongBar
          playing={playing}
          onToggle={togglePlay}
          playDisabled={unavailable || !ready}
          loopOn={loopOn}
          loopDisabled={!abReady}
          onLoop={handleLoop}
          percent={Math.round(effectiveRate * 100)}
          onSpeed={() => {
            closeSectionsForSheet();
            setSpeedOpen(true);
          }}
          onOptions={() => {
            closeSectionsForSheet();
            setOptionsOpen(true);
          }}
          drums={split ? drums : undefined}
          onDrums={split ? handleDrums : undefined}
          click={hasBeats ? clickOn : undefined}
          onClickTrack={hasBeats ? handleClickTrack : undefined}
          onSounds={
            split
              ? () => {
                  closeSectionsForSheet();
                  setSoundsOpen(true);
                }
              : undefined
          }
          notice={noticeContent}
        />
      )}

      <Sheet open={filling && allSettingsOpen} title="All settings" onClose={() => setAllSettingsOpen(false)}>
        <div className="fill-settings">
          <button
            type="button"
            className="text-button fill-settings-item"
            aria-haspopup="dialog"
            onClick={() => {
              setAllSettingsOpen(false);
              setSpeedOpen(true);
            }}
          >
            <span>Speed and trainer</span>
            <span className="fill-settings-state" aria-hidden="true">{`${Math.round(effectiveRate * 100)} %`}</span>
          </button>
          {hasBeats && (
            <button
              type="button"
              className="text-button fill-settings-item"
              aria-pressed={clickOn}
              onClick={() => handleClickTrack(!clickOn)}
            >
              <span>Click</span>
              <span className="fill-settings-state" aria-hidden="true">{clickOn ? 'On' : 'Off'}</span>
            </button>
          )}
          {split && (
            <button
              type="button"
              className="text-button fill-settings-item"
              aria-haspopup="dialog"
              onClick={() => {
                setAllSettingsOpen(false);
                setSoundsOpen(true);
              }}
            >
              <span>Sounds</span>
            </button>
          )}
          <SectionsButton
            found={found}
            own={current.sections.length}
            onOpen={() => {
              setAllSettingsOpen(false);
              setSectionsOpen(true);
            }}
          />
          <button
            type="button"
            className="text-button fill-settings-item"
            aria-haspopup="dialog"
            onClick={() => {
              setAllSettingsOpen(false);
              setOptionsOpen(true);
            }}
          >
            <span>Song options</span>
          </button>
          {!split && !note && !current.stem && (
            <p className="deck-hint">
              {finding
                ? 'To switch the drums off, choose Take out the drums in the song list.'
                : 'The drums are part of this video and can\u2019t be switched off.'}
            </p>
          )}
        </div>
      </Sheet>

      <Sheet open={speedOpen} title="Speed" onClose={() => setSpeedOpen(false)}>
        <SpeedPanel
          steps={steps}
          now={shown}
          bpm={headBaseBpm}
          ready={ready && !unavailable}
          turned={fill.turned}
          quick={() => speedUse.quick(steps)}
          trainer={current.trainer}
          running={activeTrainer !== null}
          pass={trainer.pass}
          hint={listed ? LISTED_HINT : undefined}
          noLoop={!abReady}
          onSlide={setLive}
          onSpeed={chooseSpeed}
          onCancel={() => setLive(null)}
          onTrainer={handleTrainerChange}
        />
      </Sheet>

      <Sheet open={optionsOpen} title="Song options" onClose={() => setOptionsOpen(false)}>
        <section className="field">
          <label className="num">
            <span>Song BPM</span>
            <input
              type="number"
              inputMode="numeric"
              min={MIN_BPM}
              max={MAX_BPM}
              value={bpmInput}
              onChange={(e) => setBpmInput(e.target.value)}
              onBlur={commitBpm}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitBpm();
              }}
            />
          </label>
          {baseBpm !== null && (
            <p className="deck-hint">
              {following ? 'Follows the music.' : 'Fixed. Empty the field to follow the music.'}
            </p>
          )}
          {following && (
            <label className="check">
              <input
                type="checkbox"
                checked={Boolean(current.doubleBeats)}
                onChange={(e) => handleDoubleBeats(e.target.checked)}
              />
              <span>Count twice as fast</span>
            </label>
          )}
          <TapButton onTap={tap} taps={taps} />
          <label className="check">
            <input
              type="checkbox"
              disabled={!canCountIn}
              checked={countInOn}
              onChange={(e) => setCountInOn(e.target.checked)}
            />
            <span>Count-in</span>
          </label>
          {!canCountIn && <p className="deck-hint">Add the song&apos;s BPM to count in.</p>}
        </section>
        <section className="field song-options-links song-options-links--stack">
          {split && tools?.sheet && tools.canUndo && (
            <button type="button" className="text-button" onClick={() => {
              const player = splitPlayerRef.current;
              if (!player || !window.confirm("Go back to STEM's draft for the whole song? You can undo this.")) return;
              tools.say([{ say: 'draft', bar: [0, player.duration() - beatShift] }]);
              setOptionsOpen(false);
            }}>
              Back to STEM&apos;s draft
            </button>
          )}
          <SectionsButton
            found={found}
            own={current.sections.length}
            onOpen={() => {
              setOptionsOpen(false);
              setSectionsOpen(true);
            }}
          />
          {pointA !== null && (
            <button type="button" className="text-button" onClick={clearLoop}>
              Clear loop
            </button>
          )}
        </section>
      </Sheet>

      <div ref={dockedSlotRef} className="yt-sections-slot">
        <SectionsSheet
          open={sectionsOpen}
          docked
          song={current}
          currentRange={setRange}
          looping={loopOn}
          time={clock.time}
          exercises={exercises}
          onChange={(sections: Section[]) => persist({ sections })}
          onLoop={handleLoopSection}
          onChooseSection={sectionChoice.tapSection}
          onEndChoice={sectionChoice.endChoice}
          onOpenExercise={onOpenExercise}
          onClose={handleSectionsClose}
          finding={sheetFinding}
        />
      </div>

      {split && (
        <SoundsSheet
          open={soundsOpen}
          onClose={handleSoundsClose}
          mix={mix}
          drums={drums}
          hasBeats={hasBeats}
          onPreview={handleMixPreview}
          onChange={handleMixChange}
          onDrums={handleDrums}
        />
      )}
    </main>
  );
}
