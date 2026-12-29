import * as alphaTab from '@coderline/alphatab';
import { familyOf, type DrumSheet, type SheetBar, type SheetBeat, type SheetNote } from '@tempodojo/core-drumsheet';
import { parseCssColor } from './alphatab-common';

export interface DrumArticulationSpec {
  readonly kind: string;
  readonly name: string;
  readonly staffLine: number;
  readonly midi: number;
  readonly noteHead: alphaTab.model.MusicFontSymbol;
}

const HEAD_NORMAL = alphaTab.model.MusicFontSymbol.NoteheadBlack;
const HEAD_CROSS = alphaTab.model.MusicFontSymbol.NoteheadXBlack;
const HEAD_CIRCLE_X = alphaTab.model.MusicFontSymbol.NoteheadCircleX;
const HEAD_DIAMOND = alphaTab.model.MusicFontSymbol.NoteheadDiamondWhite;

/**
 * Every known drum kind has its own alphaTab articulation name (even when two share a staff line
 * and note head), so exporting to Guitar Pro later keeps them separate.
 */
export const DRUM_ARTICULATIONS: readonly DrumArticulationSpec[] = [
  { kind: 'kick', name: 'Kick', staffLine: 7, midi: 36, noteHead: HEAD_NORMAL },
  { kind: 'snare', name: 'Snare', staffLine: 3, midi: 38, noteHead: HEAD_NORMAL },
  { kind: 'tom', name: 'Tom', staffLine: 2, midi: 47, noteHead: HEAD_NORMAL },
  { kind: 'tom.high', name: 'Tom high', staffLine: 1, midi: 50, noteHead: HEAD_NORMAL },
  { kind: 'tom.mid', name: 'Tom mid', staffLine: 2, midi: 47, noteHead: HEAD_NORMAL },
  { kind: 'tom.low', name: 'Tom low', staffLine: 5, midi: 41, noteHead: HEAD_NORMAL },
  { kind: 'hihat', name: 'Hihat', staffLine: -1, midi: 42, noteHead: HEAD_CROSS },
  { kind: 'hihat.closed', name: 'Hihat closed', staffLine: -1, midi: 42, noteHead: HEAD_CROSS },
  { kind: 'hihat.open', name: 'Hihat open', staffLine: -1, midi: 46, noteHead: HEAD_CIRCLE_X },
  { kind: 'hihat.pedal', name: 'Hihat pedal', staffLine: 9, midi: 44, noteHead: HEAD_CROSS },
  { kind: 'cymbal', name: 'Cymbal', staffLine: -2, midi: 49, noteHead: HEAD_DIAMOND },
  { kind: 'cymbal.crash', name: 'Cymbal crash', staffLine: -2, midi: 49, noteHead: HEAD_CROSS },
  { kind: 'cymbal.ride', name: 'Cymbal ride', staffLine: 0, midi: 51, noteHead: HEAD_CROSS },
];

const ARTICULATION_BY_KIND = new Map<string, number>(
  DRUM_ARTICULATIONS.map((spec, index) => [spec.kind, index]),
);

/** Resolves a hit kind to its articulation index, falling back to its family; unknown families return null. */
export function articulationIndexFor(kind: string): number | null {
  const exact = ARTICULATION_BY_KIND.get(kind);
  if (exact !== undefined) return exact;
  const fam = familyOf(kind);
  const byFamily = ARTICULATION_BY_KIND.get(fam);
  return byFamily !== undefined ? byFamily : null;
}

export interface SheetBeatMeta {
  /** 0-based index into DrumSheet.bars. */
  barIndex: number;
  /** 0-based index into SheetBar.beats. */
  beatIndex: number;
  /** Start time of the SheetBeat in seconds. */
  beatTime: number;
  /** Start time of this rendered alphaTab Beat in seconds. */
  startTime: number;
  /** End time of this rendered alphaTab Beat in seconds. */
  endTime: number;
}

export interface BuiltSheetScore {
  score: alphaTab.model.Score;
  beatMap: WeakMap<alphaTab.model.Beat, SheetBeatMeta>;
  /** barBeats[barIndex][beatIndex] holds the alphaTab Beats emitted for that SheetBeat. */
  barBeats: alphaTab.model.Beat[][][];
  /** End time of the last bar in milliseconds. */
  durationMs: number;
}

