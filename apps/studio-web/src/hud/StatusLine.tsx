import { createContext, useContext } from 'react';
import { createPortal } from 'react-dom';
import { VOICES } from '@tempodojo/audio-web';
import { useBattery } from './useBattery';
import './hud.css';

/** Where the app shows the current screen's status line; null when a screen is rendered on its own. */
export const StatusSlot = createContext<HTMLElement | null>(null);

/**
 * The line under the dock: battery, and the click sound on screens that have a click. It only reports;
 * the sound is chosen in the screen's sheet, and paused audio has its own banner over the transport.
 */
export function StatusLine({ soundId }: { soundId?: string }) {
  const slot = useContext(StatusSlot);
  const battery = useBattery();
  const voice = VOICES.find((v) => v.id === soundId);

  // Nothing to say: leave the slot empty so the screen gets the row back.
  if (battery === null && !voice) return null;

  const status = (
    <div className="status-line">
      {battery !== null && (
        <span className="status-item">
          <svg className="battery-icon" viewBox="0 0 22 12" aria-hidden="true" focusable="false">
            <rect x="1" y="1" width="17" height="10" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
            <rect x="18.5" y="3.5" width="2.5" height="5" rx="0.75" fill="currentColor" />
            <rect x="3" y="3" width={Math.max(0, Math.min(13, (battery / 100) * 13))} height="6" rx="0.5" fill="currentColor" />
          </svg>
          <span>Battery {battery}%</span>
        </span>
      )}
      {voice && <span className="status-item">Click: {voice.label}</span>}
    </div>
  );
  return slot ? createPortal(status, slot) : status;
}
