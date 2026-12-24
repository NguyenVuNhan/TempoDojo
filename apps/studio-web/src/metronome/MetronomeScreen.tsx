import { useMemo, useRef, useState, type ReactNode } from 'react';
import { WebAudioMetronome } from '@tempodojo/audio-web';
import { cycleNote, DEFAULT_SETTINGS, isBarMuted, MAX_BPM, MIN_BPM, normalizeSettings, type MetronomeSettings } from '@tempodojo/core-metronome';
import { createDexiePresetRepository } from '@tempodojo/storage';
import { Dock, MuteButton } from '../hud/Dock';
import { Nudges, tempoNudgeLabel } from '../hud/Nudges';
import { StatusLine } from '../hud/StatusLine';
import { useClickMute } from '../hud/useClickMute';
import { useKeyboardTransport } from '../platform/useKeyboardTransport';
import { useWakeLock } from '../platform/useWakeLock';
import { noteName } from './click-notation';
import { ClickStaff } from './ClickStaff';
import { PresetsSheet } from './PresetsSheet';
import { SettingsSheet } from './SettingsSheet';
import { TrainerSheet } from './TrainerSheet';
import { SoundBanner } from '../platform/SoundBanner';
import { useSoundState } from '../platform/useSoundState';
import { useMetronome, type MetronomeDeps, type MetronomeOptions } from './useMetronome';
import { usePracticeTimer } from './usePracticeTimer';

const DRAG_PX_PER_BPM = 8;

let defaultDeps: MetronomeDeps | null = null;
function getDefaultDeps(): MetronomeDeps {
  defaultDeps ??= { engine: new WebAudioMetronome(), repo: createDexiePresetRepository() };
  return defaultDeps;
}

export interface MetronomeScreenProps {
  deps?: MetronomeDeps;
  /** Receives every play/stop for the practice log. */
  onTransport?: MetronomeOptions['onTransport'];
  /** One-time notice shown above the transport (the Apple sound tip). */
  tip?: ReactNode;
}

type SheetName = 'settings' | 'trainer' | 'presets';

const clock = (totalSec: number) => {
  const mm = Math.floor(totalSec / 60);
  const ss = totalSec % 60;
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
};

function trainerSummary(s: MetronomeSettings, countdownSec: number | null): string {
  const parts: string[] = [];
  const up = s.automator.speedUp;
  if (up) parts.push(`speed-up ${up.startBpm} → ${up.targetBpm}`);
  const gap = s.automator.gap;
  if (gap) parts.push(`gap ${gap.barsOn} on / ${gap.barsOff} off`);
  if (countdownSec !== null) parts.push(`timer ${Math.round(countdownSec / 60)} min`);
  return parts.length ? parts.join(' · ') : 'off';
}

