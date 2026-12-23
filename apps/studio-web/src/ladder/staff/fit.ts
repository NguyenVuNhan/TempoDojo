export interface StaffFit {
  /** Beats on each full line; the last line may hold fewer. */
  beatsPerLine: number;
  lines: number;
  /** CSS px per drawing unit. */
  scale: number;
}

/** An extra line has to draw the notes this much bigger to be worth breaking the bar for. */
const WORTH_A_BREAK = 1.2;

/**
 * Picks the line break that draws the notation largest in the box. Bars break only between beats,
 * and fewer lines win unless another line makes a clear difference.
 */
export function fitStaff(input: {
  beats: number;
  width: number;
  height: number;
  /** Drawing width of a line holding this many beats, and drawing height of one line. */
  lineWidth: (beats: number) => number;
  lineHeight: number;
  /** Gap between lines, in drawing units. */
  gap: number;
  maxScale: number;
}): StaffFit {
  const { beats, width, height, lineWidth, lineHeight, gap, maxScale } = input;
  let best: StaffFit = { beatsPerLine: beats, lines: 1, scale: 1 };
  if (width <= 0 || height <= 0) return best;

  for (let lines = 1; lines <= beats; lines++) {
    const beatsPerLine = Math.ceil(beats / lines);
    // Five beats on four lines is the same split as on three: skip counts that leave a line empty.
    if (Math.ceil(beats / beatsPerLine) !== lines) continue;
    const scale = Math.min(
      maxScale,
      width / lineWidth(beatsPerLine),
      height / (lines * lineHeight + (lines - 1) * gap),
    );
    if (lines === 1 || scale >= best.scale * WORTH_A_BREAK) best = { beatsPerLine, lines, scale };
  }
  return best;
}
