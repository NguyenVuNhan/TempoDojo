import * as alphaTab from '@coderline/alphatab';
import {
  buildSheet,
  steadyBars,
  withMarks,
  type DrumSheet,
  type Hit,
} from '@tempodojo/core-drumsheet';
import {
  articulationIndexFor,
  buildSheetScore,
  DRUM_ARTICULATIONS,
  firstChangedBarIndex,
} from './sheet-score';

function makeSteadySheet(
  barCount: number,
  hits: Hit[],
  opts: { beatDur?: number; start?: number; pickupBeats?: number; beatsPerBar?: number } = {},
): DrumSheet {
  const beatDur = opts.beatDur ?? 0.5;
  const start = opts.start ?? 0;
  const beatsPerBar = opts.beatsPerBar ?? 4;
  const pickupBeats = opts.pickupBeats ?? 0;
  const felt: [t: number, down: 0 | 1][] = [];
  for (let i = 0; i < pickupBeats; i++) {
    felt.push([start + i * beatDur, 0]);
  }
  const bodyStart = start + pickupBeats * beatDur;
  for (let b = 0; b < barCount; b++) {
    for (let j = 0; j < beatsPerBar; j++) {
      felt.push([bodyStart + (b * beatsPerBar + j) * beatDur, j === 0 ? 1 : 0]);
    }
  }
  const duration = bodyStart + barCount * beatsPerBar * beatDur;
  const bars = steadyBars(felt, duration);
  if (!bars) throw new Error('expected steady bars');
  return buildSheet(withMarks(hits, []), bars);
}

