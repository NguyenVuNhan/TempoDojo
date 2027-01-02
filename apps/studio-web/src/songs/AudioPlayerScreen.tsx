import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { audioBeats, DEFAULT_MIX, nextSpeed, SPEED_MAX, SPEED_MIN, trainerFor, type AudioSong, type Song } from '@tempodojo/core-songlab';
import type { AudioPlayer } from '@tempodojo/stem-player';
import type { AudioRepository } from '@tempodojo/storage';
import { Sheet } from '@tempodojo/ui-kit';
import { LoopTrack } from '../hud/LoopTrack';
import { StatusLine } from '../hud/StatusLine';
import { useKeyboardTransport } from '../platform/useKeyboardTransport';
import { useWakeLock } from '../platform/useWakeLock';
import { formatBytes } from '../settings/StorageLine';
import { isAudioSong } from './audio-import';
import { AudioBeatSheet, type BeatDraft } from './AudioBeatSheet';
import { ChooseOriginal } from './ChooseOriginal';
import { FillBar, type LoopWas } from './FillBar';
import { useBrief } from './useBrief';
import { loopButtonWords, TOO_SHORT } from './loop-words';
import { skipTarget } from './useFillTouch';
import { fillSections, type FillSection } from './FillSections';
import { loopName } from './section-choice';
import { useSectionChoice } from './useSectionChoice';
import { formatTime } from './section-marks';
import { SectionClean } from './SectionClean';
import { SectionsButton } from './SectionsButton';
import { SectionsSheet } from './SectionsSheet';
import { SectionStrip } from './SectionStrip';
import { SongBar } from './SongBar';
import { SongName } from './SongName';
import { SpeedPanel } from './SpeedPanel';
import { IMPORT_MESSAGES } from './types';
import { useFillScreen } from './useFillScreen';
import { useLoopTrainer } from './useLoopTrainer';
import { useSpeedUse } from './useSpeedUse';
import type { YoutubePlayerScreenProps } from './YoutubePlayerScreen';
import './song-player.css';
import './audio-player.css';

const CopyPractice = /* @__PURE__ */ lazy(() => import('./CopyPractice')
  .catch(() => ({ default: NotLoaded })));

function NotLoaded(_: unknown) {
  return <p role="alert">{IMPORT_MESSAGES['not-loaded']}</p>;
}

type Props = Omit<YoutubePlayerScreenProps, 'split' | 'engine'> & { audio: AudioRepository };
type SheetName = 'all' | 'copy' | 'beat' | 'options' | 'speed' | 'sections' | null;

export function AudioPlayerScreen(props: Props) {
  return isAudioSong(props.song) ? <Practice key={props.song.id} {...props} song={props.song} /> : null;
}

