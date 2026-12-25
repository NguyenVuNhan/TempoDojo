import { useState } from 'react';

const KEY = 'snap-to-beats';

function read(): boolean {
  try {
    return localStorage.getItem(KEY) !== 'off';
  } catch {
    return true;
  }
}

/** Whether loop ends land on beats. Remembered on this device, for all songs. */
export function useSnap(): [boolean, () => void] {
  const [on, setOn] = useState(read);
  const toggle = () => {
    setOn(!on);
    try {
      localStorage.setItem(KEY, on ? 'off' : 'on');
    } catch {
      // Some private windows have no storage; the choice then lasts until the song is closed.
    }
  };
  return [on, toggle];
}
