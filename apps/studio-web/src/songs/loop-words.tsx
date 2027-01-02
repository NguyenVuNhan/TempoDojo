import type { ReactNode } from 'react';
import type { FillSection } from './FillSections';
import { formatTime } from './section-marks';
import { loopName, loopRunFits } from './section-choice';

export const TOO_SHORT = 'Too short for a loop. Let the song play a little longer.';

/** A bracket as it stands on the line, so the words point at what to tap. */
function Bracket({ edge }: { edge: 'A' | 'B' }) {
  return (
    <>
      <span className="visually-hidden">{edge}</span>
      <svg className="fill-bracket" viewBox="0 0 8 14" aria-hidden="true" focusable="false">
        <path d={edge === 'A' ? 'M7 1H2v12h5' : 'M1 1h5v12H1'} />
      </svg>
    </>
  );
}

let cachedCharWidth: number | null = null;
function monoCharWidth(): number {
  if (cachedCharWidth !== null) return cachedCharWidth;
  if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) {
    cachedCharWidth = 9.6;
    return cachedCharWidth;
  }
  try {
    const ctx = document.createElement('canvas').getContext('2d');
    if (ctx) {
      ctx.font = '700 16px "HUD Mono", monospace';
      const w = ctx.measureText('0000000000').width / 10;
      if (w > 0) {
        cachedCharWidth = w;
        return w;
      }
    }
  } catch {
    // Fallback for test environments without canvas.
  }
  return 9.6;
}

export interface LoopWordsOptions {
  sections?: readonly FillSection[];
  stageWidth?: number;
  hasExtraToggle?: boolean;
  charWidth?: number;
}

/**
 * What the Loop button in fullscreen shows, plus its accessible description (which always has both name and times).
 */
export function loopButtonWords(
  a: number | null,
  b: number | null,
  dragged: { a: number; b: number } | null = null,
  opts: LoopWordsOptions = {},
): { text: ReactNode; description?: string } {
  const start = dragged ? dragged.a : a;
  const end = dragged ? dragged.b : b;
  if (start === null && end === null) {
    return {
      text: (
        <>
          Tap <Bracket edge="A" /> then <Bracket edge="B" />
        </>
      ),
    };
  }
  if (end === null && start !== null) {
    return {
      text: (
        <>
          {formatTime(start)} {'\u2013'} tap <Bracket edge="B" />
        </>
      ),
    };
  }
  if (start === null && end !== null) {
    return {
      text: (
        <>
          Tap <Bracket edge="A" /> {'\u2013'} {formatTime(end)}
        </>
      ),
    };
  }
  const times = `${formatTime(start!)}\u2013${formatTime(end!)}`;
  const rows = opts.sections ?? [];
  const named = rows.length > 0 ? loopName({ start: start!, end: end! }, rows) : null;
  if (!named) return { text: times, description: times };
  const description = `${named.text}, ${times}`;
  if (named.one) return { text: times, description };
  const stageWidth = opts.stageWidth ?? (typeof window !== 'undefined' ? window.innerWidth : 0);
  const fits = loopRunFits(
    named.text,
    rows,
    stageWidth,
    opts.charWidth ?? monoCharWidth(),
    Boolean(opts.hasExtraToggle),
  );
  return { text: fits ? named.text : times, description };
}

/** What the Loop button in fullscreen says: the times, or which bracket to tap next. */
export function loopWords(a: number | null, b: number | null, dragged: { a: number; b: number } | null = null) {
  return loopButtonWords(a, b, dragged).text;
}
