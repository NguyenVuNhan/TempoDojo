import { fitStaff } from '../ladder/staff/fit';

/** Minimum rendered note column width in CSS px for direct note tapping (mode A). */
export const MIN_NOTE_PX = 32;

const MARGIN = 10;
const BEAT_PAD = 5;
const STEM = 35;
const ACCENT_BAND = 14;
const BOTTOM_PAD = 14;
const TUPLET_BAND = 13;
const LINE_SPACING = 8;
const MAX_SCALE = 2.2;

const OPEN_MARGIN = 4;
const OPEN_MAX_SCALE = 1.9;
const OPEN_MAX_NOTE_PX = 80;

const SIDE_MIN_WIDTH = 600;
const SIDE_MAX_HEIGHT = 180;
const SIDE_GAP = 16;
const STACK_GAP = 8;
const MIN_OPEN_BEAT_HEIGHT = 88;
const OPEN_BEAT_RATIO = 0.55;

export interface Box {
  width: number;
  height: number;
}

export interface ClickGeometry {
  beatsPerLine: number;
  /** CSS px per drawing unit. */
  scale: number;
  slot: number;
  beatPad: number;
  beatWidth: number;
  margin: number;
  beamY: number;
  noteY: number;
  height: number;
  /** Rendered note column width in CSS px (`slot * scale`). */
  notePx: number;
}

export interface BarShape {
  beats: number;
  notes: number;
  tuplet: boolean;
}

const slotWidth = (notes: number): number => (notes === 1 ? 38 : notes === 2 ? 28 : 22);

function vertical(tuplet: boolean): { beamY: number; noteY: number; height: number } {
  const beamY = ACCENT_BAND + (tuplet ? TUPLET_BAND : 0);
  const noteY = beamY + STEM;
  const height = noteY + BOTTOM_PAD;
  return { beamY, noteY, height };
}

/** Computes line breaking and scaling for the full bar. */
export function layoutBar(shape: BarShape, box: Box): ClickGeometry {
  const slot = slotWidth(shape.notes);
  const beatPad = BEAT_PAD;
  const margin = MARGIN;
  const beatWidth = shape.notes * slot + 2 * beatPad;
  const { beamY, noteY, height } = vertical(shape.tuplet);

  const fit = fitStaff({
    beats: shape.beats,
    width: box.width,
    height: box.height,
    lineWidth: (beats) => beats * beatWidth + 2 * margin,
    lineHeight: height,
    gap: LINE_SPACING,
    maxScale: MAX_SCALE,
  });

  return {
    beatsPerLine: fit.beatsPerLine,
    scale: fit.scale,
    slot,
    beatPad,
    beatWidth,
    margin,
    beamY,
    noteY,
    height,
    notePx: slot * fit.scale,
  };
}

/** Chooses direct note tapping (`'notes'`) or beat-first tapping (`'beats'`). */
export function clickMode(shape: BarShape, box: Box): 'notes' | 'beats' {
  if (box.width <= 0 || box.height <= 0) return 'notes';
  return Math.round(layoutBar(shape, box).notePx) >= MIN_NOTE_PX ? 'notes' : 'beats';
}

/** Splits the staff box between the overview bar and the open beat. */
export function splitOpen(box: Box): { side: boolean; bar: Box; beat: Box } {
  if (box.width >= SIDE_MIN_WIDTH && box.height < SIDE_MAX_HEIGHT) {
    const half = (box.width - SIDE_GAP) / 2;
    return {
      side: true,
      bar: { width: half, height: box.height },
      beat: { width: half, height: box.height },
    };
  }
  const beatHeight = Math.max(MIN_OPEN_BEAT_HEIGHT, Math.round(box.height * OPEN_BEAT_RATIO));
  const barHeight = Math.max(0, box.height - beatHeight - STACK_GAP);
  return {
    side: false,
    bar: { width: box.width, height: barHeight },
    beat: { width: box.width, height: beatHeight },
  };
}

/** Computes geometry for a single expanded beat. */
export function layoutOpenBeat(shape: Omit<BarShape, 'beats'>, box: Box): ClickGeometry {
  const { beamY, noteY, height } = vertical(shape.tuplet);
  const margin = OPEN_MARGIN;
  const beatPad = BEAT_PAD;
  const scale = box.height > 0 ? Math.min(OPEN_MAX_SCALE, box.height / height) : 1;
  const notePx =
    box.width > 0
      ? Math.max(0, Math.min(OPEN_MAX_NOTE_PX, (box.width - 2 * (margin + beatPad) * scale) / shape.notes))
      : slotWidth(shape.notes) * scale;
  const slot = notePx / scale;
  const beatWidth = shape.notes * slot + 2 * beatPad;

  return {
    beatsPerLine: 1,
    scale,
    slot,
    beatPad,
    beatWidth,
    margin,
    beamY,
    noteY,
    height,
    notePx,
  };
}