interface DrawableNote {
  articulation: number;
  sure: boolean;
}

function drawableNotesOf(notes: readonly SheetNote[]): DrawableNote[] {
  const out: DrawableNote[] = [];
  for (const note of notes) {
    const articulation = articulationIndexFor(note.kind);
    if (articulation !== null) {
      out.push({ articulation, sure: note.sure });
    }
  }
  return out;
}

function makeBeat(
  duration: number,
  dots: number,
  tupletNum: number,
  tupletDen: number,
  notes: readonly DrawableNote[],
  grey: alphaTab.model.Color | null,
): alphaTab.model.Beat {
  const beat = new alphaTab.model.Beat();
  beat.preferredBeamDirection = alphaTab.rendering.BeamDirection.Up;
  beat.duration = duration as alphaTab.model.Duration;
  beat.dots = dots;
  if (tupletNum > 0) {
    beat.tupletNumerator = tupletNum;
    beat.tupletDenominator = tupletDen;
  }
  for (const item of notes) {
    const note = new alphaTab.model.Note();
    note.percussionArticulation = item.articulation;
    if (!item.sure && grey) {
      note.style = new alphaTab.model.NoteStyle();
      note.style.colors.set(alphaTab.model.NoteSubElement.StandardNotationNoteHead, grey);
    }
    beat.addNote(note);
  }
  if (beat.notes.length === 0) {
    beat.isEmpty = false;
  }
  return beat;
}

interface EmittedSlice {
  beat: alphaTab.model.Beat;
  /** Fractional start within the SheetBeat, [0, 1). */
  fracStart: number;
  /** Fractional end within the SheetBeat, (0, 1]. */
  fracEnd: number;
}

function emitBinarySlices(
  places: readonly DrawableNote[][],
  unit: 4 | 8,
  grey: alphaTab.model.Color | null,
): EmittedSlice[] {
  const n = places.length;
  const occ: number[] = [];
  for (let i = 0; i < n; i++) {
    if (places[i].length > 0) occ.push(i);
  }
  if (occ.length === 0) {
    return [{ beat: makeBeat(unit, 0, 0, 0, [], grey), fracStart: 0, fracEnd: 1 }];
  }
  if (occ[0] !== 0) occ.unshift(0);

  const out: EmittedSlice[] = [];
  for (let idx = 0; idx < occ.length; idx++) {
    const start = occ[idx];
    const end = idx + 1 < occ.length ? occ[idx + 1] : n;
    let pos = start;
    let rem = end - start;
    let first = true;
    while (rem > 0) {
      let bestTake = 1;
      let bestDur = 1;
      let bestDots = 0;
      for (const d of [8, 4, 2, 1]) {
        if (d > n) continue;
        if (d % 2 === 0 && (d * 3) / 2 <= rem && (d * 3) / 2 <= n && (d * 3) / 2 > bestTake) {
          bestTake = (d * 3) / 2;
          bestDur = d;
          bestDots = 1;
        }
        if (d <= rem && d > bestTake) {
          bestTake = d;
          bestDur = d;
          bestDots = 0;
        }
      }
      const duration = Math.round(unit * (n / bestDur));
      const notes = first ? places[start] : [];
      out.push({
        beat: makeBeat(duration, bestDots, 0, 0, notes, grey),
        fracStart: pos / n,
        fracEnd: (pos + bestTake) / n,
      });
      first = false;
      pos += bestTake;
      rem -= bestTake;
    }
  }
  return out;
}

