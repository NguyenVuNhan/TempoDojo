import { useCallback, useMemo, useRef, useState } from 'react';
import { TapTempo } from '@tempodojo/core-metronome';

/** Tap tempo for screens whose tempo is not the metronome's own: reports a BPM from the second tap on. */
export function useTaps(onBpm: (bpm: number) => void) {
  const tapper = useMemo(() => new TapTempo(), []);
  const [taps, setTaps] = useState(0);
  const onBpmRef = useRef(onBpm);
  onBpmRef.current = onBpm;

  const tap = useCallback(() => {
    const bpm = tapper.tap(performance.now());
    setTaps((n) => n + 1);
    if (bpm !== null) onBpmRef.current(bpm);
  }, [tapper]);

  return { tap, taps };
}
