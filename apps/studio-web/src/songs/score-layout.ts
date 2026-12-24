import type { ScoreLayout } from '@tempodojo/notation';

/**
 * Engraving size for the space the score has. The size is a floor, so a small screen shows fewer
 * bars and rows, never smaller notes: alphaTab fits as many bars in a row as the width allows.
 * A tablet stands further away, so its room goes to larger notes before more bars.
 */
export function scoreLayout(width: number, height: number): ScoreLayout {
  const phone = width < 600 || (height > 0 && height < 360);
  return { barsPerRow: -1, scale: phone ? 1.4 : 1.6 };
}
