import { familyOf, type SheetNote, type Sign } from '@tempodojo/core-drumsheet';

export type Family = 'cymbal' | 'hihat' | 'tom' | 'snare' | 'kick';
export interface Choice { kind: string; name: string; letter: string }
export interface DrumRow {
  family: Family;
  name: string;
  many: boolean;
  which: readonly Choice[];
  signs: readonly Sign[];
}

export const ROWS: readonly DrumRow[] = [
  {
    family: 'cymbal', name: 'Cymbal', many: true, signs: ['accent'],
    which: [
      { kind: 'cymbal.crash', name: 'Crash 1', letter: 'C1' },
      { kind: 'cymbal.crashtwo', name: 'Crash 2', letter: 'C2' },
      { kind: 'cymbal.ride', name: 'Ride', letter: 'R' },
      { kind: 'cymbal.bell', name: 'Ride bell', letter: 'B' },
    ],
  },
  {
    family: 'hihat', name: 'Hi-hat', many: false, signs: ['accent'],
    which: [
      { kind: 'hihat.closed', name: 'Closed', letter: '+' },
      { kind: 'hihat.open', name: 'Open', letter: 'o' },
      { kind: 'hihat.pedal', name: 'Pedal', letter: 'P' },
    ],
  },
  {
    family: 'tom', name: 'Tom', many: true, signs: ['accent', 'flam', 'drag', 'buzz'],
    which: [
      { kind: 'tom.high', name: 'High', letter: 'H' },
      { kind: 'tom.mid', name: 'Middle', letter: 'M' },
      { kind: 'tom.low', name: 'Low', letter: 'L' },
    ],
  },
  {
    family: 'snare', name: 'Snare', many: false, signs: ['accent', 'ghost', 'flam', 'drag', 'buzz'],
    which: [
      { kind: 'snare', name: 'Normal', letter: '' },
      { kind: 'snare.rim', name: 'Rimshot', letter: 'RS' },
      { kind: 'snare.cross', name: 'Cross-stick', letter: 'X' },
    ],
  },
  { family: 'kick', name: 'Kick', many: false, signs: ['accent'], which: [] },
];

export const LOUDNESS: readonly Sign[] = ['accent', 'ghost'];
export const EXTRA: readonly Sign[] = ['flam', 'drag', 'buzz'];
export const SIGNS: Record<Sign, { name: string; letter: string }> = {
  accent: { name: 'Accent', letter: '>' },
  ghost: { name: 'Ghost', letter: '( )' },
  flam: { name: 'Flam', letter: 'fl' },
  drag: { name: 'Drag', letter: 'dr' },
  buzz: { name: 'Buzz', letter: 'bz' },
};

export function kindsOf(note: SheetNote): string[] {
  return [note.kind === 'snare.normal' ? 'snare' : note.kind, ...(note.also ?? [])];
}

export function lettersOf(note: SheetNote): { main: string; corner: string } {
  const row = ROWS.find(item => item.family === familyOf(note.kind));
  const main = kindsOf(note).map(kind => row?.which.find(choice => choice.kind === kind)?.letter)
    .filter(Boolean).join('+');
  const corner = [EXTRA, LOUDNESS].map(group => note.signs?.filter(sign => group.includes(sign)).at(-1))
    .map(sign => sign && SIGNS[sign].letter).filter(Boolean).join(' ');
  return { main, corner };
}
