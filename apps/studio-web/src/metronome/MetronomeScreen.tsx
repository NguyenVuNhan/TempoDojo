import { useMemo, useRef, useState, type ReactNode } from 'react';
import { WebAudioMetronome } from '@tempodojo/audio-web';
import { cycleNote, DEFAULT_SETTINGS, isBarMuted, normalizeSettings, type MetronomeSettings } from '@tempodojo/core-metronome';
import { createDexiePresetRepository } from '@tempodojo/storage';
import { BeatFrame } from '../hud/BeatFrame';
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

function trainerSummary(s: MetronomeSettings): string {
  const parts: string[] = [];
  const up = s.automator.speedUp;
  if (up) parts.push(`speed-up ${up.startBpm} → ${up.targetBpm}`);
  const gap = s.automator.gap;
  if (gap) parts.push(`gap ${gap.barsOn} on / ${gap.barsOff} off`);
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
  const [presetName, setPresetName] = useState<string | null>(null);
  /** The loaded preset as the metronome holds it, to tell when it has been changed since. */
  const [loadedAs, setLoadedAs] = useState('');
  const [countdownSec, setCountdownSec] = useState<number | null>(null);
  const timer = usePracticeTimer({ playing, countdownSec, onCountdownEnd: m.stop });
  useWakeLock(playing);
  const [taps, setTaps] = useState(0);
  const tap = () => {
    m.tap();
    setTaps((n) => n + 1);
  };
  useKeyboardTransport({ toggle: m.toggle, nudge: m.nudge, tap });
  const shownBpm = Math.round(playing && position && !position.countIn ? position.bpm : settings.bpm);

  const drag = useRef<{ y: number; bpm: number; id: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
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
  const onWheel = (e: React.WheelEvent) => m.nudge(e.deltaY < 0 ? 1 : -1);

  const live = playing && position && !position.countIn ? position : null;
  const silent = live !== null && isBarMuted(settings.automator.gap, live.bar);
  const where = !playing || !position ? 'Ready' : position.countIn ? 'Count-in' : `Bar ${position.bar + 1}${silent ? ' silent' : ''}`;
  const timeLabel = timer.remainingSec !== null ? 'Time left' : 'Time played';
  const time = timer.remainingSec !== null ? `${clock(timer.remainingSec)} left` : clock(timer.elapsedSec);

  return (
    <main className="hud-screen click-screen" data-playing={playing}>
      <BeatFrame beat={playing && position ? String(position.bar) : null} />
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
        <Nudges onNudge={m.nudge} label={tempoNudgeLabel} />
      </section>

      <ClickStaff
        settings={settings}
        livePulse={live?.pulse ?? null}
        silent={silent}
        onCycle={(beat, sub) => m.setSettings((s) => cycleNote(s, beat, sub))}
      />

      <section className="deck" aria-label="Session">
        {!sound.blocked && tip}
        <div className="deck-section">
          <p className="counters" aria-live="off">
            <span>{where}</span>
            <span>
              <span className="visually-hidden">{timeLabel} </span>
              {time}
            </span>
          </p>
        </div>
        <header className="deck-row">
          <span className="deck-row-text">{presetName ? `${presetName}${JSON.stringify(settings) === loadedAs ? '' : ' (edited)'}` : 'No preset loaded'}</span>
          <button type="button" className="text-button deck-preset-btn" onClick={() => setSheet('presets')}>
            Presets
          </button>
        </header>
        <button type="button" className="deck-row deck-row-button" onClick={() => setSheet('trainer')}>
          Trainer: {trainerSummary(settings)}
        </button>
      </section>

      <Dock
        playing={playing}
        onToggle={m.toggle}
        onTap={tap}
        taps={taps}
        secondary={<MuteButton muted={click.muted} onToggle={click.toggleMute} />}
        notice={<SoundBanner blocked={sound.blocked} onResume={() => void sound.resume()} />}
      />

      <SettingsSheet open={sheet === 'settings'} settings={settings} onChange={m.setSettings} onClose={() => setSheet(null)} />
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
        onLoad={(preset) => {
          const loaded = normalizeSettings({ ...DEFAULT_SETTINGS, ...preset.settings });
          m.setSettings(loaded);
          setPresetName(preset.name);
          setLoadedAs(JSON.stringify(loaded));
          setSheet(null);
        }}
        onClose={() => setSheet(null)}
      />
    </main>
  );
}