export function MetronomeScreen({ deps, onTransport, tip }: MetronomeScreenProps) {
  const resolved = useMemo(() => deps ?? getDefaultDeps(), [deps]);
  const click = useClickMute(resolved.engine);
  const metronomeDeps = useMemo(() => ({ engine: click.engine, repo: resolved.repo }), [click.engine, resolved.repo]);
  const m = useMetronome(metronomeDeps, { onTransport });
  const { settings, position, playing } = m;
  const sound = useSoundState(resolved.engine, playing);
  const [sheet, setSheet] = useState<SheetName | null>(null);
  /** The loaded preset, and its settings as the metronome holds them, to tell when they have been changed since. */
  const [preset, setPreset] = useState<{ id: string; name: string; as: string } | null>(null);
  const edited = preset !== null && JSON.stringify(settings) !== preset.as;
  const [countdownSec, setCountdownSec] = useState<number | null>(null);
  const timer = usePracticeTimer({ playing, countdownSec, onCountdownEnd: m.stop });
  useWakeLock(playing);
  const [taps, setTaps] = useState(0);
  const { speedUp } = settings.automator;
  // The speed-up trainer sets the tempo from its own start; a pad would only change a number nobody hears.
  const nudge = (delta: number) => {
    if (!speedUp) m.nudge(delta);
  };
  const tap = () => {
    if (speedUp) return;
    m.tap();
    setTaps((n) => n + 1);
  };
  useKeyboardTransport({ toggle: m.toggle, nudge, tap });
  const shownBpm = Math.round(playing && position ? position.bpm : (speedUp?.startBpm ?? settings.bpm));

  /** The notes between beats as they were in each subdivision, so trying another one doesn't lose them. */
  const patterns = useRef(new Map<number, Pick<MetronomeSettings, 'between' | 'subdivisionLevel'>>());
  const changeSettings = (patch: Partial<MetronomeSettings>) => {
    const { subdivision, between, subdivisionLevel, accents } = settings;
    if (patch.subdivision === undefined || patch.subdivision === subdivision) {
      m.setSettings(patch);
      return;
    }
    patterns.current.set(subdivision, { between, subdivisionLevel });
    const kept = patterns.current.get(patch.subdivision);
    const fits = kept?.between?.length === accents.length * (patch.subdivision - 1);
    m.setSettings(kept && fits ? { ...patch, ...kept } : patch);
  };

  const drag = useRef<{ y: number; bpm: number; id: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (speedUp) return;
    drag.current = { y: e.clientY, bpm: Math.round(settings.bpm), id: e.pointerId };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const steps = Math.round((d.y - e.clientY) / DRAG_PX_PER_BPM);
    if (d.bpm + steps !== Math.round(settings.bpm)) m.setSettings({ bpm: d.bpm + steps });
  };
  const endDrag = () => {
    drag.current = null;
  };
  const onWheel = (e: React.WheelEvent) => nudge(e.deltaY < 0 ? 1 : -1);
  const onSliderKey = (e: React.KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowLeft: -1, Home: MIN_BPM - MAX_BPM, End: MAX_BPM - MIN_BPM }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    nudge(step);
  };

  const live = playing && position && !position.countIn ? position : null;
  const counting = playing && position?.countIn ? position.pulse : null;
  const silent = live !== null && isBarMuted(settings.automator.gap, live.bar);
  const where = !playing || !position ? 'Ready' : position.countIn ? `Count-in ${position.pulse + 1}` : `Bar ${position.bar + 1}${silent ? ' silent' : ''}`;
  const time = timer.remainingSec !== null ? `${clock(timer.remainingSec)} left` : clock(timer.elapsedSec);

  return (
    <main className="hud-screen click-screen" data-playing={playing}>
      <StatusLine soundId={settings.soundId} />

      <section className="hero" aria-label="Tempo">
        <div className="hero-tempo">
          <div
            className="bpm"
            data-testid="bpm-readout"
            role="slider"
            aria-label="Tempo, drag up or down"
            aria-valuemin={20}
            aria-valuemax={400}
            aria-valuenow={shownBpm}
            aria-valuetext={`${shownBpm} BPM${speedUp ? ', set by the trainer' : ''}`}
            aria-disabled={speedUp !== null}
            onKeyDown={onSliderKey}
            tabIndex={0}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onWheel={onWheel}
          >
            <span className="bpm-value">{shownBpm}</span>
            <span className="visually-hidden">BPM</span>
          </div>
          <div className="hero-meta">
            <span className="hero-unit" aria-hidden="true">
              BPM
            </span>
            <button type="button" className="signature" onClick={() => setSheet('settings')}>
              <span className="visually-hidden">Edit meter: </span>
              <span className="signature-meter">
                {settings.meter.beatsPerBar}/{settings.meter.denominator}
              </span>
              <span className="signature-sub">{noteName(settings.meter.beatUnit, settings.subdivision)}</span>
            </button>
          </div>
        </div>
        <div className="hero-divider" aria-hidden="true" />
        <Nudges onNudge={nudge} label={tempoNudgeLabel} disabled={speedUp !== null} />
      </section>

      <ClickStaff
        settings={settings}
        livePulse={live?.pulse ?? counting}
        silent={silent}
        onCycle={(beat, sub) => m.setSettings((s) => cycleNote(s, beat, sub))}
      />

      <section className="deck" aria-label="Session">
        {!sound.blocked && tip}
        <div className="deck-section">
          <p className="counters" aria-live="off">
            <span>{where}</span>
            <span>
              {timer.remainingSec === null && <span className="visually-hidden">Time played </span>}
              {time}
            </span>
          </p>
        </div>
        <header className="deck-row">
          <span className="deck-row-text">{preset ? `${preset.name}${edited ? ' (edited)' : ''}` : 'No preset loaded'}</span>
          <button type="button" className="text-button deck-preset-btn" onClick={() => setSheet('presets')}>
            Presets
          </button>
        </header>
        <button type="button" className="deck-row deck-row-button" onClick={() => setSheet('trainer')}>
          Trainer: {trainerSummary(settings, countdownSec)}
        </button>
      </section>

      <Dock
        playing={playing}
        onToggle={m.toggle}
        onTap={tap}
        taps={taps}
        tapDisabled={speedUp !== null}
        secondary={<MuteButton muted={click.muted} onToggle={click.toggleMute} />}
        notice={<SoundBanner blocked={sound.blocked} onResume={() => void sound.resume()} />}
      />

      <SettingsSheet open={sheet === 'settings'} settings={settings} onChange={changeSettings} onClose={() => setSheet(null)} />
      <TrainerSheet
        open={sheet === 'trainer'}
        settings={settings}
        onChange={m.setSettings}
        countdownSec={countdownSec}
        onCountdownChange={(sec) => {
          setCountdownSec(sec);
          timer.reset();
        }}
        onClose={() => setSheet(null)}
      />
      <PresetsSheet
        open={sheet === 'presets'}
        repo={resolved.repo}
        current={settings}
        edited={edited ? preset : null}
        onSaved={(saved) => setPreset({ id: saved.id, name: saved.name, as: JSON.stringify(settings) })}
        onLoad={(chosen) => {
          const loaded = normalizeSettings({ ...DEFAULT_SETTINGS, ...chosen.settings });
          m.setSettings(loaded);
          patterns.current.clear();
          setPreset({ id: chosen.id, name: chosen.name, as: JSON.stringify(loaded) });
          setSheet(null);
        }}
        onClose={() => setSheet(null)}
      />
    </main>
  );
}
