import type { ReactNode } from 'react';
import { PlayButton } from '../hud/Dock';

export interface SongBarProps {
  playing: boolean;
  onToggle: () => void;
  playDisabled?: boolean;
  loopOn: boolean;
  loopDisabled?: boolean;
  onLoop: (on: boolean) => void;
  percent: number;
  onSpeed: () => void;
  onOptions: () => void;
  drums?: boolean;
  onDrums?: (on: boolean) => void;
  onExitFill?: () => void;
  /** Sound banner and other notices, above the controls. */
  notice?: ReactNode;
}

/** The song screens' one row of controls. What is set up once lives in the Speed and Song options sheets. */
export function SongBar({
  playing,
  onToggle,
  playDisabled,
  loopOn,
  loopDisabled,
  onLoop,
  percent,
  onSpeed,
  onOptions,
  drums,
  onDrums,
  onExitFill,
  notice,
}: SongBarProps) {
  return (
    <section className="dock song-dock" aria-label="Transport">
      {notice}
      <div className="song-dock-row">
        <PlayButton playing={playing} onToggle={onToggle} disabled={playDisabled} />
        <label className="check">
          <input type="checkbox" checked={loopOn} disabled={loopDisabled} onChange={(e) => onLoop(e.target.checked)} />
          <span>Loop</span>
        </label>
        <button type="button" className="song-dock-button" aria-haspopup="dialog" onClick={onSpeed}>
          <span className="visually-hidden">Speed </span>
          <span data-testid="song-percent">{`${percent} %`}</span>
        </button>
        <button type="button" className="song-dock-button song-dock-options" aria-label="Song options" aria-haspopup="dialog" onClick={onOptions}>
          <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false">
            <path d="M2 6H9M15 6H18M2 14H5M11 14H18" />
            <circle cx="12" cy="6" r="2.5" />
            <circle cx="8" cy="14" r="2.5" />
          </svg>
        </button>
        {onDrums && (
          <label className="check song-dock-drums">
            <input type="checkbox" checked={Boolean(drums)} onChange={(e) => onDrums(e.target.checked)} />
            <span>Drums</span>
          </label>
        )}
        {onExitFill && (
          <button type="button" className="song-dock-button song-dock-exit" aria-label="Exit fill screen" onClick={onExitFill}>
            Exit
          </button>
        )}
      </div>
    </section>
  );
}
