import { useEffect, useState } from 'react';
import { VOICES } from '@tempodojo/audio-web';
import {
  clickPreset2and4,
  DEFAULT_SETTINGS,
  defaultBeatUnit,
  pulsesPerBar,
  type Meter,
  type MetronomeSettings,
  type Subdivision,
  type SubdivisionLevel,
  withMeter,
} from '@tempodojo/core-metronome';
import { Sheet } from '@tempodojo/ui-kit';
import { noteName } from './click-notation';

const MIN_BEATS = 1;
const MAX_BEATS = 16;
const DENOMINATORS = [2, 4, 8] as const;

const SUBDIVISIONS: readonly Subdivision[] = [1, 2, 3, 4, 5, 6];

const capitalise = (s: string) => s[0].toUpperCase() + s.slice(1);

const SUBDIVISION_LEVELS: readonly { value: SubdivisionLevel; label: string }[] = [
  { value: 'normal', label: 'Normal' },
  { value: 'ghost', label: 'Ghost' },
  { value: 'mute', label: 'Mute' },
];

const COUNT_IN_OPTIONS: readonly { value: 0 | 1 | 2; label: string }[] = [
  { value: 0, label: 'None' },
  { value: 1, label: '1 bar' },
  { value: 2, label: '2 bars' },
];

export interface SettingsSheetProps {
  open: boolean;
  settings: MetronomeSettings;
  onChange: (patch: Partial<MetronomeSettings>) => void;
  onClose: () => void;
}

/** Modal sheet for configuring meter, subdivision, click sound and count-in. */
export function SettingsSheet({ open, settings, onChange, onClose }: SettingsSheetProps) {
  const { beatsPerBar, denominator, beatUnit } = settings.meter;

  /** What a button that sets many notes at once replaced, until the sheet closes or the bar changes. */
  const [before, setBefore] = useState<Partial<MetronomeSettings> | null>(null);
  const bar = `${pulsesPerBar(settings.meter)} ${settings.subdivision}`;
  useEffect(() => setBefore(null), [open, bar]);
  const setMany = (patch: Partial<MetronomeSettings>) => {
    const { accents, between, subdivisionLevel } = settings;
    setBefore({ accents, between, subdivisionLevel });
    onChange(patch);
  };

  const updateMeter = (meter: Meter) => onChange(withMeter(settings, meter));

  const handleBeatsChange = (n: number) => {
    const nextBeatUnit =
      beatUnit === 'dotted-quarter' && denominator === 8 && n % 3 === 0
        ? 'dotted-quarter'
        : defaultBeatUnit(denominator);
    updateMeter({ beatsPerBar: n, denominator, beatUnit: nextBeatUnit });
  };

  const handleDenominatorChange = (d: 2 | 4 | 8) => {
    updateMeter({ beatsPerBar, denominator: d, beatUnit: defaultBeatUnit(d) });
  };

  const showDottedQuarter = denominator === 8 && beatsPerBar % 3 === 0;

  return (
    <Sheet open={open} title="Meter and sound" onClose={onClose}>
      <section className="field">
        <h3 className="field-label">Beats per bar</h3>
        <div className="stepper">
          <button
            type="button"
            aria-label="Fewer beats"
            disabled={beatsPerBar <= MIN_BEATS}
            onClick={() => handleBeatsChange(beatsPerBar - 1)}
          >
            −
          </button>
          <output className="stepper-value">{beatsPerBar}</output>
          <button
            type="button"
            aria-label="More beats"
            disabled={beatsPerBar >= MAX_BEATS}
            onClick={() => handleBeatsChange(beatsPerBar + 1)}
          >
            +
          </button>
        </div>
      </section>

      <section className="field">
        <h3 className="field-label">Note value</h3>
        <div className="segmented" role="radiogroup" aria-label="Note value">
          {DENOMINATORS.map((d) => (
            <label key={d}>
              <input
                type="radio"
                name="denominator"
                value={d}
                checked={denominator === d}
                onChange={() => handleDenominatorChange(d)}
              />
              <span>{d}</span>
            </label>
          ))}
        </div>
        {showDottedQuarter && (
          <label className="check">
            <input
              type="checkbox"
              checked={beatUnit === 'dotted-quarter'}
              onChange={(e) =>
                updateMeter({
                  beatsPerBar,
                  denominator,
                  beatUnit: e.target.checked ? 'dotted-quarter' : 'eighth',
                })
              }
            />
            <span>Dotted-quarter pulse</span>
          </label>
        )}
      </section>

      <section className="field">
        <h3 className="field-label">Accents</h3>
        <p className="field-note">Tap the notes on the Click screen to set how loud each one is. In a dense bar, tap a beat first.</p>
        <div className="accent-actions">
          <button type="button" className="text-button" onClick={() => setMany({ accents: clickPreset2and4(settings.meter) })}>
            Click on 2 and 4
          </button>
          <button
            type="button"
            className="text-button"
            onClick={() =>
              setMany({
                accents: settings.accents.map((_, i) => (i === 0 ? 'accent' : 'normal')),
                between: null,
                subdivisionLevel: DEFAULT_SETTINGS.subdivisionLevel,
              })
            }
          >
            Plain bar
          </button>
          {before && (
            <button
              type="button"
              className="text-button"
              onClick={() => {
                onChange(before);
                setBefore(null);
              }}
            >
              Undo
            </button>
          )}
        </div>
      </section>

      <section className="field">
        <h3 className="field-label">Subdivision</h3>
        <div className="segmented" role="radiogroup" aria-label="Subdivision">
          {SUBDIVISIONS.map((sub) => (
            <label key={sub}>
              <input
                type="radio"
                name="subdivision"
                value={sub}
                checked={settings.subdivision === sub}
                onChange={() => onChange({ subdivision: sub })}
              />
              <span>{capitalise(noteName(beatUnit, sub))}</span>
            </label>
          ))}
        </div>
      </section>

      <section className="field">
        <h3 className="field-label">Subdivision clicks</h3>
        <div className="segmented" role="radiogroup" aria-label="Subdivision clicks">
          {SUBDIVISION_LEVELS.map((level) => (
            <label key={level.value}>
              <input
                type="radio"
                name="subdivisionLevel"
                value={level.value}
                checked={!settings.between && settings.subdivisionLevel === level.value}
                onChange={() => setMany({ subdivisionLevel: level.value, between: null })}
              />
              <span>{level.label}</span>
            </label>
          ))}
        </div>
        {settings.between && <p className="field-note">You have set the notes one by one. Choosing a level sets them all.</p>}
      </section>

      <section className="field">
        <h3 className="field-label">Sound</h3>
        <div className="segmented" role="radiogroup" aria-label="Sound">
          {VOICES.map((voice) => (
            <label key={voice.id}>
              <input
                type="radio"
                name="soundId"
                value={voice.id}
                checked={settings.soundId === voice.id}
                onChange={() => onChange({ soundId: voice.id })}
              />
              <span>{voice.label}</span>
            </label>
          ))}
        </div>
      </section>

      <section className="field">
        <h3 className="field-label">Count-in</h3>
        <div className="segmented" role="radiogroup" aria-label="Count-in">
          {COUNT_IN_OPTIONS.map((opt) => (
            <label key={opt.value}>
              <input
                type="radio"
                name="countInBars"
                value={opt.value}
                checked={settings.countInBars === opt.value}
                onChange={() => onChange({ countInBars: opt.value })}
              />
              <span>{opt.label}</span>
            </label>
          ))}
        </div>
      </section>
    </Sheet>
  );
}
