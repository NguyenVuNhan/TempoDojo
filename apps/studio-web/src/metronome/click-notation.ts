import type { AccentLevel, BeatUnit, MetronomeSettings, Subdivision } from '@tempodojo/core-metronome';

/** Written value of one note: beams (or flags) on its stem, an open head for a half note, a dot. */
export interface NoteValue {
  beams: 0 | 1 | 2 | 3;
  open: boolean;
  dotted: boolean;
  /** Number over the group when it does not divide the beat evenly. */
  tuplet: number | null;
}

export interface ClickBeat {
  value: NoteValue;
  /** What sounds, in order; the first is the beat itself. */
  notes: AccentLevel[];
}

const v = (beams: NoteValue['beams'], extra: Partial<NoteValue> = {}): NoteValue => ({
  beams,
  open: false,
  dotted: false,
  tuplet: null,
  ...extra,
});

/** Beams on an undivided beat; the other values follow by halving. */
const BASE_BEAMS = { half: -1, quarter: 0, eighth: 1 } as const;

export function noteValue(unit: BeatUnit, sub: Subdivision): NoteValue {
  if (unit === 'dotted-quarter') {
    // Three eighths to the beat: 3 and 6 are its plain divisions, 2 and 4 are dotted, 5 is a tuplet.
    if (sub === 1) return v(0, { dotted: true });
    if (sub === 2) return v(1, { dotted: true });
    if (sub === 3) return v(1);
    if (sub === 4) return v(2, { dotted: true });
    return v(2, { tuplet: sub === 5 ? 5 : null });
  }
  const halvings = sub === 1 ? 0 : sub <= 3 ? 1 : 2;
  const level = BASE_BEAMS[unit] + halvings;
  return v(Math.max(0, level) as NoteValue['beams'], {
    open: level < 0,
    tuplet: sub === 3 || sub === 5 || sub === 6 ? sub : null,
  });
}

/** With the clicks between beats off, each beat is one undivided note. */
export const soundingSubdivision = (s: Pick<MetronomeSettings, 'subdivision' | 'subdivisionLevel'>): Subdivision =>
  s.subdivisionLevel === 'mute' ? 1 : s.subdivision;

/** The bar as it sounds. */
export function clickBar(s: Pick<MetronomeSettings, 'meter' | 'subdivision' | 'subdivisionLevel' | 'accents'>): ClickBeat[] {
  const between = s.subdivisionLevel;
  const sub = soundingSubdivision(s);
  const value = noteValue(s.meter.beatUnit, sub);
  return s.accents.map((level) => ({
    value,
    notes: [level, ...Array.from({ length: sub - 1 }, (): AccentLevel => between)],
  }));
}

const DIVISION = ['', '', ', in twos', ', in threes', ', in fours', ', in fives', ', in sixes'];

export function describeClickBar(bar: ClickBeat[]): string {
  const levels = bar.map((b) => (b.notes[0] === 'mute' ? 'rest' : b.notes[0])).join(', ');
  return `Bar of ${bar.length}${DIVISION[bar[0]?.notes.length ?? 1]}: ${levels}`;
}

const PLAIN_NAMES = ['halves', 'quarters', 'eighths', 'sixteenths', 'thirty-seconds'];
const TUPLET_NAMES: Record<number, string> = { 3: 'triplets', 5: 'quintuplets', 6: 'sextuplets' };

/** What a drummer calls the notes `noteValue` writes: eighths in 7/8, triplets for three in a quarter. */
export function noteName(unit: BeatUnit, sub: Subdivision): string {
  const { beams, open, dotted, tuplet } = noteValue(unit, sub);
  if (tuplet) return TUPLET_NAMES[tuplet];
  const plain = PLAIN_NAMES[open ? 0 : beams + 1];
  return dotted ? `dotted ${plain}` : plain;
}
