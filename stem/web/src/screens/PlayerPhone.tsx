import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { IconButton } from '../Icon';
import { PARTS, type Part } from '../types';
import { usePlayer } from '../usePlayer';
import { useSong } from '../useSong';
import { useWakeLock } from '../useWakeLock';
import { Tempo } from './Tempo';
import { Gestures } from './Gestures';
import { LoopTools } from './LoopTools';
import { useCombinedPeaks } from './useCombinedPeaks';
import { useLoopControls } from './useLoopControls';
import { VideoOverlay } from './VideoOverlay';
import { fit, follow, type View } from './view';
import { formatTime, LoopOverlay, Overview, Ruler, Waveform } from './Waveform';

const PART_NAMES: Record<Part, string> = {
  vocals: 'Vocals',
  drums: 'Drums',
  bass: 'Bass',
  guitar: 'Guitar',
  piano: 'Piano',
  other: 'Other',
};

export function PlayerPhone({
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
  const { detail, state, engine, solo, error, beats, update, canUndo } = song;

  const [viewState, setViewState] = useState<{ id: string; view: View } | null>(null);
  const [displaySecond, setDisplaySecond] = useState(0);
  const [videoOpen, setVideoOpen] = useState(false);

  const lastFrame = useRef(0);
  const engineRef = useRef(engine);
  engineRef.current = engine;

  useEffect(() => {
    setVideoOpen(false);
  }, [id]);

  const duration = detail?.song.duration ?? 0;

  // The loop it was opened with: choosing another must not move the view.
  const opening = detail?.state.loop;
  const defaultView: View = opening ? fit(opening, duration) : { a: 0, b: duration };

  const view: View =
    viewState && detail && viewState.id === detail.song.id ? viewState.view : defaultView;

  const setView = useCallback(
    (next: View) => {
      if (!detail) return;
      setViewState({ id: detail.song.id, view: next });
    },
    [detail],
  );

  const peaks = useCombinedPeaks(detail, state, solo);
  const controls = useLoopControls({
    player,
    canUndo,
    duration,
    view,
    setView,
    centre: () => (view.a + view.b) / 2,
  });

  const handleFrame = useCallback(
    (t: number) => {
      const before = lastFrame.current;
      // Where the view last followed to, so that it finds its way back after a drag.
      if (!player.dragging) lastFrame.current = t;
      const whole = Math.max(0, Math.floor(t));
      setDisplaySecond((prev) => (prev === whole ? prev : whole));
      if (!player.playing || player.dragging || !detail) return;
      const next = follow(view, t, detail.song.duration, before);
      if (next !== view) setView(next);
    },
    [player.playing, player.dragging, detail, view, setView],
  );

  useEffect(() => {
    if (!engine) return;
    setDisplaySecond(Math.max(0, Math.floor(engine.position())));
  }, [engine]);

  // Pause immediately if the player leaves while audio is still running.
  useEffect(() => {
    return () => {
      if (engineRef.current?.playing) {
        engineRef.current.pause();
      }
    };
  }, []);

  useWakeLock(player.playing);

  if (!detail || !state || !engine) {
    return (
      <div className="player phone">
        <header className="phone-header">
          <IconButton icon="back" label="Back to library" onClick={onBack} />
        </header>
        {error && (
          <div className="player-error" role="alert">
            {error}
          </div>
        )}
        <p className="player-loading">Opening the song</p>
      </div>
    );
  }

  const anyHeard = PARTS.some((part) => (solo !== null ? part === solo : !state.parts[part].mute));
  const loopOn = Boolean(player.loop?.on);

  return (
    <div className="player phone">
      <header className="phone-header">
        <IconButton icon="back" label="Back to library" onClick={onBack} />
        <div className="phone-title-group">
          <h1 className="phone-title">{detail.song.title}</h1>
          {detail.song.artist && <p className="phone-artist">{detail.song.artist}</p>}
        </div>
        {player.buffering && (
          <span className="player-buffering" role="status">
            Loading
          </span>
        )}
        {detail.song.hasVideo && (
          <IconButton
            icon="video"
            label="Open video fullscreen"
            onClick={() => setVideoOpen(true)}
          />
        )}
      </header>

      {error && (
        <div className="player-error" role="alert">
          {error}
        </div>
      )}

      <div className="phone-wave">
        <Overview peaks={peaks} view={view} duration={duration} loop={player.loop} onView={setView} />
        <Ruler {...controls.ruler} />
        <div className="phone-wave-stage">
          <Waveform label="Song waveform" peaks={peaks} view={view} dim={!anyHeard} />
          <LoopOverlay view={view} loop={player.loop} position={player.position} onFrame={handleFrame} />
          <Gestures label="Loop and playhead" {...controls.gestures} />
        </div>
      </div>

      <LoopTools {...controls.tools} />

      <ul className="phone-parts">
        {PARTS.map((part) => {
          const partState = state.parts[part];
          const label = PART_NAMES[part];
          const muted = partState.mute;
          return (
            <li key={part} className="phone-part">
              <span className="phone-part-name">{label}</span>
              <input
                className="phone-part-volume"
                type="range"
                min={0}
                max={100}
                step={1}
                aria-label={`${label} volume`}
                value={Math.round(partState.volume * 100)}
                onChange={(event) => {
                  update({
                    parts: {
                      ...state.parts,
                      [part]: { ...partState, volume: Number(event.target.value) / 100 },
                    },
                  });
                }}
              />
              <IconButton
                icon="mute"
                label={`Mute ${part}`}
                className={muted ? 'mute on' : 'mute'}
                aria-pressed={muted}
                onClick={() => {
                  update({
                    parts: {
                      ...state.parts,
                      [part]: { ...partState, mute: !muted },
                    },
                  });
                }}
              />
            </li>
          );
        })}
      </ul>

      <footer className="phone-bar">
        <div className="phone-transport">
          <span className="phone-time">{`${formatTime(displaySecond)} / ${formatTime(duration)}`}</span>
          <IconButton
            icon="rewind"
            label="Back 5 seconds"
            onClick={player.back}
          />
          <IconButton
            icon={player.playing ? 'pause' : 'play'}
            label="Play or pause"
            hint="Space"
            className={player.playing ? 'play on' : 'play'}
            aria-pressed={player.playing}
            onClick={player.togglePlay}
          />
        </div>
        <div className="phone-controls">
          <label className="phone-speed">
            <span className="phone-speed-label">Speed</span>
            <input
              type="range"
              min={50}
              max={100}
              step={5}
              aria-label="Speed"
              value={state.speed}
              onChange={(event) => update({ speed: Number(event.target.value) })}
            />
            <span className="phone-speed-value">{`${state.speed}%`}</span>
          </label>
          <div className="phone-toggles">
            <IconButton
              icon="loop"
              label="Loop"
            hint="L"
              className={loopOn ? 'on' : undefined}
              aria-pressed={loopOn}
              disabled={!state.loop}
              onClick={player.toggleLoop}
            />
            <IconButton
              icon="click"
              label="Metronome click"
              className={state.click ? 'on' : undefined}
              aria-pressed={state.click}
              onClick={() => update({ click: !state.click })}
            />
            <Tempo beats={beats} speed={state.speed} position={player.position} />
          </div>
        </div>
      </footer>

      {detail.song.hasVideo && videoOpen && (
        <VideoOverlay
          src={api.videoUrl(detail.song.id)}
          engine={engine}
          playing={player.playing}
          speed={state.speed}
          loopOn={loopOn}
          hasLoop={Boolean(state.loop)}
          click={state.click}
          drumsMuted={state.parts.drums.mute}
          onTogglePlay={player.togglePlay}
          onBack={player.back}
          onToggleDrumsMute={() =>
            update({
              parts: {
                ...state.parts,
                drums: { ...state.parts.drums, mute: !state.parts.drums.mute },
              },
            })
          }
          onToggleLoop={player.toggleLoop}
          onToggleClick={() => update({ click: !state.click })}
          onSpeed={(speed) => update({ speed })}
          onClose={() => setVideoOpen(false)}
        />
      )}
    </div>
  );
}
