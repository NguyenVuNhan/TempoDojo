import { useMemo } from 'react';
import { PARTS, type Part, type SongDetail, type SongState } from '../types';

/** One waveform for the whole mix: at each point the loudest part heard, scaled by its volume. */
export function useCombinedPeaks(detail: SongDetail | null, state: SongState | null, solo: Part | null): number[] {
  const peaks = detail?.peaks;
  const parts = state?.parts;
  return useMemo(() => {
    if (!peaks || !parts) return [];
    const combined = new Array<number>(Math.max(...PARTS.map((part) => peaks[part]?.length ?? 0))).fill(0);
    for (const part of PARTS) {
      const { volume, mute } = parts[part];
      const heard = solo !== null ? part === solo : !mute;
      if (!heard || volume <= 0) continue;
      peaks[part]?.forEach((peak, i) => (combined[i] = Math.max(combined[i], peak * volume)));
    }
    return combined;
  }, [peaks, parts, solo]);
}