/** Emits one 3-slot triplet group spanning [baseFrac, baseFrac + spanFrac] of duration `groupDur`. */
function emitTripletGroup(
  slots: readonly DrawableNote[][],
  groupDur: number,
  baseFrac: number,
  spanFrac: number,
  grey: alphaTab.model.Color | null,
): EmittedSlice[] {
  const occ: number[] = [];
  for (let i = 0; i < 3; i++) {
    if (slots[i].length > 0) occ.push(i);
  }
  // Empty group or only slot 0 occupied: fills the whole group without a tuplet bracket.
  if (occ.length === 0) {
    return [{ beat: makeBeat(groupDur, 0, 0, 0, [], grey), fracStart: baseFrac, fracEnd: baseFrac + spanFrac }];
  }
  if (occ.length === 1 && occ[0] === 0) {
    return [{ beat: makeBeat(groupDur, 0, 0, 0, slots[0], grey), fracStart: baseFrac, fracEnd: baseFrac + spanFrac }];
  }
  if (occ[0] !== 0) occ.unshift(0);

  const out: EmittedSlice[] = [];
  for (let idx = 0; idx < occ.length; idx++) {
    const start = occ[idx];
    const end = idx + 1 < occ.length ? occ[idx + 1] : 3;
    const len = end - start;
    // 2 triplet slots = 1x groupDur under 3:2; 1 triplet slot = 2x groupDur under 3:2.
    const dur = len === 2 ? groupDur : groupDur * 2;
    out.push({
      beat: makeBeat(dur, 0, 3, 2, slots[start], grey),
      fracStart: baseFrac + (start / 3) * spanFrac,
      fracEnd: baseFrac + (end / 3) * spanFrac,
    });
  }
  return out;
}

function emitBeatSlices(
  beat: SheetBeat,
  unit: 4 | 8,
  grey: alphaTab.model.Color | null,
): EmittedSlice[] {
  const places = beat.places.map((place) => drawableNotesOf(place.notes));
  const n = places.length;
  if (n === 0) {
    return [{ beat: makeBeat(unit, 0, 0, 0, [], grey), fracStart: 0, fracEnd: 1 }];
  }
  if (n === 3) {
    return emitTripletGroup(places, unit, 0, 1, grey);
  }
  if (n === 6) {
    return [
      ...emitTripletGroup(places.slice(0, 3), unit * 2, 0, 0.5, grey),
      ...emitTripletGroup(places.slice(3, 6), unit * 2, 0.5, 0.5, grey),
    ];
  }
  return emitBinarySlices(places, unit, grey);
}

