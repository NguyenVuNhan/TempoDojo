import type { ReactNode } from 'react';
import './hud.css';

export interface DockProps {
  playing: boolean;
  onToggle: () => void;
  playDisabled?: boolean;
  /** Fires on touch-down, not release: the tap is timed and seen at once. */
  onTap: () => void;
  /** Changes on every tap (button or T key) to restart the flash. */
  taps: number;
  tapDisabled?: boolean;
  /** Second trigger next to Play. */
  secondary: ReactNode;
  /** Sound banner and other notices, above the controls. */
  notice?: ReactNode;
}

/** Bottom transport: TAP TEMPO across the full width, then Play and one more trigger. */
export function Dock({ playing, onToggle, playDisabled, onTap, taps, tapDisabled, secondary, notice }: DockProps) {
  return (
    <section className="dock" aria-label="Transport">
      {notice}
      <TapButton onTap={onTap} taps={taps} disabled={tapDisabled} />
      <div className="dock-split">
        <PlayButton playing={playing} onToggle={onToggle} disabled={playDisabled} />
        {secondary}
      </div>
    </section>
  );
}

export function TapButton({ onTap, taps, disabled }: { onTap: () => void; taps: number; disabled?: boolean }) {
  return (
    <button
      type="button"
      className="dock-tap"
      aria-label="Tap tempo"
      aria-keyshortcuts="T"
      disabled={disabled}
      onPointerDown={(e) => {
        if (e.button === 0) onTap();
      }}
      // Pointer clicks were already counted on touch-down; detail 0 is a keyboard or assistive click.
      onClick={(e) => {
        if (e.detail === 0) onTap();
      }}
    >
      {taps > 0 && <span key={taps} className="dock-tap-flash" aria-hidden="true" />}
      <span className="dock-tap-label">Tap tempo</span>
    </button>
  );
}

export function PlayButton({ playing, onToggle, disabled }: { playing: boolean; onToggle: () => void; disabled?: boolean }) {
  return (
    <button type="button" className="dock-play" aria-pressed={playing} aria-keyshortcuts="Space" disabled={disabled} onClick={onToggle}>
      <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false">
        {playing ? <path d="M3 3H17V17H3Z" /> : <path d="M4 2L18 10L4 18Z" />}
      </svg>
      {playing ? 'Stop' : 'Play'}
    </button>
  );
}

export function MuteButton({ muted, onToggle }: { muted: boolean; onToggle: () => void }) {
  return (
    <button type="button" className="dock-mute" aria-label="Mute click" aria-pressed={muted} onClick={onToggle}>
      <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false">
        <path d="M2 7H6L11 3V17L6 13H2Z" />
        {muted ? <path className="stroke" d="M13.5 7L18.5 13M18.5 7L13.5 13" /> : <path className="stroke" d="M14 6.5C16 8.5 16 11.5 14 13.5" />}
      </svg>
      <span aria-hidden="true">
        {muted ? 'Muted' : 'Mute'}
        <span className="when-roomy">{muted ? '' : ' click'}</span>
      </span>
    </button>
  );
}
