import { useState } from 'react';
import { MAX_BPM, MIN_BPM } from '@tempodojo/core-metronome';
import { originalBpm } from '@tempodojo/core-songlab';
import type { AudioPlayer } from '@tempodojo/stem-player';
import { Sheet } from '@tempodojo/ui-kit';
import { TapButton } from '../hud/Dock';
import { useTaps } from '../hud/useTaps';

export interface BeatDraft {
  bpm: number | null;
  oneSec: number | null;
}

interface Props extends BeatDraft {
  player: AudioPlayer;
  rate: number;
  playing: boolean;
  onToggle(): void;
  onChange(beat: BeatDraft): void;
  onSave(): void;
  onClose(): void;
}

export function AudioBeatSheet({ player, rate, playing, bpm, oneSec, onToggle, onChange, onSave, onClose }: Props) {
  const [input, setInput] = useState(String(bpm ?? ''));
  function enter(text: string) {
    setInput(text);
    const value = Number(text);
    onChange({ bpm: value >= MIN_BPM && value <= MAX_BPM ? value : null, oneSec });
  }
  // Two decimals keep the click within 25 ms over five minutes at 120 BPM.
  const { tap, taps } = useTaps((heard) => enter(String(Math.round(originalBpm(heard, rate) * 100) / 100)));
  const last = player.duration() - 1 / 44100;
  const mark = (t: number) => onChange({ bpm, oneSec: Math.max(0, Math.min(last, t)) });

  return (
    <Sheet open title="Set beat" doneLabel="Cancel" onClose={onClose}>
      <section className="field audio-beat">
        <label className="num">
          <span>Song BPM</span>
          <input type="number" inputMode="decimal" step="any" min={MIN_BPM} max={MAX_BPM}
            value={input} onChange={(e) => enter(e.target.value)} />
        </label>
        <TapButton onTap={tap} taps={taps} />
        <p className="deck-hint">Tap One on the first beat of a bar. Listen for the click.</p>
        <div className="beat-actions">
          <button type="button" className="text-button" onClick={onToggle}>{playing ? 'Pause' : 'Play'}</button>
          <button type="button" className="text-button"
            onPointerDown={(e) => { if (e.button === 0) mark(player.time()); }}
            onClick={(e) => { if (e.detail === 0) mark(player.time()); }}>One</button>
        </div>
        <BeatAdjustment time={oneSec} last={last} onChange={mark} label="One time">
          {oneSec === null ? '—' : oneSec.toFixed(2) + ' s'}
        </BeatAdjustment>
        <p className="deck-hint">The click keeps a steady beat. If the song speeds up, set One again.</p>
        <button type="button" className="song-name-save" disabled={bpm === null} onClick={onSave}>Save</button>
      </section>
    </Sheet>
  );
}

interface AdjustmentProps {
  time: number | null;
  last: number;
  label: string;
  children: string;
  onChange(time: number): void;
}

export function BeatAdjustment({ time, last, label, children, onChange }: AdjustmentProps) {
  return (
    <div className="beat-actions">
      <button type="button" className="text-button" disabled={time === null || time <= 0}
        onClick={() => time !== null && onChange(Math.max(0, time - 0.01))}>Earlier</button>
      <output aria-label={label}>{children}</output>
      <button type="button" className="text-button" disabled={time === null || time >= last}
        onClick={() => time !== null && onChange(Math.min(last, time + 0.01))}>Later</button>
    </div>
  );
}