function Practice({ song, audio, library, players, onBack, onTransport, exercises, onOpenExercise, kv, pollMs = 40 }:
  Props & { song: AudioSong }) {
  // The decoder belongs to the opened recording. Edits update the running transport in place.
  const [opened] = useState(song);
  const row = library.songs.find((s) => s.id === song.id);
  const current = row && isAudioSong(row) ? row : song;
  const persist = (patch: Partial<Song>) => void library.update({ ...current, ...patch });
  const [player, setPlayer] = useState<AudioPlayer>();
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [count, setCount] = useState<number | null>(null);
  const [cover, setCover] = useState<string>();
  const [missing, setMissing] = useState(false);
  const [failed, setFailed] = useState<false | 'unreadable-audio' | 'not-loaded'>(false);
  const [sheet, setSheet] = useState<SheetName>(null);
  const copying = sheet === 'copy';
  const [preview, setPreview] = useState<BeatDraft | null>(null);
  const [first, setFirst] = useState<number | null>(null);
  /** The loop under the finger on the track. */
  const [tooShort, setTooShort] = useBrief<true>();
  const [draft, setDraft] = useState<{ a: number; b: number } | null>(null);
  const range = current.loop?.kind === 'time' ? current.loop : null;
  const [loopOn, setLoopOn] = useState(!!range);
  const a = range?.startSec ?? first;
  const b = range?.endSec ?? null;
  const active = loopOn ? range : null;
  const panelTrainer = current.trainer && trainerFor(current.trainer, 'fine');
  const activeTrainer = active ? panelTrainer : null;
  const trainer = useLoopTrainer(activeTrainer, current.lastPercent);
  const { onPass } = trainer;
  /** Under the finger on the track: heard, not saved yet. */
  const [live, setLive] = useState<number | null>(null);
  const percent = live ?? trainer.percent;
  const speedUse = useSpeedUse(kv, {
    playing: playing && count === null && live === null,
    percent,
    counts: !activeTrainer,
  });
  const rate = percent / 100;
  const mix = current.mix ?? DEFAULT_MIX;
  const { touch, rename } = library;
  const { openLocal } = players;
  const fill = useFillScreen({ enabled: !!player, sheetOpen: sheet !== null });
  const filling = fill.active;
  const [trackHeld, setTrackHeld] = useState(false);
  const [lit, setLit] = useState<FillSection | null>(null);
  const screenRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!filling) setSheet((open) => open === 'all' ? null : open);
  }, [filling]);

  const restoreOptions = useRef(false);
  // In the same step as the button comes back: run late, the focus would lag behind what is on screen.
  useLayoutEffect(() => {
    if (copying) restoreOptions.current = true;
    else if (restoreOptions.current && player) {
      restoreOptions.current = false;
      screenRef.current?.querySelector<HTMLButtonElement>('.song-dock-options, .fill-btn--settings')?.focus({ preventScroll: true });
    }
  }, [copying, player]);

  // Closing the docked column in fullscreen hands the focus back to All settings.
  const wasDocked = useRef(false);
  useEffect(() => {
    if (wasDocked.current && filling && sheet === null) {
      screenRef.current?.querySelector<HTMLButtonElement>('.fill-btn--settings')?.focus({ preventScroll: true });
    }
    wasDocked.current = sheet === 'sections';
  }, [filling, sheet]);

  // Fullscreen leaves Escape alone while a sheet is open, so the docked column closes itself.
  useEffect(() => {
    if (!filling || sheet !== 'sections') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('[aria-modal="true"]')) return;
      e.preventDefault();
      setSheet(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [filling, sheet]);

  useEffect(() => { void touch(opened.id); }, [touch, opened]);

  useEffect(() => {
    if (missing || copying) return;
    let left = false;
    let local: AudioPlayer | undefined;
    let url: string | undefined;
    const subscriptions: (() => void)[] = [];
    void audio.open(opened.fileId).then((file) => {
      if (left) return;
      if (!file) return setMissing(true);
      if (!openLocal) return setFailed('unreadable-audio');
      local = openLocal(opened, file.source, file.index);
      subscriptions.push(local.onPlaying((on) => {
        setPlaying(on);
        if (!on) setCount(null);
      }), local.onCount(setCount), local.onLoopPass(onPass));
      if (local.onError) subscriptions.push(local.onError((notLoaded) => setFailed(notLoaded ? 'not-loaded' : 'unreadable-audio')));
      setPlayer(local);
      void audio.cover(opened.fileId).then((blob) => {
        if (left || !blob) return;
        url = URL.createObjectURL(blob);
        setCover(url);
      }).catch(() => undefined); // Artwork is optional.
    }).catch(() => {
      if (!left) setFailed('unreadable-audio');
    });
    return () => {
      left = true;
      subscriptions.forEach((off) => off());
      local?.destroy();
      if (url) URL.revokeObjectURL(url);
    };
  }, [audio, opened, openLocal, missing, onPass, copying]);

  useEffect(() => {
    if (!player) return;
    setTime(player.time());
    if (!playing) return;
    const source = { kind: 'song' as const, songId: opened.id };
    onTransport?.('play', source);
    const timer = window.setInterval(() => setTime(player.time()), pollMs);
    return () => {
      window.clearInterval(timer);
      onTransport?.('stop', source);
    };
  }, [playing, player, opened, pollMs, onTransport]);

  const bpm = preview ? preview.bpm : current.bpm;
  const oneSec = preview ? preview.oneSec : current.audio.oneSec;
  const { countIn } = current.audio;
  const grid = useMemo(() => audioBeats({ ...opened, bpm, audio: { ...opened.audio, oneSec } }), [opened, bpm, oneSec]);
  const click = !!grid.length && (!!preview || (mix.click && mix.clickLevel > 0));
  const lastClickLevelRef = useRef(mix.clickLevel > 0 ? mix.clickLevel : DEFAULT_MIX.clickLevel);
  if (mix.clickLevel > 0) lastClickLevelRef.current = mix.clickLevel;
  useEffect(() => player?.setGrid(grid, bpm, countIn), [player, grid, bpm, countIn]);
  useEffect(() => player?.setClick(click ? mix.clickLevel : 0), [player, click, mix.clickLevel]);
  useEffect(() => player?.setRate(rate), [player, rate]);
  const loopEnabled = sheet !== 'beat' && loopOn;
  useEffect(() => {
    player?.setLoop(loopEnabled && a !== null && b !== null ? { a, b } : null);
  }, [player, loopEnabled, a, b]);

  function toggle() {
    sectionChoiceRef.current?.endChoice(false);
    setFailed(false);
    if (playing) player?.pause();
    else if (player) {
      if (loopEnabled && active && (player.time() < active.startSec || player.time() >= active.endSec)) seek(active.startSec);
      player.play();
    }
  }
  function choose(next: number) {
    sectionChoiceRef.current?.endChoice(false);
    setLive(null);
    persist({ lastPercent: next });
  }
  function nudge(delta: number) {
    // At an end of the track or beyond it, the pad that way is off, and so is the arrow.
    if (activeTrainer || !player || (delta > 0 ? percent >= SPEED_MAX : percent <= SPEED_MIN)) return;
    sectionChoiceRef.current?.endChoice(false);
    const next = nextSpeed(percent, delta > 0 ? 1 : -1, 'fine');
    if (next !== percent) choose(next);
  }
  useWakeLock(playing);
  useKeyboardTransport({ toggle, nudge });

  function seek(t: number) {
    if (!player) return;
    setCount(null);
    player.seek(t);
    setTime(player.time());
  }
  function enable(on: boolean) {
    sectionChoiceRef.current?.endChoice(false);
    setLoopOn(on);
    trainer.reset();
    const now = player?.time() ?? 0;
    if (on && range && (now < range.startSec || now >= range.endSec)) seek(range.startSec);
  }
  function loop(startSec: number, endSec: number, fromStart = false) {
    sectionChoiceRef.current?.endChoice(false);
    if (endSec - startSec < 1 - 1e-9) return;
    setTooShort(null);
    persist({ loop: { kind: 'time', startSec, endSec } });
    setLoopOn(true);
    trainer.reset();
    const now = player?.time() ?? 0;
    if (fromStart || now < startSec || now >= endSec) seek(startSec);
  }
  function mark(edge: 'a' | 'b') {
    sectionChoiceRef.current?.endChoice(false);
    const t = Math.round((player?.time() ?? 0) * 10) / 10;
    const other = edge === 'a' ? b : (a ?? 0);
    if (other === null) setFirst(t);
    else if (Math.abs(t - other) < 1 - 1e-9) setTooShort(true);
    else loop(Math.min(t, other), Math.max(t, other));
  }
  function undoLoop({ start, end, on }: LoopWas) {
    persist({ loop: { kind: 'time', startSec: start, endSec: end } });
    setLoopOn(on);
    trainer.reset();
    const now = player?.time() ?? 0;
    if (on && (now < start || now >= end)) seek(start);
  }
  function clearLoop() {
    sectionChoiceRef.current?.endChoice(false);
    enable(false);
    setFirst(null);
    persist({ loop: null });
  }
  function close() {
    setSheet(null);
    setPreview(null);
  }

  const parts = useMemo(() => current.sections.flatMap(({ name, range }) =>
    range.kind === 'time' ? [{ name, ...range }] : []).sort((x, y) => x.startSec - y.startSec), [current.sections]);
  const now = parts.find((part) => part.startSec <= time && time < part.endSec);
  const next = parts.find((part) => part.startSec > time);
  const beat = bpm && oneSec !== null && time >= oneSec ? 1 + Math.floor((time - oneSec) * bpm / 60) % 4 : null;
  const duration = player?.duration() ?? 0;
  const allSections = useMemo(() => fillSections(null, current.sections, duration), [current.sections, duration]);
  const sectionChoice = useSectionChoice({
    rows: allSections,
    loop: range ? { start: range.startSec, end: range.endSec, on: loopOn } : null,
    getPlayhead: () => player?.time() ?? time,
    onApplyLoop: (start, end, seekTarget) => {
      if (end - start < 1 - 1e-9) return;
      setTooShort(null);
      persist({ loop: { kind: 'time', startSec: start, endSec: end } });
      setLoopOn(true);
      trainer.reset();
      if (seekTarget !== null) seek(seekTarget);
    },
  });
  const sectionChoiceRef = useRef(sectionChoice);
  sectionChoiceRef.current = sectionChoice;
  useEffect(() => {
    sectionChoiceRef.current.endChoice(false);
  }, [filling, sheet]);
  useEffect(() => {
    if (trackHeld) sectionChoiceRef.current.endChoice(false);
  }, [trackHeld]);
  const activeLoopName = useMemo(
    () => (a !== null && b !== null ? loopName({ start: a, end: b }, allSections) : null),
    [a, b, allSections],
  );
  const runNameText = activeLoopName && !activeLoopName.one ? activeLoopName.text : null;
  const stageWidth =
    typeof window !== 'undefined' ? (fill.turned ? window.innerHeight : window.innerWidth) : 0;
  const fillLoopLabel = player
    ? loopButtonWords(a, b, draft, { sections: allSections, stageWidth, hasExtraToggle: Boolean(grid.length) })
    : null;
  // Seeking the recording cancels its count-in in the audio engine and preserves playback.
  const skip = (by: number) => {
    sectionChoiceRef.current.endChoice(false);
    if (!player || !duration) return;
    const bounds = active && { a: active.startSec, b: active.endSec };
    seek(skipTarget(player.time(), by, duration, bounds));
  };
  const onClickTrack = grid.length
    ? (on: boolean) => {
        sectionChoiceRef.current.endChoice(false);
        const clickLevel = on && !(mix.clickLevel > 0) ? lastClickLevelRef.current : mix.clickLevel;
        persist({ mix: { ...mix, click: on, clickLevel } });
      }
    : undefined;
  const onClickVolumePreview = (level: number) => {
    const clamped = Math.min(100, Math.max(0, Math.round(level)));
    player?.setClick(clamped);
  };
  const onClickVolumeCommit = (level: number) => {
    const clamped = Math.min(100, Math.max(0, Math.round(level)));
    if (clamped > 0) {
      lastClickLevelRef.current = clamped;
      player?.setClick(clamped);
      persist({ mix: { ...mix, click: true, clickLevel: clamped } });
    } else {
      const keepLevel = mix.clickLevel > 0 ? mix.clickLevel : lastClickLevelRef.current;
      player?.setClick(0);
      persist({ mix: { ...mix, click: false, clickLevel: keepLevel } });
    }
  };
  const failure = failed && <p role="alert">{IMPORT_MESSAGES[failed]}</p>;
  const short = tooShort && <p role="status" className="deck-hint">{TOO_SHORT}</p>;
  // A choice in the list does what the section's mark does: pressed again, the song goes on.
  const chooseSection = (start: number, end: number, on: boolean) => on ? enable(false) : loop(start, end, true);
  const setBeat = <button type="button" className="text-button" onClick={() => {
    setPreview({ bpm, oneSec });
    setSheet('beat');
  }}>Set beat</button>;
  const art = <div className="audio-art" aria-hidden="true">{cover ? <img alt="" src={cover} /> : '♪'}</div>;

  return (
    <main ref={screenRef} className="hud-screen song-screen local-recording" data-docked={sheet === 'sections' || undefined}
      data-fill={filling || undefined} data-turned={fill.turned || undefined}>
      <StatusLine />
      {copying &&
        <Suspense fallback={null}>
          <CopyPractice songs={library.songs} to={current} audio={audio} players={players} onClose={close}
            onCopy={(next) => {
              if (next.loop !== current.loop) {
                setFirst(null);
                setLoopOn(true);
                trainer.reset();
              }
              persist(next);
              close();
            }} />
        </Suspense>}
      <header className="song-head">
        <button type="button" className="back-button" onClick={onBack}>Back</button>
        {art}
        <div className="song-id">
          <SongName title={current.title} onRename={(title) => rename(song.id, title)} onOpenRename={sectionChoice.endChoice} />
          <p className="song-sub">
            {current.audio.artist && <span>{current.audio.artist}</span>}
            <span>{formatBytes(current.audio.size)}</span>
          </p>
        </div>
        {player && <button type="button" className="song-fill" aria-label="Fill screen" onClick={fill.enter}>
          <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false">
            <path d="M3 7V3H7M13 3H17V7M17 13V17H13M7 17H3V13" />
          </svg>
        </button>}
        {bpm && <p className="song-bpm">
          <span className="song-bpm-value">{Math.round(bpm * rate)}</span>
          <span className="song-bpm-unit">BPM</span>
        </p>}
      </header>
      <div className="recording-body">
        {missing && <ChooseOriginal library={library} songId={song.id} onSaved={() => setMissing(false)} />}
        {!filling && failure}
        {!filling && short}
        {player && <>
          {!filling && art}
          <div className="audio-clock">
            {count !== null ? <output aria-label="Count-in">{count}</output>
              : beat !== null ? <output aria-label="Beat">{beat}</output>
              : <output aria-label="Elapsed time">{formatTime(time)}</output>}
          </div>
          <div className="audio-details">
            {!filling && !grid.length && count === null && sheet !== 'beat' && <>
              {setBeat}
              {a === null && !parts.length && <p className="songs-hint">Saved on this device. Keep your original or make a backup.</p>}
            </>}
            {now && <p aria-label="Now"><small>Now</small>{now.name}</p>}
            {next && <p aria-label="Next"><small>Next</small>{next.name}</p>}
            {!filling && a !== null && (
              <p className="audio-pass">
                {runNameText ?? `A ${formatTime(a)} · B ${b === null ? '–' : formatTime(b)}`}
                {active && ` · Pass ${trainer.pass + 1}`}
              </p>
            )}
          </div>
        </>}
      </div>
      {player && <>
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
          <SectionStrip found={null} own={current.sections} time={time} duration={duration}
            loop={active && { start: active.startSec, end: active.endSec }}
            choice={sectionChoice.choice} loopNameText={activeLoopName?.text ?? null}
            onChooseSection={sectionChoice.tapSection} onEndChoice={sectionChoice.endChoice}
            sheetOpen={sheet !== null || filling}
            onLoop={chooseSection}>
            <LoopTrack borders={allSections} lit={lit} onHeld={setTrackHeld} slim={filling} turned={fill.turned} length={duration} position={time} a={a} b={b} loopOn={loopOn}
              ends={{ now: formatTime(time), total: formatTime(duration) }}
              step={0.5} minGap={1} marks={filling ? parts.map((part) => part.startSec) : []} describe={(_, t) => t.toFixed(2) + ' s'}
              onChange={loop} onDraft={setDraft} onMark={mark} onSeek={(t) => {
                sectionChoiceRef.current.endChoice(false);
                if (active && (t < active.startSec || t >= active.endSec)) enable(false);
                seek(t);
              }} />
          </SectionStrip>
          <SectionClean sections={current.sections} range={active} percent={percent} onChange={(sections) => {
            sectionChoiceRef.current.endChoice(false);
            persist({ sections });
          }} />
        </section>
        {filling ? <FillBar playing={playing} onToggle={toggle} loopOn={loopOn} loopDisabled={!range} onLoop={enable}
          loopText={fillLoopLabel?.text} loopDescription={fillLoopLabel?.description} onRemoveLoop={a !== null ? clearLoop : undefined}
          touch="ours" turned={fill.turned} held={trackHeld} editing={draft !== null} onPick={setLit} onSkip={duration > 0 ? skip : undefined}
          metronome={grid.length && sheet !== 'sections' ? {
            on: click,
            bpm: bpm ? Math.round(bpm * rate) : null,
            volume: mix.clickLevel,
            onToggle: () => onClickTrack?.(!click),
            onPreviewVolume: onClickVolumePreview,
            onCommitVolume: onClickVolumeCommit,
          } : undefined}
          onExit={fill.exit} onSettings={() => setSheet('all')}
          points={{ a, b }} onMark={player ? mark : undefined} onUndoLoop={undoLoop} percent={percent}
          notice={failure || short || undefined} sections={allSections} time={time} duration={duration}
          loop={active && { start: active.startSec, end: active.endSec }} onSection={chooseSection}
          choice={sectionChoice.choice} choiceTimerTick={sectionChoice.timerTick} choiceHolding={sectionChoice.holding}
          onChooseSection={sectionChoice.tapSection} onChooseSingle={sectionChoice.chooseSingle}
          onEndChoice={sectionChoice.endChoice} onChoiceActivity={sectionChoice.resetTimer}
          choiceUndo={sectionChoice.undo} onClearChoiceUndo={() => sectionChoice.setUndo(null)}
          choiceAnnouncement={sectionChoice.announcement}
          onAddSection={duration > 0 ? () => setSheet('sections') : undefined}
          sheetOpen={sheet !== null} />
          : <SongBar playing={playing} onToggle={toggle} loopOn={loopOn} loopDisabled={!range} onLoop={enable}
            percent={percent} onSpeed={() => setSheet('speed')} onOptions={() => setSheet('options')}
            click={click} onClickTrack={onClickTrack} />}

        <Sheet open={filling && sheet === 'all'} title="All settings" onClose={close}>
          <div className="fill-settings">
            <button type="button" className="text-button fill-settings-item" aria-haspopup="dialog"
              onClick={() => setSheet('speed')}>
              <span>Speed and trainer</span>
              <span className="fill-settings-state" aria-hidden="true">{`${percent} %`}</span>
            </button>
            <SectionsButton found={null} own={current.sections.length} onOpen={() => setSheet('sections')} />
            <button type="button" className="text-button fill-settings-item" aria-haspopup="dialog"
              onClick={() => setSheet('options')}>
              <span>Song options</span>
            </button>
          </div>
        </Sheet>

        {sheet === 'beat' && <AudioBeatSheet bpm={bpm} oneSec={oneSec} player={player} rate={rate}
          playing={playing} onToggle={toggle} onClose={close} onChange={setPreview} onSave={() => {
            persist({ bpm, audio: { ...current.audio, oneSec } });
            close();
          }} />}
        <Sheet open={sheet === 'speed'} title="Speed" onClose={close}>
          <SpeedPanel steps="fine" now={percent} bpm={bpm} ready={!!player} turned={fill.turned} quick={() => speedUse.quick('fine')}
            trainer={current.trainer} running={!!activeTrainer} pass={trainer.pass} noLoop={!range}
            onSlide={setLive} onSpeed={choose} onCancel={() => setLive(null)}
            onTrainer={(trainer) => {
              persist({ trainer });
              // The trainer counts passes: one switched on starts the loop it needs.
              if (trainer && !current.trainer && range && !loopOn) enable(true);
            }} />
        </Sheet>
        <Sheet open={sheet === 'options'} title="Song options" onClose={close}>
          <section className="field song-options-links song-options-links--stack">
            {setBeat}
            {library.songs.some(s => s.kind === 'youtube' && s.youtubeId) &&
              <button type="button" className="text-button" onClick={() => {
                player.pause();
                setPlaying(false);
                setPlayer(undefined);
                setTime(0);
                setSheet('copy');
              }}>Copy practice from YouTube</button>}
            <label className="check">
              <input type="checkbox" disabled={!bpm} checked={countIn} onChange={(e) =>
                persist({ audio: { ...current.audio, countIn: e.target.checked } })} />
              <span>Count-in</span>
            </label>
            <SectionsButton found={null} own={current.sections.length} onOpen={() => setSheet('sections')} />
            {a !== null && <button type="button" className="text-button" onClick={() => {
              clearLoop();
              close();
            }}>Clear loop</button>}
          </section>
        </Sheet>
        <div className="yt-sections-slot">
          <SectionsSheet open={sheet === 'sections'} docked song={current} currentRange={range}
            looping={loopOn} time={time} exercises={exercises} onChange={(sections) => persist({ sections })}
            onLoop={({ range }) => { if (range.kind === 'time') loop(range.startSec, range.endSec, true); }}
            onChooseSection={sectionChoice.tapSection} onEndChoice={sectionChoice.endChoice}
            onOpenExercise={onOpenExercise} onClose={close} />
        </div>
      </>}
    </main>
  );
}
