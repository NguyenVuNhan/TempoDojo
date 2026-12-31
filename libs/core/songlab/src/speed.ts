import type { LoopTrainer } from './types';

export const SPEED_MIN = 50, SPEED_MAX = 150, SPEED_MARKS = [50, 75, 100, 125, 150];

/** fine: our own sound. five: YouTube in the picture. listed: this device refuses steps of 5. */
export type SpeedSteps = 'fine' | 'five' | 'listed';

/** 100 % catches a finger this far from it. */
const MAGNET = 4;
const FIVES = Array.from({ length: (SPEED_MAX - SPEED_MIN) / 5 + 1 }, (_, i) => SPEED_MIN + i * 5);

const clamp = (p: number): number => Math.min(SPEED_MAX, Math.max(SPEED_MIN, p));
const toFive = (p: number): number => Math.round(p / 5) * 5;
const counted = (p: number): boolean => p >= SPEED_MIN && p <= SPEED_MAX && toFive(p) !== 100;

/** Where the finger stops. */
export function speedStops(steps: SpeedSteps): number[] {
  return [...(steps === 'listed' ? SPEED_MARKS : FIVES)];
}

export function padStep(steps: SpeedSteps): 1 | 5 | 25 {
  return steps === 'fine' ? 1 : steps === 'five' ? 5 : 25;
}

/** The speed under the finger: the nearest stop, the slower one on a tie. */
export function snapSpeed(raw: number, steps: SpeedSteps): number {
  if (Math.abs(raw - 100) <= MAGNET) return 100;
  return speedStops(steps).reduce((a, b) => (Math.abs(b - raw) < Math.abs(a - raw) ? b : a));
}

/** One pad step from the speed now, always landing inside the track. */
export function nextSpeed(now: number, dir: 1 | -1, steps: SpeedSteps): number {
  if (steps === 'fine') return clamp(now + dir);
  const stops = speedStops(steps);
  const next = dir > 0 ? stops.find((s) => s > now) : stops.reverse().find((s) => s < now);
  return next ?? clamp(now);
}

/** The trainer as this player can play it. */
export function trainerFor(t: LoopTrainer, steps: SpeedSteps): LoopTrainer {
  const unit = padStep(steps);
  const round = (p: number) => Math.round(p / unit) * unit;
  return {
    ...t,
    startPercent: round(t.startPercent),
    targetPercent: round(t.targetPercent),
    stepPercent: Math.max(unit, round(t.stepPercent)),
  };
}

/** How long each speed was played, in all songs together. Key: percent, a multiple of 5. */
export type SpeedUse = Record<string, { sec: number; at: number }>;

export const USE_AFTER_SEC = 10, HALF_LIFE_MS = 14 * 86_400_000;

/** Fills the four buttons until there is enough history, in this order. */
const FILL = [80, 70, 90, 60, ...SPEED_MARKS];

/** The sound entries of a stored row, each at its weight now. Damaged ones are left out. */
function weights(use: SpeedUse, now: number): Map<number, number> {
  const found = new Map<number, number>();
  if (typeof use !== 'object' || use === null) return found;
  for (const [key, entry] of Object.entries(use)) {
    const { sec, at } = entry ?? {};
    if (!Number.isFinite(sec) || !Number.isFinite(at) || sec < 0) continue;
    found.set(Number(key), sec * 0.5 ** ((now - at) / HALF_LIFE_MS));
  }
  return found;
}

export function addUse(use: SpeedUse, percent: number, sec: number, now: number): SpeedUse {
  if (!counted(percent)) return use;
  const all = weights(use, now);
  const key = toFive(percent);
  const next: SpeedUse = {};
  for (const p of all.keys()) next[p] = use[p];
  next[key] = { sec: (all.get(key) ?? 0) + sec, at: now };
  return next;
}

/** The four speeds played longest, slowest first. Never 100: it has its own mark. */
export function quickSpeeds(use: SpeedUse, steps: SpeedSteps, now: number): number[] {
  const all = weights(use, now);
  const played = [...all.keys()].sort((a, b) => (all.get(b) ?? 0) - (all.get(a) ?? 0) || a - b);
  const stops = speedStops(steps);
  return [...new Set([...played, ...FILL])]
    .filter((p) => p !== 100 && stops.includes(p))
    .slice(0, 4)
    .sort((a, b) => a - b);
}
