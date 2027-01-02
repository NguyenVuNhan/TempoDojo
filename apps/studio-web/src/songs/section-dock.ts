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
const CAP = 1.7;
const FULL_PITCH = 1.15;
const REACH = 2.4;
const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value));

/** Largest pitch that leaves room for the names pushed out by the swell. */
function fittingPitch(room: number, count: number, font: number) {
  const cap = font * CAP;
  const full = font * FULL_PITCH;
  if (room >= count * full) return Math.min(cap, room / count);

  // While reach grows with pitch, the swell takes REACH * (full - pitch).
  const linear = (room - REACH * full) / (count - REACH);
  if (linear >= cap / REACH) return linear;

  // With reach fixed at cap, solve count * pitch² - (room + cap) * pitch + cap * full = 0.
  const discriminant = (room + cap) ** 2 - 4 * count * cap * full;
  return (room + cap + Math.sqrt(Math.max(0, discriminant))) / (2 * count);
}

export function dockLayout(
  height: number,
  safeTop: number,
  safeBottom: number,
  count: number,
): DockLayout {
  const top = EDGE + safeTop;
  const room = height - top - EDGE - safeBottom;
  // At the largest possible font the two roots for a dense dock coincide.
  const minRoomPerFont = 2 * Math.sqrt(CAP * FULL_PITCH * count) - CAP;
  const font = Math.min(height >= 600 ? 38 : 26, room / minRoomPerFont);
  const pitch = fittingPitch(room, count, font);
  return {
    font,
    pitch,
    reach: Math.max(font * CAP, REACH * pitch),
    spread: Math.max(0, (font * FULL_PITCH) / pitch - 1),
    top: top + (room - pitch * count) / 2,
    rest: clamp(pitch * 0.95, pitch >= 9 ? 9 : 0, font * 0.65) / font,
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
