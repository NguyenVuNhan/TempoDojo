import { useEffect, useMemo, useRef, useState } from 'react';
import type { Exercise } from '@tempodojo/core-ladder';
import type { PracticeSource } from '@tempodojo/core-practice';
import {
  nextSpeed,
  normalizeRange,
  SPEED_MAX,
  SPEED_MIN,
  trainerFor,
  type LoopRange,
  type LoopTrainer,
  type ScoreInfo,
  type Section,
  type Song,
} from '@tempodojo/core-songlab';
import { type NotationPlayer, type TrackInfo } from '@tempodojo/notation';
import type { KvRepository } from '@tempodojo/storage';
import { Sheet } from '@tempodojo/ui-kit';
import { TapButton } from '../hud/Dock';
import { LoopTrack } from '../hud/LoopTrack';
import { StatusLine } from '../hud/StatusLine';
import { useTaps } from '../hud/useTaps';
import { useKeyboardTransport } from '../platform/useKeyboardTransport';
import { useWakeLock } from '../platform/useWakeLock';
import { BarField } from './BarField';
import { SectionClean } from './SectionClean';
import { scoreLayout } from './score-layout';
import { SectionsSheet } from './SectionsSheet';
import { SongBar } from './SongBar';
import { SongName } from './SongName';
import { SpeedPanel } from './SpeedPanel';
import { TracksSheet } from './TracksSheet';
import type { PlayerFactories, SongLibrary } from './types';
import { useLoopTrainer } from './useLoopTrainer';
import { useSpeedUse } from './useSpeedUse';
import './song-player.css';

export interface GpPlayerScreenProps {
  song: Song;
  library: SongLibrary;
  players: PlayerFactories;
  exercises: Exercise[];
  onBack: () => void;
  onOpenExercise: (ex: Exercise) => void;
  onTransport?: (type: 'play' | 'stop', source: PracticeSource) => void;
  /** Where the use of speeds is remembered. */
  kv?: KvRepository;
}

/** The first loop, before one was chosen. */
const PHRASE_BARS = 4;

/** Track detail: a value for each quarter of a bar. */
const SLICES_PER_BAR = 4;

const LOAD_ERROR_MESSAGE =
  'This file could not be opened as a Guitar Pro or MusicXML score. Go back and add it again, or try another export of the song.';
/** The drum sounds are a large file; past this they are likely not coming. */
const SOUNDS_LATE_MS = 20_000;

