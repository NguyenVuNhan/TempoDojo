import './hud.css';

/**
 * Viewport-edge flash on beat 1. Pass a key that changes on every downbeat, or null while stopped.
 * The new key remounts the frame, which restarts an opacity-only animation: no layout or shadow work on the beat.
 */
export function BeatFrame({ beat }: { beat: string | null }) {
  if (beat === null) return null;
  return <div key={beat} className="beat-frame" data-testid="beat-frame" aria-hidden="true" />;
}
