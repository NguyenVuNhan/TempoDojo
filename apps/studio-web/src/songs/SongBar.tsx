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
  click?: boolean;
  onClickTrack?: (on: boolean) => void;
  onSounds?: () => void;
  onExitFill?: () => void;
  /** Sound banner and other notices, above the controls. */
  notice?: ReactNode;
}

/** The song screens' controls. Split songs show Play over a row of equal action buttons on narrow portrait screens. */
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
  click,
  onClickTrack,
  onSounds,
  onExitFill,
  notice,
}: SongBarProps) {
  if (onDrums) {
    return (
      <section className="dock song-dock song-dock--split" aria-label="Transport">
        {notice}
        <div className="song-dock-row song-dock-row--split">
          <PlayButton playing={playing} onToggle={onToggle} disabled={playDisabled} />
          <div className="song-dock-actions">
            <label className="check song-dock-tile">
              <input type="checkbox" checked={loopOn} disabled={loopDisabled} onChange={(e) => onLoop(e.target.checked)} />
              <span className="song-dock-face">
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                  <path d="M17 2l4 4-4 4" />
                  <path d="M3 11V9a4 4 0 0 1 4-4h14" />
                  <path d="M7 22l-4-4 4-4" />
                  <path d="M21 13v2a4 4 0 0 1-4 4H3" />
                </svg>
                <small className="song-dock-label">Loop</small>
              </span>
            </label>
            <label className="check song-dock-drums">
              <input type="checkbox" checked={Boolean(drums)} onChange={(e) => onDrums(e.target.checked)} />
              <span className="song-dock-face">
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                  <ellipse cx="12" cy="11" rx="8" ry="3" />
                  <path d="M4 11v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6" />
                  <path d="M5 4l7 5M19 4l-7 5" />
                </svg>
                <small className="song-dock-label">Drums</small>
              </span>
            </label>
            {onClickTrack && (
              <button
                type="button"
                className="song-dock-button song-dock-tile"
                aria-pressed={Boolean(click)}
                onClick={() => onClickTrack(!click)}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                  <path d="M6 20L10 4h4l4 16H6z" />
                  <path d="M12 16l4-9" />
                  <path d="M8 16h8" />
                </svg>
                <small className="song-dock-label">Click</small>
              </button>
            )}
            <button
              type="button"
              className="song-dock-button song-dock-tile song-dock-speed"
              aria-label={`Speed ${percent} %`}
              aria-haspopup="dialog"
              onClick={onSpeed}
            >
              <span className="song-dock-speed-value" data-testid="song-percent">{`${percent} %`}</span>
              <small className="song-dock-label">Speed</small>
            </button>
            {onSounds && (
              <button
                type="button"
                className="song-dock-button song-dock-tile"
                aria-haspopup="dialog"
                onClick={onSounds}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                  <path d="M6 4v16M12 4v16M18 4v16" />
                  <path d="M4 9h4M10 15h4M16 11h4" />
                </svg>
                <small className="song-dock-label">Sounds</small>
              </button>
            )}
            <button
              type="button"
              className="song-dock-button song-dock-options song-dock-tile"
              aria-label="Song options"
              aria-haspopup="dialog"
              onClick={onOptions}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M4 7h16M4 12h16M4 17h16" />
              </svg>
              <small className="song-dock-label">More</small>
            </button>
            {onExitFill && (
              <button type="button" className="song-dock-button song-dock-exit" aria-label="Exit fill screen" onClick={onExitFill}>
                Exit
              </button>
            )}
          </div>
        </div>
      </section>
    );
  }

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
        {onExitFill && (
          <button type="button" className="song-dock-button song-dock-exit" aria-label="Exit fill screen" onClick={onExitFill}>
            Exit
          </button>
        )}
      </div>
    </section>
  );
}
