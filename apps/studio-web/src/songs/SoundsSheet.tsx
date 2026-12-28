import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { DEFAULT_MIX, type SongMix, type SongPart } from '@tempodojo/core-songlab';
import { Sheet } from '@tempodojo/ui-kit';
import './sounds-sheet.css';

export interface SoundsSheetProps {
  open: boolean;
  onClose(): void;
  mix: SongMix;
  drums: boolean;
  /** False when the song has no beats: the click's row is then replaced by a line of text. */
  hasBeats: boolean;
  /** While a slider moves; not stored yet. */
  onPreview(mix: SongMix): void;
  onChange(mix: SongMix): void;
  onDrums(on: boolean): void;
}

type SliderKey = SongPart | 'click';

const PARTS: readonly { key: SongPart; label: string }[] = [
  { key: 'vocals', label: 'Vocals' },
  { key: 'drums', label: 'Drums' },
  { key: 'bass', label: 'Bass' },
  { key: 'guitar', label: 'Guitar' },
  { key: 'piano', label: 'Piano' },
  { key: 'other', label: 'Other' },
];

function clampLevel(value: number | undefined, fallback = 100): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(100, Math.max(0, value));
}

function buildMix(baseMix: SongMix, key: SliderKey, value: number): SongMix {
  if (key === 'click') {
    return {
      ...baseMix,
      click: value > 0 ? true : baseMix.click,
      clickLevel: value,
    };
  }
  return {
    ...baseMix,
    levels: {
      ...baseMix.levels,
      [key]: value,
    },
  };
}

function SpeakerIcon({ muted }: { muted: boolean }) {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M11 5L6 9H2v6h4l5 4V5z" />
      {muted ? (
        <>
          <line x1="22" y1="9" x2="16" y2="15" />
          <line x1="16" y1="9" x2="22" y2="15" />
        </>
      ) : (
        <>
          <path d="M15.5 8.5a5 5 0 0 1 0 7" />
          <path d="M19 5a10 10 0 0 1 0 14" />
        </>
      )}
    </svg>
  );
}

interface SoundRowProps {
  label: string;
  value: number;
  muted: boolean;
  onMuteToggle(): void;
  onInput(value: number): void;
  onCommit(): void;
  onNativeChange(value: number): void;
}

function SoundRow({ label, value, muted, onMuteToggle, onInput, onCommit, onNativeChange }: SoundRowProps) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const nativeChangeRef = useRef(onNativeChange);
  nativeChangeRef.current = onNativeChange;

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    const handleChange = () => {
      nativeChangeRef.current(Number(el.value));
    };
    el.addEventListener('change', handleChange);
    return () => el.removeEventListener('change', handleChange);
  }, []);

  const rangeStyle = { '--fill': `${value}%` } as CSSProperties;

  return (
    <div className="sounds-row">
      <button
        type="button"
        className="sounds-mute"
        aria-label={`Mute ${label}`}
        aria-pressed={muted}
        onClick={onMuteToggle}
      >
        <SpeakerIcon muted={muted} />
      </button>
      <label htmlFor={inputId} className="sounds-label">
        {label}
      </label>
      <input
        ref={inputRef}
        id={inputId}
        type="range"
        className="sounds-range"
        min={0}
        max={100}
        step={5}
        value={value}
        data-muted={muted ? 'true' : undefined}
        style={rangeStyle}
        aria-valuetext={muted ? 'Muted' : `${value} %`}
        onInput={(e) => onInput(Number(e.currentTarget.value))}
        onChange={() => undefined}
        onPointerUp={onCommit}
        onKeyUp={onCommit}
        onBlur={onCommit}
      />
      <output htmlFor={inputId} className="sounds-value">
        {value}
      </output>
    </div>
  );
}

