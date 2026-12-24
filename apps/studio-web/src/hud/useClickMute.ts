import { useCallback, useMemo, useRef, useState } from 'react';
import type { MetronomeSettings } from '@tempodojo/core-metronome';
import type { MetronomeEngineLike } from '../metronome/useMetronome';

const silence = (s: MetronomeSettings): MetronomeSettings => ({
  ...s,
  accents: s.accents.map(() => 'mute' as const),
  subdivisionLevel: 'mute',
  between: null,
});

/**
 * Mutes the click without stopping it: the engine is handed the same settings with every level set to mute,
 * so timing, position and the practice log carry on. The drummer's own accents are never changed.
 * A count-in stays audible, and a change lands on the next beat not yet scheduled.
 */
export function useClickMute(engine: MetronomeEngineLike) {
  const [muted, setMuted] = useState(false);
  const mutedRef = useRef(false);
  const lastRef = useRef<MetronomeSettings | null>(null);

  const mutable = useMemo<MetronomeEngineLike>(() => {
    const pass = (s: MetronomeSettings) => {
      lastRef.current = s;
      return mutedRef.current ? silence(s) : s;
    };
    return {
      start: (s) => engine.start(pass(s)),
      update: (s) => engine.update(pass(s)),
      stop: () => {
        lastRef.current = null;
        engine.stop();
      },
      onEvent: (cb) => engine.onEvent(cb),
    };
  }, [engine]);

  const toggleMute = useCallback(() => {
    mutedRef.current = !mutedRef.current;
    setMuted(mutedRef.current);
    // Only set while running; a stopped engine picks the mute up on its next start.
    if (lastRef.current) mutable.update(lastRef.current);
  }, [mutable]);

  return { engine: mutable, muted, toggleMute };
}
