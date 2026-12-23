import './sound.css';

export function SoundBanner({ blocked, onResume }: { blocked: boolean; onResume: () => void }) {
  if (!blocked) return null;
  return (
    <div role="alert" className="sound-banner">
      <button type="button" onClick={onResume}>
        Sound paused. Tap to resume.
      </button>
    </div>
  );
}