/** Guitar Pro / MusicXML player screen with score cursor, bar loop, loop trainer, tracks, and sections. */
export function GpPlayerScreen({
  song,
  library,
  players,
  exercises,
  onBack,
  onOpenExercise,
  onTransport,
  kv,
}: GpPlayerScreenProps) {
  const [current, setCurrent] = useState<Song>(song);
  const [info, setInfo] = useState<ScoreInfo | null>(null);
  const [tracks, setTracks] = useState<TrackInfo[]>([]);
  const [envelope, setEnvelope] = useState<number[]>([]);
  const [loadError, setLoadError] = useState(false);

  const [bar, setBar] = useState(1);
  const [playing, setPlaying] = useState(false);
  const [countIn, setCountIn] = useState(true);
  const [click, setClick] = useState(false);

  const [basePercent, setBasePercent] = useState(song.lastPercent);
  const saved = song.loop?.kind === 'bars' ? song.loop : null;
  const [fromInput, setFromInput] = useState(String(saved?.startBar ?? 1));
  const [toInput, setToInput] = useState(String(saved?.endBar ?? 4));
  /** The loop was chosen, now or on an earlier visit. Until then Loop takes the phrase being played. */
  const loopChosen = useRef(saved !== null);
  const [draft, setDraft] = useState<{ a: number; b: number } | null>(null);
  const [count, setCount] = useState<number | null>(null);
  const [sounds, setSounds] = useState<'loading' | 'late' | 'ready'>('loading');
  const [loopEnabled, setLoopEnabled] = useState(false);

  const [speedOpen, setSpeedOpen] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [tracksOpen, setTracksOpen] = useState(false);
  const [sectionsOpen, setSectionsOpen] = useState(false);

  useWakeLock(playing);

  // The trainer counts passes, so it only owns the speed while something is looping.
  const panelTrainer = current.trainer && trainerFor(current.trainer, 'fine');
  const activeTrainer = loopEnabled ? panelTrainer : null;
  const trainer = useLoopTrainer(activeTrainer, basePercent);
  /** Under the finger on the track: heard, not saved yet. */
  const [live, setLive] = useState<number | null>(null);
  const effective = live ?? trainer.percent;
  const speedUse = useSpeedUse(kv, {
    playing: playing && count === null && live === null,
    percent: effective,
    counts: activeTrainer === null,
  });

  const scrollRef = useRef<HTMLDivElement>(null);
  const scoreRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<NotationPlayer | null>(null);

  const currentRef = useRef(current);
  currentRef.current = current;
  const libraryRef = useRef(library);
  libraryRef.current = library;
  const playersRef = useRef(players);
  playersRef.current = players;
  const onTransportRef = useRef(onTransport);
  onTransportRef.current = onTransport;
  const playingRef = useRef(playing);
  playingRef.current = playing;
  const basePercentRef = useRef(basePercent);
  basePercentRef.current = basePercent;
  const countInRef = useRef(countIn);
  countInRef.current = countIn;
  const clickRef = useRef(click);
  clickRef.current = click;
  const effectiveRef = useRef(effective);
  effectiveRef.current = effective;
  const onPassRef = useRef(trainer.onPass);
  onPassRef.current = trainer.onPass;
  const resetTrainerRef = useRef(trainer.reset);
  resetTrainerRef.current = trainer.reset;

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

  const showLoop = (startBar: number, endBar: number) => {
    loopChosen.current = true;
    setFromInput(String(startBar));
    setToInput(String(endBar));
    persist({ loop: { kind: 'bars', startBar, endBar } });
  };
  const showLoopRef = useRef(showLoop);
  showLoopRef.current = showLoop;

  useEffect(() => {
    let cancelled = false;
    let player: NotationPlayer | null = null;
    let unsubBar: (() => void) | undefined;
    let unsubPlaying: (() => void) | undefined;
    let unsubPass: (() => void) | undefined;
    let unsubRange: (() => void) | undefined;
    let unsubCount: (() => void) | undefined;
    let unsubReady: (() => void) | undefined;
    let soundsTimer: number | undefined;
    let resize: ResizeObserver | undefined;

    void libraryRef.current.touch(song.id);

    const mount = async () => {
      if (!song.fileId) {
        if (!cancelled) setLoadError(true);
        return;
      }
      const stored = await libraryRef.current.file(song.fileId);
      if (cancelled) return;
      if (!stored) {
        setLoadError(true);
        return;
      }

      const el = scoreRef.current;
      if (!el) return;
      const scrollEl = scrollRef.current ?? el;

      const layout = () => scoreLayout(scrollEl.clientWidth || el.clientWidth, scrollEl.clientHeight);
      const created = playersRef.current.notation(el, { ...layout(), scrollElement: scrollEl });
      player = created;
      playerRef.current = created;
      // Turning the phone changes the room for the score.
      if (typeof ResizeObserver !== 'undefined') {
        resize = new ResizeObserver(() => {
          if (scrollEl.clientWidth > 0) created.setLayout?.(layout());
        });
        resize.observe(scrollEl);
      }

      try {
        const loaded = await player.load(stored.bytes);
        if (cancelled) {
          player.destroy();
          playerRef.current = null;
          return;
        }
        setInfo(loaded);
        setTracks(player.tracks());
        setEnvelope(player.envelope?.(SLICES_PER_BAR) ?? []);
        if (!loopChosen.current) setToInput(String(Math.min(4, loaded.barCount)));
        player.setCountIn(countInRef.current);
        player.setMetronome(clickRef.current);
        player.setPercent(effectiveRef.current);
        unsubBar = player.onBar((b) => setBar(b));
        unsubPlaying = player.onPlaying((p) => setPlaying(p));
        unsubPass = player.onLoopPass(() => onPassRef.current());
        unsubCount = player.onCount?.(setCount);
        if (player.onReady) {
          soundsTimer = window.setTimeout(() => setSounds('late'), SOUNDS_LATE_MS);
          unsubReady = player.onReady(() => {
            window.clearTimeout(soundsTimer);
            setSounds('ready');
          });
        } else setSounds('ready');
        unsubRange = player.onRangeChange?.((r) => {
          if (r) {
            showLoopRef.current(r.startBar, r.endBar);
            setLoopEnabled(true);
            resetTrainerRef.current();
          } else {
            setLoopEnabled(false);
            resetTrainerRef.current();
          }
        });
      } catch {
        if (!cancelled) setLoadError(true);
      }
    };

    void mount();

    return () => {
      cancelled = true;
      resize?.disconnect();
      window.clearTimeout(soundsTimer);
      const source: PracticeSource = { kind: 'song', songId: song.id };
      if (player) {
        if (playingRef.current) {
          player.stop();
          onTransportRef.current?.('stop', source);
        }
        unsubBar?.();
        unsubPlaying?.();
        unsubPass?.();
        unsubRange?.();
        unsubCount?.();
        unsubReady?.();
        player.destroy();
        playerRef.current = null;
      }
      void libraryRef.current.update({
        ...currentRef.current,
        lastPercent: basePercentRef.current,
      });
    };
  }, [song.id, song.fileId]);

  useEffect(() => {
    if (playerRef.current && info) {
      playerRef.current.setPercent(effective);
    }
  }, [effective, info]);

  const applyLoop = (fromStr: string, toStr: string) => {
    if (!playerRef.current || !info) return;
    const startBar = Number(fromStr) || 1;
    const endBar = Number(toStr) || 1;
    const norm = normalizeRange({ kind: 'bars', startBar, endBar }, { barCount: info.barCount });
    if (norm.kind === 'bars') {
      playerRef.current.setLoop({ startBar: norm.startBar, endBar: norm.endBar });
    }
  };

  /** One end typed past the other takes it along, so the loop keeps its length instead of turning inside out. */
  const setLoopBar = (end: 'from' | 'to', typed: number) => {
    if (!info) return;
    const clamp = (n: number) => Math.min(info.barCount, Math.max(1, Math.round(n)));
    const bar = clamp(typed);
    let from = clamp(Number(fromInput) || 1);
    let to = clamp(Number(toInput) || 1);
    const span = Math.abs(to - from);
    if (end === 'from') {
      from = bar;
      if (to < from) to = clamp(from + span);
    } else {
      to = bar;
      if (from > to) from = clamp(to - span);
    }
    showLoop(from, to);
    if (loopEnabled) applyLoop(String(from), String(to));
  };

  const handleLoopToggle = (checked: boolean) => {
    setLoopEnabled(checked);
    if (checked) {
      let from = Number(fromInput) || 1;
      let to = Number(toInput) || 1;
      if (!loopChosen.current && info) {
        from = Math.floor((bar - 1) / PHRASE_BARS) * PHRASE_BARS + 1;
        to = Math.min(info.barCount, from + PHRASE_BARS - 1);
        showLoop(from, to);
      }
      applyLoop(String(from), String(to));
    } else {
      playerRef.current?.setLoop(null);
      trainer.reset();
    }
  };

  const handleTrainerChange = (t: LoopTrainer | null) => {
    persist({ trainer: t });
    if (t && !current.trainer && !loopEnabled) handleLoopToggle(true);
  };

  const choose = (percent: number) => {
    setLive(null);
    setBasePercent(percent);
    persist({ lastPercent: percent });
  };

  /** One pad step, or several with Shift. The loop trainer sets the speed itself while it is on. */
  const nudge = (dir: 1 | -1, times = 1) => {
    if (activeTrainer) return;
    setBasePercent((prev) => {
      let next = prev;
      // At an end of the track or beyond it, the pad that way is off, and so is the arrow.
      for (let i = 0; i < times && (dir > 0 ? next < SPEED_MAX : next > SPEED_MIN); i++) next = nextSpeed(next, dir, 'fine');
      return next;
    });
  };

  const { tap, taps } = useTaps((bpm) => {
    if (!info || info.tempo <= 0) return;
    setBasePercent(Math.min(SPEED_MAX, Math.max(SPEED_MIN, Math.round((bpm / info.tempo) * 100))));
  });

  const toggleCountIn = (checked: boolean) => {
    setCountIn(checked);
    playerRef.current?.setCountIn(checked);
  };

  const toggleClick = (checked: boolean) => {
    setClick(checked);
    playerRef.current?.setMetronome(checked);
  };

  const togglePlay = () => {
    const p = playerRef.current;
    if (!p || !info || loadError || (sounds !== 'ready' && !playing)) return;
    const source: PracticeSource = { kind: 'song', songId: current.id };
    if (playing) {
      p.stop();
      onTransport?.('stop', source);
    } else {
      p.play();
      onTransport?.('play', source);
    }
  };

  useKeyboardTransport({
    toggle: togglePlay,
    nudge: (d) => nudge(d > 0 ? 1 : -1),
    nudgeBig: (d) => nudge(d, 5),
    tap,
  });

  const handleBracketChange = (a: number, b: number) => {
    showLoop(a + 1, b);
    setLoopEnabled(true);
    applyLoop(String(a + 1), String(b));
  };

  const handleLoopSection = (section: Section) => {
    if (section.range.kind !== 'bars') return;
    showLoop(section.range.startBar, section.range.endBar);
    setLoopEnabled(true);
    if (playerRef.current && info) {
      const norm = normalizeRange(section.range, { barCount: info.barCount });
      if (norm.kind === 'bars') {
        playerRef.current.setLoop({ startBar: norm.startBar, endBar: norm.endBar });
      }
    }
    setSectionsOpen(false);
  };

  const enteredRange =
    info &&
    normalizeRange(
      { kind: 'bars', startBar: Number(fromInput) || 1, endBar: Number(toInput) || 1 },
      { barCount: info.barCount },
    );
  const currentRange: LoopRange | null = loopEnabled ? enteredRange : null;
  const bracket = enteredRange?.kind === 'bars' ? enteredRange : null;

  const barCount = info?.barCount ?? 0;
  const sectionMarks = useMemo(() => (info?.markers ?? []).map((m) => m.bar - 1), [info]);
  const shownBpm = info ? Math.round((info.tempo * effective) / 100) : null;

  return (
    <main className="hud-screen song-screen" data-playing={playing}>
      <StatusLine />

      <header className="song-head">
        <button type="button" className="back-button" onClick={onBack}>
          Back
        </button>
        <div className="song-id">
          <SongName title={current.title} onRename={handleRename} />
          <p className="song-sub">
            {draft ? (
              <span>{`Bars ${draft.a + 1}\u2013${draft.b}`}</span>
            ) : (
              info &&
              !loadError &&
              (sounds === 'loading' ? <span role="status">Loading sounds…</span> : <span>{`Bar ${bar} of ${info.barCount}`}</span>)
            )}
            {activeTrainer && <span>{`Pass ${trainer.pass + 1}`}</span>}
          </p>
        </div>
        <p className="song-bpm">
          <span className="song-bpm-value">{shownBpm ?? '--'}</span>
          <span className="song-bpm-unit">BPM</span>
        </p>
      </header>

      <div className="stage">
        {loadError && (
          <p role="alert" className="stage-error">
            {LOAD_ERROR_MESSAGE}
          </p>
        )}

        <div
          className="gp-score"
          ref={scrollRef}
          hidden={loadError}
          role="region"
          aria-label="Score"
          tabIndex={0}
          onKeyDown={(e) => {
            // Here Up and Down scroll; everywhere else they are the speed.
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') e.stopPropagation();
          }}
        >
          <div className="gp-score-surface" ref={scoreRef} />
        </div>
        {count !== null && (
          <p className="stage-count" aria-hidden="true">
            {count}
          </p>
        )}
      </div>

      <section className="deck" aria-label="Loop">
        <LoopTrack
          length={barCount}
          a={bracket ? bracket.startBar - 1 : null}
          b={bracket ? bracket.endBar : null}
          loopOn={loopEnabled}
          position={bar - 1}
          step={1}
          minGap={1}
          levels={envelope}
          marks={sectionMarks}
          describe={(edge, v) => `Bar ${edge === 'a' ? v + 1 : v}`}
          onChange={handleBracketChange}
          onDraft={setDraft}
        />

        <SectionClean sections={current.sections} range={currentRange} percent={effective} onChange={(sections) => persist({ sections })} />

      </section>

      <SongBar
        playing={playing}
        onToggle={togglePlay}
        playDisabled={!info || loadError || (sounds !== 'ready' && !playing)}
        loopOn={loopEnabled}
        loopDisabled={!info || loadError}
        onLoop={handleLoopToggle}
        percent={effective}
        onSpeed={() => setSpeedOpen(true)}
        onOptions={() => setOptionsOpen(true)}
        notice={
          info && !loadError && sounds === 'late' ? (
            <p role="alert" className="deck-hint">
              The drum sounds are taking long. Check your connection, then open the song again.
            </p>
          ) : null
        }
      />

      <Sheet open={speedOpen} title="Speed" onClose={() => setSpeedOpen(false)}>
        <SpeedPanel
          steps="fine"
          now={effective}
          bpm={info && info.tempo > 0 ? info.tempo : null}
          ready={Boolean(info) && !loadError}
          quick={() => speedUse.quick('fine')}
          trainer={current.trainer}
          running={activeTrainer !== null}
          pass={trainer.pass}
          onSlide={setLive}
          onSpeed={choose}
          onCancel={() => setLive(null)}
          onTrainer={handleTrainerChange}
        >
          <section className="field">
            {/* At full speed the file tempo is the big number already. */}
            {info && effective !== 100 && <p className="deck-hint">{`${info.tempo} BPM in the file`}</p>}
            <TapButton onTap={tap} taps={taps} disabled={!info || loadError || activeTrainer !== null} />
          </section>
        </SpeedPanel>
      </Sheet>

      <Sheet open={optionsOpen} title="Song options" onClose={() => setOptionsOpen(false)}>
        <section className="field">
          <h3 className="field-label">Loop</h3>
          <div className="num-row">
            <BarField label="From bar" value={fromInput} max={info?.barCount} onCommit={(n) => setLoopBar('from', n)} />
            <BarField label="To bar" value={toInput} max={info?.barCount} onCommit={(n) => setLoopBar('to', n)} />
          </div>
        </section>
        <section className="field song-options-sound">
          <label className="check">
            <input type="checkbox" checked={countIn} onChange={(e) => toggleCountIn(e.target.checked)} />
            <span>Count-in</span>
          </label>
          <label className="check">
            <input type="checkbox" checked={click} onChange={(e) => toggleClick(e.target.checked)} />
            <span>Click</span>
          </label>
        </section>
        <section className="field song-options-links">
          <button
            type="button"
            className="text-button"
            onClick={() => {
              setOptionsOpen(false);
              setTracksOpen(true);
            }}
          >
            Tracks
          </button>
          <button
            type="button"
            className="text-button"
            onClick={() => {
              setOptionsOpen(false);
              setSectionsOpen(true);
            }}
          >
            Sections
          </button>
        </section>
      </Sheet>

      <TracksSheet
        open={tracksOpen}
        tracks={tracks}
        onMute={(index, muted) => playerRef.current?.setTrackMute(index, muted)}
        onSolo={(index, solo) => playerRef.current?.setTrackSolo(index, solo)}
        onClose={() => setTracksOpen(false)}
      />

      <SectionsSheet
        open={sectionsOpen}
        song={current}
        currentRange={currentRange}
        exercises={exercises}
        onChange={(sections) => persist({ sections })}
        onLoop={handleLoopSection}
        onOpenExercise={onOpenExercise}
        onClose={() => setSectionsOpen(false)}
      />
    </main>
  );
}
