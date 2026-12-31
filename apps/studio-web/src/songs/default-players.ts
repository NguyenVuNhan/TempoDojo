import { createAlphaTabPlayer, probeScore } from '@tempodojo/notation';
import { openPdf } from '@tempodojo/pdf';
import { inspectAudio, openLocal, openSplit } from '@tempodojo/stem-player';
import { createYouTubePlayer } from '@tempodojo/youtube';
import type { PlayerFactories } from './types';

/** The real players. Loaded on demand (alphaTab and pdf.js are large), see App. */
export const defaultPlayers: PlayerFactories = {
  notation: createAlphaTabPlayer,
  async sheet(el, opts) {
    const { createSheetView } = await import('./sheet-view');
    return createSheetView(el, opts);
  },
  video: createYouTubePlayer,
  split: openSplit,
  inspectAudio,
  openLocal,
  pdf: openPdf,
  probeScore,
};
