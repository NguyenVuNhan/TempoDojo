import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { double, evenOut, half, shift } from '../beats';
import { IconButton } from '../Icon';
import { PARTS, type Part } from '../types';
import { usePlayer } from '../usePlayer';
import { useSong } from '../useSong';
import { useVideoSync, type VideoSyncEngine } from '../useVideoSync';
import { useWakeLock } from '../useWakeLock';
import { EvenOut } from './EvenOut';
import { Tempo } from './Tempo';
import { Gestures } from './Gestures';
import { LoopBar } from './LoopTools';
import { useCombinedPeaks } from './useCombinedPeaks';
import { useLoopControls } from './useLoopControls';
import { VideoOverlay } from './VideoOverlay';
import { follow, type View } from './view';
import { BeatRow, formatTime, LoopOverlay, Overview, Ruler, Waveform } from './Waveform';

const SHIFT_SECONDS = 0.02;

function partLabel(part: Part): string {
  return part[0].toUpperCase() + part.slice(1);
}

function PcVideoPreview({
  src,
  engine,
  speed,
  onExpand,
}: {
  src: string;
  engine: VideoSyncEngine;
  speed: number;
  onExpand: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  useVideoSync(videoRef, engine, speed);
  return (
    <div className="pc-video-preview">
      <video
        ref={videoRef}
        src={src}
        muted
        playsInline
        preload="metadata"
        className="pc-video-media"
      />
      <IconButton
        icon="expand"
        label="Expand video"
        className="pc-video-zoom"
        onClick={onExpand}
      />
    </div>
  );
}

export function PlayerPc({
  id,
  onBack,
  person,
  attempt,
}: {
  id: string;
  onBack: () => void;
  person: string;
  attempt: number;
}) {
  const song = useSong(id, person, undefined, attempt);
  const player = usePlayer(song);
  useWakeLock(player.playing);
  const { detail, state, engine, solo, error, beats, update, toggleSolo, edit, reset, canUndo } = song;

  const [view, setView] = useState<View | null>(null);
  const [videoExpanded, setVideoExpanded] = useState(false);
  const timeRef = useRef<HTMLSpanElement>(null);
  const timeTextRef = useRef('');
  const lastFrame = useRef(0);
  const playerRef = useRef(player);
  playerRef.current = player;

  useEffect(() => {
    setView(null);
    setVideoExpanded(false);
  }, [id]);

  useEffect(() => {
    if (!detail || !engine) return;
    const text = `${formatTime(playerRef.current.position())} / ${formatTime(detail.song.duration)}`;
    timeTextRef.current = text;
    if (timeRef.current) timeRef.current.textContent = text;
  }, [detail, engine]);

  const duration = detail?.song.duration ?? 0;
  const whole: View = { a: 0, b: duration };
  const currentView = view ?? whole;
  const displayLoop = player.loop;
  const mix = useCombinedPeaks(detail, state, solo);
  const controls = useLoopControls({
    player,
    canUndo,
    duration,
    view: currentView,
    setView,
    centre: () => (displayLoop ? (displayLoop.a + displayLoop.b) / 2 : player.position()),
  });

  if (!detail || !state || !engine) {
    return (
      <div className="player-pc">
        <header className="pc-header">
          <IconButton icon="back" label="Back to library" onClick={onBack} />
        </header>
        {error && (
          <div className="pc-error" role="alert">
            {error}
          </div>
        )}
        <p className="pc-opening">Opening the song</p>
      </div>
    );
  }

  const savedLoop = state.loop;
  const hasLoop = savedLoop !== null;

  const handleFrame = (t: number) => {
    const before = lastFrame.current;
    // Where the view last followed to, so that it finds its way back after a drag.
    if (!player.dragging) lastFrame.current = t;
    const text = `${formatTime(t)} / ${formatTime(duration)}`;
    if (text !== timeTextRef.current) {
      timeTextRef.current = text;
      if (timeRef.current) timeRef.current.textContent = text;
    }
    if (!player.playing || player.dragging) return;
    setView((prev) => {
      const current = prev ?? whole;
      const next = follow(current, t, duration, before);
      return next === current ? prev : next;
    });
  };

  const updatePart = (part: Part, patch: Partial<{ volume: number; mute: boolean }>) => {
    update({
      parts: {
        ...state.parts,
        [part]: { ...state.parts[part], ...patch },
      },
    });
  };

  return (
    <div className="player-pc">
      <header className="pc-header">
        <IconButton icon="back" label="Back to library" onClick={onBack} />
        <div className="pc-heading">
          <h1 className="pc-title">{detail.song.title}</h1>
          {detail.song.artist && <p className="pc-artist">{detail.song.artist}</p>}
        </div>
      </header>

      {error && (
        <div className="pc-error" role="alert">
          {error}
        </div>
      )}

      <div className="pc-strip">
        <Overview peaks={mix} view={currentView} duration={duration} loop={displayLoop} onView={setView} />
      </div>

      <div className="pc-grid">
        <div className="pc-row pc-ruler-row">
          <div className="pc-ctrl" aria-hidden="true" />
          <Ruler {...controls.ruler} />
        </div>

        {PARTS.map((part) => {
          const partState = state.parts[part];
          const isSolo = solo === part;
          const dim = solo !== null ? !isSolo : partState.mute;
          const label = partLabel(part);

          return (
            <div key={part} className="pc-row pc-part-row">
              <div className="pc-ctrl">
                <span className="pc-part-name">{label}</span>
                <div className="pc-part-toggles">
                  <IconButton
                    icon="mute"
                    label={`Mute ${part}`}
                    className={partState.mute ? 'mute on' : 'mute'}
                    aria-pressed={partState.mute}
                    onClick={() => updatePart(part, { mute: !partState.mute })}
                  />
                  <IconButton
                    icon="solo"
                    label={`Solo ${part}`}
                    className={isSolo ? 'on' : undefined}
                    aria-pressed={isSolo}
                    onClick={() => toggleSolo(part)}
                  />
                </div>
                <input
                  type="range"
                  className="pc-volume"
                  min={0}
                  max={100}
                  value={Math.round(partState.volume * 100)}
                  aria-label={`${label} volume`}
                  onChange={(e) => updatePart(part, { volume: Number(e.target.value) / 100 })}
                />
              </div>
              <Waveform
                label={`${label} waveform`}
                peaks={detail.peaks[part]}
                view={currentView}
                dim={dim}
              />
            </div>
          );
        })}

        <div className="pc-row pc-click-row">
          <div className="pc-ctrl">
            <span className="pc-part-name">Click</span>
            <Tempo beats={beats} speed={state.speed} position={player.position} />
            <input
              type="range"
              className="pc-volume"
              min={0}
              max={100}
              value={Math.round(state.clickVolume * 100)}
              aria-label="Click volume"
              onChange={(e) => update({ clickVolume: Number(e.target.value) / 100 })}
            />
          </div>
          <BeatRow beats={beats} view={currentView} on={state.click} />
        </div>

        <div className="pc-overlay-slot">
          <LoopOverlay
            view={currentView}
            loop={displayLoop}
            position={player.position}
            onFrame={handleFrame}
          />
        </div>
        <div className="pc-gestures">
          <Gestures label="Loop and playhead" {...controls.gestures} />
        </div>
      </div>

      <LoopBar {...controls.tools} />

      <div className="pc-fix-row">
        <div className="pc-fix-actions">
          <button
            type="button"
            disabled={!hasLoop}
            onClick={() => edit((all, range) => ({ beats: half(all, range) }))}
          >
            Half
          </button>
          <button
            type="button"
            disabled={!hasLoop}
            onClick={() => edit((all, range) => ({ beats: double(all, range) }))}
          >
            Double
          </button>
          <button
            type="button"
            disabled={!hasLoop}
            onClick={() => edit((all, range) => shift(all, range, -SHIFT_SECONDS))}
          >
            Earlier
          </button>
          <button
            type="button"
            disabled={!hasLoop}
            onClick={() => edit((all, range) => shift(all, range, SHIFT_SECONDS))}
          >
            Later
          </button>
          <button
            type="button"
            className={player.tapping ? 'on' : undefined}
            aria-pressed={player.tapping}
            disabled={!hasLoop}
            // Mark the beat when the button goes down; the click that follows is ignored.
            onPointerDown={() => player.tapping && player.tap()}
            onClick={(event) => (!player.tapping || event.detail === 0) && player.tap()}
          >
            {player.tapping ? 'Tap each beat (or press T)' : 'Tap along'}
          </button>
          <EvenOut
            beats={beats}
            range={savedLoop}
            onApply={(count) => edit((all, range) => ({ beats: evenOut(all, range, count) }))}
          />
          <button type="button" disabled={state.beats === null} onClick={reset}>
            Reset
          </button>
        </div>
      </div>

      <footer className="pc-transport">
        <div className="pc-transport-controls">
          <IconButton
            icon="loop"
            label="Loop"
            hint="L"
            className={savedLoop?.on ? 'on' : undefined}
            aria-pressed={Boolean(savedLoop?.on)}
            disabled={!savedLoop}
            onClick={player.toggleLoop}
          />
          <IconButton
            icon="click"
            label="Metronome click"
            className={state.click ? 'on' : undefined}
            aria-pressed={state.click}
            onClick={() => update({ click: !state.click })}
          />
          <IconButton icon="rewind" label="Back 5 seconds" onClick={player.back} />
          <IconButton
            icon={player.playing ? 'pause' : 'play'}
            label="Play or pause"
            hint="Space"
            className={player.playing ? 'pc-play on' : 'pc-play'}
            aria-pressed={player.playing}
            onClick={player.togglePlay}
          />
        </div>
        <span className="pc-time" ref={timeRef} />
        {player.buffering && (
          <span className="pc-loading" role="status">
            Loading
          </span>
        )}
        <label className="pc-speed">
          <span className="pc-speed-label">Speed</span>
          <input
            type="range"
            className="pc-speed-slider"
            min={50}
            max={100}
            step={5}
            value={state.speed}
            aria-label="Speed"
            onChange={(e) => update({ speed: Number(e.target.value) })}
          />
          <span className="pc-speed-value">{`${state.speed}%`}</span>
        </label>
        {detail.song.hasVideo && !videoExpanded && (
          <PcVideoPreview
            src={api.videoUrl(detail.song.id)}
            engine={engine}
            speed={state.speed}
            onExpand={() => setVideoExpanded(true)}
          />
        )}
      </footer>

      {detail.song.hasVideo && videoExpanded && (
        <VideoOverlay
          src={api.videoUrl(detail.song.id)}
          engine={engine}
          playing={player.playing}
          speed={state.speed}
          loopOn={Boolean(savedLoop?.on)}
          hasLoop={hasLoop}
          click={state.click}
          drumsMuted={state.parts.drums.mute}
          onTogglePlay={player.togglePlay}
          onBack={player.back}
          onToggleDrumsMute={() => updatePart('drums', { mute: !state.parts.drums.mute })}
          onToggleLoop={player.toggleLoop}
          onToggleClick={() => update({ click: !state.click })}
          onSpeed={(speed) => update({ speed })}
          onClose={() => setVideoExpanded(false)}
        />
      )}
    </div>
  );
}
