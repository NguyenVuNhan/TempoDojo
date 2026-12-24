import {
  recordSectionClean,
  type LoopRange,
  type Section,
} from '@tempodojo/core-songlab';
import './sections.css';

/** Returns true when two loop ranges refer to the same bars or times within 0.05 s. */
export function sameRange(a: LoopRange, b: LoopRange): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'bars' && b.kind === 'bars') {
    return a.startBar === b.startBar && a.endBar === b.endBar;
  }
  if (a.kind === 'time' && b.kind === 'time') {
    return (
      Math.abs(a.startSec - b.startSec) <= 0.05 &&
      Math.abs(a.endSec - b.endSec) <= 0.05
    );
  }
  return false;
}

export interface SectionCleanProps {
  sections: Section[];
  range: LoopRange | null;
  percent: number;
  onChange: (sections: Section[]) => void;
}

/** Compact strip showing the active loop's saved section and a clean-pass button. */
export function SectionClean({
  sections,
  range,
  percent,
  onChange,
}: SectionCleanProps) {
  if (!range) return null;
  const match = sections.find((s) => sameRange(s.range, range));
  if (!match) return null;

  const best = match.bestCleanPercent;
  const disabled = best !== null && best >= percent;

  return (
    <div className="section-clean">
      <p>
        <span className="section-clean-name">{match.name}</span>
        <span className="section-clean-best">
          {best === null ? 'No clean pass yet' : `Best ${best} %`}
        </span>
      </p>
      <button
        type="button"
        className="text-button"
        // Not `disabled`: it goes off under the finger that pressed it, and would drop the keyboard focus.
        aria-disabled={disabled}
        onClick={() =>
          !disabled &&
          onChange(
            sections.map((s) =>
              s === match ? recordSectionClean(s, percent) : s,
            ),
          )
        }
      >
        Clean at {percent} %
      </button>
    </div>
  );
}