/** Sheet for adjusting split part volumes, the song's beat click, and resetting the mix. */
export function SoundsSheet({
  open,
  onClose,
  mix,
  drums,
  hasBeats,
  onPreview,
  onChange,
  onDrums,
}: SoundsSheetProps) {
  const rememberedRef = useRef<Partial<Record<SliderKey, number>>>({});
  const dirtyRef = useRef<{ key: SliderKey; mix: SongMix } | null>(null);
  const lastCommittedRef = useRef<Partial<Record<SliderKey, number>>>({});
  const [drafts, setDrafts] = useState<Partial<Record<SliderKey, number>>>({});

  const propsRef = useRef({ mix, drums, onPreview, onChange, onDrums });
  propsRef.current = { mix, drums, onPreview, onChange, onDrums };

  useEffect(() => {
    if (!open) {
      rememberedRef.current = {};
      dirtyRef.current = null;
      lastCommittedRef.current = {};
      setDrafts({});
    }
  }, [open]);

  useEffect(() => {
    dirtyRef.current = null;
    lastCommittedRef.current = {};
    setDrafts({});
  }, [mix]);

  const rawLevel = (key: SliderKey): number => {
    const draft = drafts[key];
    if (draft !== undefined) return draft;
    if (key === 'click') return clampLevel(mix.clickLevel, DEFAULT_MIX.clickLevel);
    return clampLevel(mix.levels[key], 100);
  };

  const clearDraft = (key: SliderKey) => {
    if (dirtyRef.current?.key === key) dirtyRef.current = null;
    delete lastCommittedRef.current[key];
    setDrafts((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const handleInput = (key: SliderKey, raw: number) => {
    const value = clampLevel(raw, key === 'click' ? DEFAULT_MIX.clickLevel : 100);
    delete lastCommittedRef.current[key];
    setDrafts((prev) => ({ ...prev, [key]: value }));
    const nextMix = buildMix(propsRef.current.mix, key, value);
    dirtyRef.current = { key, mix: nextMix };
    if (key === 'drums' && value > 0 && !propsRef.current.drums) {
      propsRef.current.onDrums(true);
    }
    propsRef.current.onPreview(nextMix);
  };

  const handleCommit = (key: SliderKey) => {
    const dirty = dirtyRef.current;
    if (!dirty || dirty.key !== key) return;
    dirtyRef.current = null;
    const committedValue =
      key === 'click' ? dirty.mix.clickLevel : clampLevel(dirty.mix.levels[key], 100);
    lastCommittedRef.current[key] = committedValue;
    propsRef.current.onChange(dirty.mix);
  };

  const handleNativeChange = (key: SliderKey, raw: number) => {
    const value = clampLevel(raw, key === 'click' ? DEFAULT_MIX.clickLevel : 100);
    const dirty = dirtyRef.current;
    if (dirty && dirty.key === key) {
      handleCommit(key);
      return;
    }
    if (lastCommittedRef.current[key] === value) return;
    lastCommittedRef.current[key] = value;
    setDrafts((prev) => ({ ...prev, [key]: value }));
    if (key === 'drums' && value > 0 && !propsRef.current.drums) {
      propsRef.current.onDrums(true);
    }
    propsRef.current.onChange(buildMix(propsRef.current.mix, key, value));
  };

  const handleMuteToggle = (key: SliderKey) => {
    const current = rawLevel(key);
    clearDraft(key);

    if (key === 'drums') {
      if (!drums) {
        onDrums(true);
        if (current === 0) {
          const restore = rememberedRef.current.drums || 100;
          delete rememberedRef.current.drums;
          onChange({ ...mix, levels: { ...mix.levels, drums: restore } });
        }
        return;
      }
      if (current === 0) {
        const restore = rememberedRef.current.drums || 100;
        delete rememberedRef.current.drums;
        onChange({ ...mix, levels: { ...mix.levels, drums: restore } });
        return;
      }
      onDrums(false);
      return;
    }

    if (key === 'click') {
      if (!mix.click || current === 0) {
        if (current === 0) {
          const restore = rememberedRef.current.click || 100;
          delete rememberedRef.current.click;
          onChange({ ...mix, click: true, clickLevel: restore });
        } else {
          onChange({ ...mix, click: true });
        }
        return;
      }
      onChange({ ...mix, click: false });
      return;
    }

    if (current > 0) {
      rememberedRef.current[key] = current;
      onChange({ ...mix, levels: { ...mix.levels, [key]: 0 } });
    } else {
      const restore = rememberedRef.current[key] || 100;
      delete rememberedRef.current[key];
      onChange({ ...mix, levels: { ...mix.levels, [key]: restore } });
    }
  };

  const handleReset = () => {
    rememberedRef.current = {};
    dirtyRef.current = null;
    lastCommittedRef.current = {};
    setDrafts({});
    onChange(DEFAULT_MIX);
  };

  const clickRaw = rawLevel('click');
  const clickDraft = drafts.click;
  const clickValue = clickDraft !== undefined ? clickDraft : mix.click ? clickRaw : 0;
  const clickMuted = clickDraft !== undefined ? clickDraft === 0 : !mix.click || clickRaw === 0;

  return (
    <Sheet open={open} title="Sounds" onClose={onClose}>
      <div className="sounds-sheet">
        <ul className="sounds-list">
          {PARTS.map(({ key, label }) => {
            const raw = rawLevel(key);
            const draft = drafts[key];
            const isDrums = key === 'drums';
            const value = isDrums
              ? draft !== undefined
                ? draft
                : drums
                  ? raw
                  : 0
              : raw;
            const muted = isDrums
              ? draft !== undefined
                ? draft === 0
                : !drums || raw === 0
              : raw === 0;

            return (
              <li key={key}>
                <SoundRow
                  label={label}
                  value={value}
                  muted={muted}
                  onMuteToggle={() => handleMuteToggle(key)}
                  onInput={(next) => handleInput(key, next)}
                  onCommit={() => handleCommit(key)}
                  onNativeChange={(next) => handleNativeChange(key, next)}
                />
              </li>
            );
          })}
        </ul>

        <div className="sounds-click">
          {hasBeats ? (
            <>
              <SoundRow
                label="Click"
                value={clickValue}
                muted={clickMuted}
                onMuteToggle={() => handleMuteToggle('click')}
                onInput={(next) => handleInput('click', next)}
                onCommit={() => handleCommit('click')}
                onNativeChange={(next) => handleNativeChange('click', next)}
              />
              <p className="sounds-note">
                The click follows the song&apos;s own beat, also when it is slowed down.
              </p>
            </>
          ) : (
            <p className="sounds-note">
              STEM found no beats in this song, so there is no click.
            </p>
          )}
        </div>

        <button type="button" className="sounds-reset" onClick={handleReset}>
          Reset
        </button>
      </div>
    </Sheet>
  );
}
