import type { ReactNode } from 'react';
import './hud.css';

const STEPS = [-5, -1, 1, 5] as const;

/** −5 −1 [children] +1 +5: the tempo pads, with the thing they change (or its context) between them. */
export function Nudges({
  onNudge,
  label,
  disabled,
  children,
}: {
  onNudge: (delta: number) => void;
  label: (delta: number) => string;
  /** Something else owns the value right now. */
  disabled?: boolean;
  children?: ReactNode;
}) {
  const pad = (d: number) => (
    <button key={d} type="button" className="nudge" aria-label={label(d)} disabled={disabled} onClick={() => onNudge(d)}>
      {d < 0 ? `−${-d}` : `+${d}`}
    </button>
  );
  if (children === undefined || children === null) {
    return <div className="nudge-row nudge-row--compact">{STEPS.map(pad)}</div>;
  }
  return (
    <div className="nudge-row">
      {STEPS.slice(0, 2).map(pad)}
      <div className="nudge-center">{children}</div>
      {STEPS.slice(2).map(pad)}
    </div>
  );
}

export const tempoNudgeLabel = (d: number) => `${d < 0 ? 'Decrease' : 'Increase'} tempo by ${Math.abs(d)}`;
export const percentNudgeLabel = (d: number) => `${d < 0 ? 'Slower' : 'Faster'} by ${Math.abs(d)} %`;
