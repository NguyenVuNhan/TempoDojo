import { formatTime } from './section-marks';

/** The words beside Loop in fullscreen: the normal page's, so a loop is made the same way in both. */
export function loopWords(a: number | null, b: number | null, dragged: { a: number; b: number } | null = null) {
  if (dragged) return <span>{`A ${formatTime(dragged.a)} \u00b7 B ${formatTime(dragged.b)}`}</span>;
  if (a === null) return <span>Tap or drag A to loop</span>;
  if (b !== null) return <span>{`A ${formatTime(a)} \u00b7 B ${formatTime(b)}`}</span>;
  return (
    <>
      <span>{`A ${formatTime(a)}`}</span>
      <span>Now tap or drag B</span>
    </>
  );
}