/** Builds an alphaTab Score directly from a DrumSheet. */
export function buildSheetScore(
  sheet: DrumSheet,
  greyColor: string,
  settings?: alphaTab.Settings,
): BuiltSheetScore {
  const grey = parseCssColor(greyColor);
  const score = new alphaTab.model.Score();

  const track = new alphaTab.model.Track();
  track.percussionArticulations = DRUM_ARTICULATIONS.map(
    (spec, id) =>
      new alphaTab.model.InstrumentArticulation(
        spec.name,
        spec.staffLine,
        spec.midi,
        spec.noteHead,
        spec.noteHead,
        spec.noteHead,
        alphaTab.model.MusicFontSymbol.None,
        alphaTab.model.TechniqueSymbolPlacement.Inside,
        id,
      ),
  );
  track.ensureStaveCount(1);
  const staff = track.staves[0];
  staff.isPercussion = true;
  staff.showTablature = false;
  staff.showNumbered = false;
  staff.showSlash = false;
  staff.showStandardNotation = true;
  staff.standardNotationLineCount = 5;
  score.addTrack(track);

  const beatMap = new WeakMap<alphaTab.model.Beat, SheetBeatMeta>();
  const barBeats: alphaTab.model.Beat[][][] = [];
  const syncPoints: alphaTab.model.FlatSyncPoint[] = [];

  for (let barIndex = 0; barIndex < sheet.bars.length; barIndex++) {
    const bar = sheet.bars[barIndex];
    const prevBar = barIndex > 0 ? sheet.bars[barIndex - 1] : null;

    const mb = new alphaTab.model.MasterBar();
    mb.timeSignatureNumerator = Math.max(1, bar.beats.length);
    mb.timeSignatureDenominator = sheet.unit;
    if (barIndex === 0 || (prevBar && bar.number !== prevBar.number + 1)) {
      mb.customBarNumber = bar.number;
    }
    if (!bar.steady && (barIndex === 0 || (prevBar && prevBar.steady))) {
      const section = new alphaTab.model.Section();
      section.text = 'Bars unsure';
      mb.section = section;
    }
    score.addMasterBar(mb);

    syncPoints.push({
      barIndex,
      barOccurence: 0,
      barPosition: 0,
      millisecondOffset: Math.max(0, bar.from * 1000),
    });

    const bb = new alphaTab.model.Bar();
    bb.clef = alphaTab.model.Clef.Neutral;
    if (!bar.steady) {
      if (prevBar && prevBar.steady) {
        bb.barLineLeft = alphaTab.model.BarLineStyle.Dashed;
      }
      bb.barLineRight = alphaTab.model.BarLineStyle.Dashed;
    }
    staff.addBar(bb);

    const voice = new alphaTab.model.Voice();
    bb.addVoice(voice);

    const emittedForBar: alphaTab.model.Beat[][] = [];
    if (bar.beats.length === 0) {
      const rest = makeBeat(sheet.unit, 0, 0, 0, [], grey);
      voice.addBeat(rest);
      beatMap.set(rest, {
        barIndex,
        beatIndex: 0,
        beatTime: bar.from,
        startTime: bar.from,
        endTime: bar.to,
      });
      emittedForBar.push([rest]);
    } else {
      for (let beatIndex = 0; beatIndex < bar.beats.length; beatIndex++) {
        const sheetBeat = bar.beats[beatIndex];
        const beatStart = sheetBeat.t;
        const beatEnd = beatIndex + 1 < bar.beats.length ? bar.beats[beatIndex + 1].t : bar.to;
        const beatSpan = Math.max(0, beatEnd - beatStart);
        const slices = emitBeatSlices(sheetBeat, sheet.unit, grey);
        const emittedForBeat: alphaTab.model.Beat[] = [];
        for (const slice of slices) {
          voice.addBeat(slice.beat);
          beatMap.set(slice.beat, {
            barIndex,
            beatIndex,
            beatTime: beatStart,
            startTime: beatStart + beatSpan * slice.fracStart,
            endTime: beatStart + beatSpan * slice.fracEnd,
          });
          emittedForBeat.push(slice.beat);
        }
        emittedForBar.push(emittedForBeat);
      }
    }
    barBeats.push(emittedForBar);
  }

  const lastBar = sheet.bars.at(-1);
  const durationMs = lastBar ? Math.max(0, lastBar.to * 1000) : 0;
  if (lastBar && lastBar.to > lastBar.from) {
    syncPoints.push({
      barIndex: sheet.bars.length - 1,
      barOccurence: 0,
      barPosition: 1,
      millisecondOffset: durationMs,
    });
  }

  score.applyFlatSyncPoints(syncPoints);
  score.finish(settings ?? new alphaTab.Settings());

  return { score, beatMap, barBeats, durationMs };
}

function barsEqual(a: SheetBar, b: SheetBar): boolean {
  if (
    a.number !== b.number ||
    a.from !== b.from ||
    a.to !== b.to ||
    a.steady !== b.steady ||
    a.beats.length !== b.beats.length
  ) {
    return false;
  }
  for (let i = 0; i < a.beats.length; i++) {
    const ba = a.beats[i];
    const bb = b.beats[i];
    if (ba.t !== bb.t || ba.places.length !== bb.places.length) return false;
    for (let j = 0; j < ba.places.length; j++) {
      const na = ba.places[j].notes;
      const nb = bb.places[j].notes;
      if (na.length !== nb.length) return false;
      for (let k = 0; k < na.length; k++) {
        if (na[k].kind !== nb[k].kind || na[k].sure !== nb[k].sure || na[k].t !== nb[k].t) {
          return false;
        }
      }
    }
  }
  return true;
}

/**
 * Returns the index of the first bar that changed between `prev` and `next`,
 * or `null` when both sheets are identical.
 */
export function firstChangedBarIndex(prev: DrumSheet | null, next: DrumSheet): number | null {
  if (!prev || prev.unit !== next.unit || prev.bars.length !== next.bars.length) {
    return 0;
  }
  for (let i = 0; i < next.bars.length; i++) {
    if (!barsEqual(prev.bars[i], next.bars[i])) return i;
  }
  return null;
}
