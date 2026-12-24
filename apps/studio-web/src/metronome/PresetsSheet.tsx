import { useCallback, useEffect, useState } from 'react';
import type { MetronomeSettings, Preset, PresetRepository } from '@tempodojo/core-metronome';
import { Sheet } from '@tempodojo/ui-kit';
import { noteName } from './click-notation';

export interface PresetsSheetProps {
  open: boolean;
  repo: PresetRepository;
  current: MetronomeSettings;
  onLoad: (preset: Preset) => void;
  /** The setup on the screen is now this preset. */
  onSaved?: (preset: Preset) => void;
  /** The preset the screen was loaded from, when it has been changed since. */
  edited?: { id: string; name: string } | null;
  onClose: () => void;
  now?: () => number;
  makeId?: () => string;
  confirm?: (message: string) => boolean;
}

export function PresetsSheet({
  open,
  repo,
  current,
  onLoad,
  onSaved,
  edited,
  onClose,
  now = Date.now,
  makeId = () => crypto.randomUUID(),
  confirm = window.confirm,
}: PresetsSheetProps) {
  const [presets, setPresets] = useState<Preset[]>([]);
  const [name, setName] = useState('');

  const reload = useCallback(async () => {
    const list = await repo.list();
    setPresets(list);
  }, [repo]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    repo.list().then((list) => {
      if (!cancelled) {
        setPresets(list);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [open, repo]);

  const trimmedName = name.trim();

  const [error, setError] = useState<string | null>(null);
  useEffect(() => setError(null), [open]);

  const store = async (id: string, presetName: string) => {
    const preset: Preset = { id, name: presetName, settings: current, updatedAt: now() };
    try {
      await repo.save(preset);
      await reload();
    } catch {
      setError("Couldn't save the preset. Your setup is still on the Click screen.");
      return false;
    }
    setError(null);
    onSaved?.(preset);
    return true;
  };

  const handleSave = async () => {
    if (!trimmedName) return;
    if (await store(makeId(), trimmedName)) setName('');
  };

  const handleDelete = async (preset: Preset) => {
    if (!confirm(`Delete the preset ${preset.name}?`)) return;
    try {
      await repo.remove(preset.id);
      await reload();
      setError(null);
    } catch {
      setError(`Couldn't delete ${preset.name}. Try again.`);
    }
  };

  return (
    <Sheet open={open} title="Presets" onClose={onClose}>
      <section className="field">
        <label className="num">
          <span>Preset name</span>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <button
          type="button"
          className="text-button"
          disabled={trimmedName.length === 0}
          onClick={handleSave}
        >
          Save preset
        </button>
        {edited && (
          <button type="button" className="text-button" onClick={() => void store(edited.id, edited.name)}>
            Update {edited.name}
          </button>
        )}
        {error && (
          <p role="alert" className="field-note">
            {error}
          </p>
        )}
      </section>

      <section className="field">
        <h3 className="field-label">Saved</h3>
        {presets.length === 0 ? (
          <p className="empty-note">No presets yet. Save the current setup to reuse it.</p>
        ) : (
          <ul className="row-list">
            {presets.map((preset) => {
              const { bpm, meter, subdivision, between } = preset.settings;
              const notes = `${noteName(meter.beatUnit, subdivision)}${between ? ', own accents' : ''}`;
              return (
                <li key={preset.id}>
                  <span className="row-title">{preset.name}</span>
                  <span className="row-meta">{`${Math.round(bpm)} BPM · ${meter.beatsPerBar}/${meter.denominator}`}</span>
                  <span className="row-meta">{notes}</span>
                  <button
                    type="button"
                    className="text-button"
                    aria-label={`Load ${preset.name}`}
                    onClick={() => onLoad(preset)}
                  >
                    Load
                  </button>
                  <button
                    type="button"
                    className="text-button row-delete"
                    aria-label={`Delete ${preset.name}`}
                    onClick={() => handleDelete(preset)}
                  >
                    Delete
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </Sheet>
  );
}
