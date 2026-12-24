import { useEffect, useState } from 'react';

/** A bar number that counts once it is typed: on Enter or on leaving the field, never halfway through "16". */
export function BarField({ label, value, max, onCommit }: { label: string; value: string; max?: number; onCommit: (bar: number) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);

  const commit = () => {
    const typed = Number(draft);
    if (draft.trim() === '' || !Number.isFinite(typed)) {
      setDraft(value);
      return;
    }
    if (draft === value) return;
    // The loop may settle on the value already here, which would leave the draft showing.
    setDraft(value);
    onCommit(typed);
  };

  return (
    <label className="num">
      <span>{label}</span>
      <input
        type="number"
        inputMode="numeric"
        min={1}
        max={max}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
        }}
      />
    </label>
  );
}
