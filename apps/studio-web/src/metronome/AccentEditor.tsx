import type { CSSProperties } from 'react';
import type { AccentLevel } from '@tempodojo/core-metronome';
import './accent-editor.css';

/** Lit ticks under the number: loudness told by count, never by colour alone. */
const TICKS: Record<AccentLevel, number> = { accent: 3, normal: 2, ghost: 1, mute: 0 };

const columns = (n: number) => (n <= 6 ? n : n <= 8 ? 4 : 6);

/** One box per beat; each tap steps its loudness: accent, normal, ghost, mute. */
export function AccentEditor({ accents, onCycle }: { accents: AccentLevel[]; onCycle: (index: number) => void }) {
  return (
    <ol className="accent-editor" style={{ '--cols': columns(accents.length) } as CSSProperties}>
      {accents.map((level, i) => (
        <li key={i}>
          <button
            type="button"
            className="accent-beat"
            data-level={level}
            aria-label={`Beat ${i + 1}: ${level}`}
            onClick={() => onCycle(i)}
          >
            <span className="accent-number">{i + 1}</span>
            <span className="accent-ticks" aria-hidden="true">
              {[0, 1, 2].map((t) => (
                <i key={t} data-on={t < TICKS[level]} />
              ))}
            </span>
          </button>
        </li>
      ))}
    </ol>
  );
}