describe('sheet-score', () => {
  it('assigns every drum kind a unique alphaTab articulation name, id, line and head', () => {
    const names = DRUM_ARTICULATIONS.map((a) => a.name);
    expect(new Set(names).size).toBe(DRUM_ARTICULATIONS.length);

    const byKind = new Map(DRUM_ARTICULATIONS.map((a) => [a.kind, a]));
    expect(byKind.get('kick')?.staffLine).toBe(7);
    expect(byKind.get('snare')?.staffLine).toBe(3);
    expect(byKind.get('tom.high')?.staffLine).toBe(1);
    expect(byKind.get('tom')?.staffLine).toBe(2);
    expect(byKind.get('tom.mid')?.staffLine).toBe(2);
    expect(byKind.get('tom.low')?.staffLine).toBe(5);
    expect(byKind.get('hihat')?.staffLine).toBe(-1);
    expect(byKind.get('hihat.closed')?.staffLine).toBe(-1);
    expect(byKind.get('hihat.open')?.staffLine).toBe(-1);
    expect(byKind.get('hihat.pedal')?.staffLine).toBe(9);
    expect(byKind.get('cymbal')?.staffLine).toBe(-2);
    expect(byKind.get('cymbal.crash')?.staffLine).toBe(-2);
    expect(byKind.get('cymbal.ride')?.staffLine).toBe(0);

    // Diamond U+E0DD for unknown cymbal, circle-X for open hi-hat, X for hi-hat/crash/ride.
    expect(byKind.get('cymbal')?.noteHead).toBe(0xe0dd);
    expect(byKind.get('hihat.open')?.noteHead).toBe(alphaTab.model.MusicFontSymbol.NoteheadCircleX);
    expect(byKind.get('hihat')?.noteHead).toBe(alphaTab.model.MusicFontSymbol.NoteheadXBlack);
    expect(byKind.get('hihat.closed')?.noteHead).toBe(alphaTab.model.MusicFontSymbol.NoteheadXBlack);
    expect(byKind.get('cymbal.crash')?.noteHead).toBe(alphaTab.model.MusicFontSymbol.NoteheadXBlack);
    expect(byKind.get('cymbal.ride')?.noteHead).toBe(alphaTab.model.MusicFontSymbol.NoteheadXBlack);

    // Distinct names even where staff line and head match.
    expect(byKind.get('hihat')?.name).not.toBe(byKind.get('hihat.closed')?.name);
    expect(byKind.get('tom')?.name).not.toBe(byKind.get('tom.mid')?.name);
  });

  it('maps unknown details to their family and drops unknown families', () => {
    expect(articulationIndexFor('hihat.half')).toBe(articulationIndexFor('hihat'));
    expect(articulationIndexFor('cymbal.splash')).toBe(articulationIndexFor('cymbal'));
    expect(articulationIndexFor('tom.floor')).toBe(articulationIndexFor('tom'));
    expect(articulationIndexFor('cowbell')).toBeNull();
    expect(articulationIndexFor('percussion.shaker')).toBeNull();
  });

  it('builds one neutral-clef percussion staff, one voice, stems up, and grey unsure notes', () => {
    const sheet = makeSteadySheet(2, [
      [0.0, 'kick', 0.9, 0.95],
      [0.0, 'cymbal', 0.5, 0.5],
      [0.5, 'snare', 0.9, 0.95],
      [0.5, 'cowbell', 0.9, 0.99],
    ]);

    const { score } = buildSheetScore(sheet, '#858585');
    expect(score.tracks).toHaveLength(1);
    const track = score.tracks[0];
    expect(track.percussionArticulations).toHaveLength(DRUM_ARTICULATIONS.length);
    expect(track.staves).toHaveLength(1);

    const staff = track.staves[0];
    expect(staff.isPercussion).toBe(true);
    expect(staff.showStandardNotation).toBe(true);
    expect(staff.showTablature).toBe(false);
    expect(staff.showNumbered).toBe(false);
    expect(staff.showSlash).toBe(false);
    expect(staff.bars).toHaveLength(2);

    const bar0 = staff.bars[0];
    expect(bar0.clef).toBe(alphaTab.model.Clef.Neutral);
    expect(bar0.voices).toHaveLength(1);

    const beats = bar0.voices[0].beats;
    for (const beat of beats) {
      expect(beat.preferredBeamDirection).toBe(alphaTab.rendering.BeamDirection.Up);
    }

    // Beat 0: kick (sure) + cymbal (unsure, grey via note.style).
    const firstNotes = beats[0].notes;
    expect(firstNotes).toHaveLength(2);
    const kickNote = firstNotes.find((n) => n.percussionArticulation === articulationIndexFor('kick'));
    const cymNote = firstNotes.find((n) => n.percussionArticulation === articulationIndexFor('cymbal'));
    expect(kickNote?.style).toBeUndefined();
    const greyColor = cymNote?.style?.colors.get(alphaTab.model.NoteSubElement.StandardNotationNoteHead);
    expect(greyColor?.r).toBe(0x85);
    expect(greyColor?.g).toBe(0x85);
    expect(greyColor?.b).toBe(0x85);

    // Beat 1: snare only (cowbell dropped).
    expect(beats[1].notes).toHaveLength(1);
    expect(beats[1].notes[0].percussionArticulation).toBe(articulationIndexFor('snare'));

    // Beats 2 and 3: quarter rests.
    expect(beats[2].isRest).toBe(true);
    expect(beats[2].isEmpty).toBe(false);
    expect(beats[2].duration).toBe(alphaTab.model.Duration.Quarter);
  });

  it('numbers a pickup bar 0 and bar 1 as 1 without anacrusis tick collapse', () => {
    const sheet = makeSteadySheet(
      3,
      [
        [0.0, 'snare', 0.9, 0.95],
        [0.5, 'tom.low', 0.9, 0.95],
        [1.0, 'kick', 0.9, 0.95],
      ],
      { pickupBeats: 2, beatDur: 0.5 },
    );
    expect(sheet.bars[0].number).toBe(0);
    expect(sheet.bars[1].number).toBe(1);

    const { score } = buildSheetScore(sheet, '#858585');
    expect(score.masterBars[0].isAnacrusis).toBe(false);
    expect(score.masterBars[0].barNumberText).toBe('0');
    expect(score.masterBars[0].timeSignatureNumerator).toBe(2);
    expect(score.masterBars[1].barNumberText).toBe('1');
    expect(score.masterBars[1].timeSignatureNumerator).toBe(4);
    expect(score.masterBars[1].start).toBeGreaterThan(0);
  });

  it('extends each note until the next in its beat across 16ths, triplets, sextuplets, 32nds and 6/8', () => {
    const sheet: DrumSheet = {
      unit: 4,
      bars: [
        {
          number: 1,
          from: 0,
          to: 2.0,
          steady: true,
          beats: [
            // Dotted eighth + sixteenth (slots 0 and 3 of 4)
            {
              t: 0.0,
              places: [
                { notes: [{ t: 0.0, kind: 'kick', sure: true }] },
                { notes: [] },
                { notes: [] },
                { notes: [{ t: 0.375, kind: 'kick', sure: true }] },
              ],
            },
            // Triplet shuffle (slots 0 and 2 of 3)
            {
              t: 0.5,
              places: [
                { notes: [{ t: 0.5, kind: 'snare', sure: true }] },
                { notes: [] },
                { notes: [{ t: 0.833, kind: 'snare', sure: true }] },
              ],
            },
            // Sextuplet (6 slots)
            {
              t: 1.0,
              places: [
                { notes: [{ t: 1.0, kind: 'tom.high', sure: true }] },
                { notes: [{ t: 1.083, kind: 'tom.high', sure: true }] },
                { notes: [{ t: 1.167, kind: 'tom.mid', sure: true }] },
                { notes: [{ t: 1.25, kind: 'tom.mid', sure: true }] },
                { notes: [{ t: 1.333, kind: 'tom.low', sure: true }] },
                { notes: [{ t: 1.417, kind: 'tom.low', sure: true }] },
              ],
            },
            // 32nds (8 slots, note at 0 and 7)
            {
              t: 1.5,
              places: [
                { notes: [{ t: 1.5, kind: 'hihat.closed', sure: true }] },
                { notes: [] },
                { notes: [] },
                { notes: [] },
                { notes: [] },
                { notes: [] },
                { notes: [] },
                { notes: [{ t: 1.9375, kind: 'hihat.open', sure: true }] },
              ],
            },
          ],
        },
      ],
    };

    const { score, barBeats } = buildSheetScore(sheet, '#858585');
    const [b0, b1, b2, b3] = barBeats[0];

    // Beat 0: dotted eighth + 16th = 960 ticks
    expect(b0).toHaveLength(2);
    expect(b0[0].duration).toBe(alphaTab.model.Duration.Eighth);
    expect(b0[0].dots).toBe(1);
    expect(b0[1].duration).toBe(alphaTab.model.Duration.Sixteenth);
    expect(b0[0].playbackDuration + b0[1].playbackDuration).toBe(960);

    // Beat 1: quarter triplet + eighth triplet = 960 ticks
    expect(b1).toHaveLength(2);
    expect(b1[0].tupletNumerator).toBe(3);
    expect(b1[0].tupletDenominator).toBe(2);
    expect(b1[0].playbackDuration + b1[1].playbackDuration).toBe(960);

    // Beat 2: 6 sixteenth-triplets = 960 ticks
    expect(b2).toHaveLength(6);
    expect(b2.reduce((sum, b) => sum + b.playbackDuration, 0)).toBe(960);

    // Beat 3: 32nd decomposition sums to exact 960 ticks
    expect(b3.reduce((sum, b) => sum + b.playbackDuration, 0)).toBe(960);
    expect(score.masterBars[0].calculateDuration()).toBe(3840);

    // 6/8 sheet
    const sheet68 = makeSteadySheet(2, [[0, 'kick', 0.9, 0.95]], { beatsPerBar: 6, beatDur: 0.25 });
    expect(sheet68.unit).toBe(8);
    const built68 = buildSheetScore(sheet68, '#858585');
    expect(built68.score.masterBars[0].timeSignatureNumerator).toBe(6);
    expect(built68.score.masterBars[0].timeSignatureDenominator).toBe(8);
  });

  it('marks unsteady bars with dashed bar lines and Bars unsure only at the start of each stretch', () => {
    const sheet = makeSteadySheet(5, [[0, 'kick', 0.9, 0.95]]);
    sheet.bars[1].steady = false;
    sheet.bars[2].steady = false;
    sheet.bars[4].steady = false;

    const { score } = buildSheetScore(sheet, '#858585');
    const bars = score.tracks[0].staves[0].bars;

    expect(score.masterBars[0].section).toBeNull();
    expect(score.masterBars[1].section?.text).toBe('Bars unsure');
    expect(score.masterBars[2].section).toBeNull();
    expect(score.masterBars[3].section).toBeNull();
    expect(score.masterBars[4].section?.text).toBe('Bars unsure');

    expect(bars[0].barLineRight).toBe(alphaTab.model.BarLineStyle.Automatic);
    expect(bars[1].barLineLeft).toBe(alphaTab.model.BarLineStyle.Dashed);
    expect(bars[1].barLineRight).toBe(alphaTab.model.BarLineStyle.Dashed);
    // Avoid double bar line between consecutive unsteady bars 1 and 2.
    expect(bars[2].barLineLeft).toBe(alphaTab.model.BarLineStyle.Automatic);
    expect(bars[2].barLineRight).toBe(alphaTab.model.BarLineStyle.Dashed);
    expect(bars[3].barLineLeft).toBe(alphaTab.model.BarLineStyle.Automatic);
    expect(bars[3].barLineRight).toBe(alphaTab.model.BarLineStyle.Automatic);
    expect(bars[4].barLineLeft).toBe(alphaTab.model.BarLineStyle.Dashed);
    expect(bars[4].barLineRight).toBe(alphaTab.model.BarLineStyle.Dashed);
  });

  it('adds one sync point per bar from bar.from plus the end of the last bar', () => {
    const sheet = makeSteadySheet(3, [[1.0, 'kick', 0.9, 0.95]], { start: 1.0, beatDur: 0.5 });
    const { score, durationMs } = buildSheetScore(sheet, '#858585');
    const syncs = score.exportFlatSyncPoints();

    expect(syncs).toEqual([
      { barIndex: 0, barOccurence: 0, barPosition: 0, millisecondOffset: 1000 },
      { barIndex: 1, barOccurence: 0, barPosition: 0, millisecondOffset: 3000 },
      { barIndex: 2, barOccurence: 0, barPosition: 0, millisecondOffset: 5000 },
      { barIndex: 2, barOccurence: 0, barPosition: 1, millisecondOffset: 7000 },
    ]);
    expect(durationMs).toBe(7000);
  });

  it('firstChangedBarIndex returns null when equal and exact index when a bar changes', () => {
    const a = makeSteadySheet(4, [[0, 'kick', 0.9, 0.95]]);
    const b = makeSteadySheet(4, [[0, 'kick', 0.9, 0.95]]);
    expect(firstChangedBarIndex(null, a)).toBe(0);
    expect(firstChangedBarIndex(a, b)).toBeNull();

    b.bars[2].beats[1].places[0].notes.push({ t: b.bars[2].beats[1].t, kind: 'snare', sure: true });
    expect(firstChangedBarIndex(a, b)).toBe(2);

    b.bars[2].beats[1].places[0].notes[0].sure = false;
    expect(firstChangedBarIndex(a, b)).toBe(2);

    const shorter = { unit: a.unit, bars: a.bars.slice(0, 3) };
    expect(firstChangedBarIndex(a, shorter)).toBe(0);
  });
});
