import { useState } from 'react';

export interface NumberFieldProps {
  value: number;
  min: number;
  max: number;
  /** Receives whole numbers inside min–max only. */
  onCommit: (value: number) => void;
}

/**
 * Number input that can be typed into. A value in range applies at once; anything else ("8" on the way to "80",
 * or an empty box) stays as a draft and is put right when the field is left.
 */
export function NumberField({ value, min, max, onCommit }: NumberFieldProps) {
  const [draft, setDraft] = useState<string | null>(null);

  const settle = () => {
    if (draft === null) return;
    setDraft(null);
    const n = Number(draft);
    if (draft.trim() === '' || !Number.isFinite(n)) return;
    const next = Math.min(max, Math.max(min, Math.round(n)));
    if (next !== value) onCommit(next);
  };

  return (
    <input
      type="number"
      inputMode="numeric"
      min={min}
      max={max}
      value={draft ?? value}
      onChange={(e) => {
        const raw = e.target.value;
        const n = Number(raw);
        if (raw.trim() !== '' && Number.isInteger(n) && n >= min && n <= max) {
          setDraft(null);
          onCommit(n);
        } else {
          setDraft(raw);
        }
      }}
      onBlur={settle}
      onKeyDown={(e) => {
        if (e.key === 'Enter') settle();
      }}
    />
  );
}
