/** Where the names of the dock stand, in px of the fullscreen. */
export interface DockLayout {
  font: number;
  /** From one name to the next, at rest. */
  pitch: number;
  /** How far from the finger a name still swells. */
  reach: number;
  /** How hard the swelling pushes the other names outwards. */
  spread: number;
  top: number;
  /** The size of a name at rest, as a part of the full size. */
  rest: number;
}

const EDGE = 12;
const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value));

export function dockLayout(
  height: number,
  safeTop: number,
  safeBottom: number,
  count: number,
): DockLayout {
  const top = EDGE + safeTop;
  const room = height - top - EDGE - safeBottom;
  const font = height >= 600 ? 38 : 26;
  const cap = font * 1.7;
  let pitch = Math.min(cap, room / count);
  let reach = 0;
  let spread = 0;
  // Swelling pushes the rest outwards; that room is kept free beforehand, so nothing leaves the screen.
  for (let i = 0; i < 12; i++) {
    reach = Math.max(font * 1.7, 2.4 * pitch);
    spread = Math.max(0, (font * 1.15) / pitch - 1);
    pitch = Math.min(cap, (room - spread * reach) / count);
  }
  return {
    font,
    pitch,
    reach,
    spread,
    top: top + (room - pitch * count) / 2,
    rest: clamp(pitch * 0.95, 9, font * 0.65) / font,
  };
}

const weight = (l: DockLayout, away: number) =>
  Math.abs(away) < l.reach ? Math.cos((Math.PI * away) / 2 / l.reach) ** 2 : 0;

const push = (l: DockLayout, away: number) => {
  const a = Math.min(Math.abs(away), l.reach);
  return (
    Math.sign(away) *
    l.spread *
    (a / 2 + (l.reach / 2 / Math.PI) * Math.sin((Math.PI * a) / l.reach))
  );
};

/** One name with the finger at `focus`; `swell` goes from 0, all at rest, to 1. */
export function dockRow(
  l: DockLayout,
  index: number,
  focus: number,
  swell: number,
) {
  const base = l.top + (index + 0.5) * l.pitch;
  const w = weight(l, base - focus) * swell;
  return {
    y: base + push(l, base - focus) * swell,
    scale: l.rest + (1 - l.rest) * w,
    weight: w,
  };
}

/** The finger chooses by where the names stand at rest, so a name never runs from it. */
export function dockPick(l: DockLayout, y: number, count: number): number {
  return clamp(Math.floor((y - l.top) / l.pitch), 0, count - 1);
}
