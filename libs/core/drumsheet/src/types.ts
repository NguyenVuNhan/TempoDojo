export type Hit = [t: number, kind: string, strength: number, sure: number];

export type Sign = 'accent' | 'ghost' | 'flam' | 'drag' | 'buzz';

export interface Swell {
  from: number;
  to: number;
  way: 'louder' | 'softer';
}

/** `sheet` in the answer about a song. */
export interface SheetNews {
  state: 'waiting' | 'ready' | 'none';
  run: string | null;
  marksAt: number;
  writes?: number;
}

/** GET songs/{id}/sheet */
export interface SheetAnswer {
  state: SheetNews['state'];
  run: string | null;
  hits: Hit[];
  doubt: 'soft' | 'few' | null;
  marks: SheetMark[];
  marksAt: number;
  writes?: number;
}

interface MarkBase {
  id: string;
  at: number;
  /** The run it was made on. */
  base: string;
  /** The bar's beginning and end, then. */
  bar: [from: number, to: number];
}

export type SheetMark = MarkBase &
  (
    | { say: 'is'; t: number; kind: string; also?: string[]; signs?: Sign[] }
    | { say: 'not'; t: number; kind: string }
    /** The bar holds exactly these notes. */
    | { say: 'right'; notes: [t: number, kind: string][]; signs?: [note: number, signs: Sign[]][] }
    | { say: 'swell'; t: number; to: number; way: Swell['way'] | 'none' }
    /** Forget everything said before about the times in `bar`; for the whole song, bar is [0, duration]. */
    | { say: 'draft' }
    /** Takes one mark back. */
    | { say: 'undo'; of: string }
  );

export interface SheetNote {
  t: number;
  kind: string;
  sure: boolean;
  also?: string[];
  signs?: Sign[];
}

export interface SheetPlace {
  notes: SheetNote[];
}

/** One beat with its places: 1, 2, 3, 4, 6 or 8. */
export interface SheetBeat {
  t: number;
  places: SheetPlace[];
}

export interface SheetBar {
  number: number;
  from: number;
  to: number;
  steady: boolean;
  beats: SheetBeat[];
}

export interface DrumSheet {
  unit: 4 | 8;
  bars: SheetBar[];
  swells?: Swell[];
}
