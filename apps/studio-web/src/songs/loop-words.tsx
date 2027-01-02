import { formatTime } from './section-marks';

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

/** What the Loop button in fullscreen says: the times, or which bracket to tap next. */
export function loopWords(a: number | null, b: number | null, dragged: { a: number; b: number } | null = null) {
  if (dragged) return `${formatTime(dragged.a)}\u2013${formatTime(dragged.b)}`;
  if (a === null)
    return (
      <>
        Tap <Bracket edge="A" /> then <Bracket edge="B" />
      </>
    );
  if (b !== null) return `${formatTime(a)}\u2013${formatTime(b)}`;
  return (
    <>
      {formatTime(a)} {'\u2013'} tap <Bracket edge="B" />
    </>
  );
}
