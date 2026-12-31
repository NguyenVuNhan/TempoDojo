import { model } from '@coderline/alphatab';
import type { DrumSheet, SheetNote } from '@tempodojo/core-drumsheet';
import { buildSheetScore, DRUM_ARTICULATIONS, firstChangedBarIndex } from './sheet-score';

type Hit = Partial<SheetNote> & { kind: string };

function sheet(...bars: Hit[][][]): DrumSheet {
  return {
    unit: 4,
    bars: bars.map((places, i) => ({
      number: i + 1,
      steady: true,
      from: i,
      to: i + 1,
      beats: [
        {
          t: i,
          places: places.map((hits, j) => ({
            notes: hits.map((hit) => ({
              t: i + j / places.length,
              sure: true,
              ...hit,
            })),
          })),
        },
      ],
    })),
  };
}

const build = (source: DrumSheet) => buildSheetScore(source, '#858585');
const kind = (note: model.Note) => DRUM_ARTICULATIONS[note.percussionArticulation].kind;
const head = model.MusicFontSymbol;
const kick = [{ kind: 'kick' }];

describe('drum signs', () => {
  it.each([
    ['kick', 7, 36, head.NoteheadBlack],
    ['snare', 3, 38, head.NoteheadBlack],
    ['snare.normal', 3, 38, head.NoteheadBlack],
    ['snare.rim', 3, 38, head.NoteheadSlashedBlack1],
    ['snare.cross', 3, 37, head.NoteheadCircleX],
    ['tom', 2, 47, head.NoteheadBlack],
    ['tom.high', 1, 50, head.NoteheadBlack],
    ['tom.mid', 2, 47, head.NoteheadBlack],
    ['tom.low', 5, 41, head.NoteheadBlack],
    ['cymbal', -2, 49, head.NoteheadDiamondWhite],
    ['cymbal.crash', -2, 49, head.NoteheadXBlack],
    ['cymbal.crashtwo', -4, 57, head.NoteheadXBlack],
    ['cymbal.ride', 0, 51, head.NoteheadXBlack],
    ['cymbal.bell', 0, 53, head.NoteheadDiamondBlack],
    ['hihat', -1, 42, head.NoteheadXBlack],
    ['hihat.closed', -1, 42, head.NoteheadXBlack],
    ['hihat.open', -1, 46, head.NoteheadXBlack],
    ['hihat.pedal', 9, 44, head.NoteheadXBlack],
  ] as const)('draws %s', (name, staffLine, midi, noteHead) => {
    const [note] = build(sheet([[{ kind: name }]])).barBeats[0][0][0].notes;
    expect(DRUM_ARTICULATIONS[note.percussionArticulation]).toMatchObject({
      kind: name,
      staffLine,
      midi,
      noteHead,
    });
  });

  it('marks only the first explicit closing after opening, with a shared accent over the text', () => {
    const closed = [{ kind: 'hihat.closed' }];
    const { barBeats, score } = build(
      sheet(
        [closed, [{ kind: 'hihat.open', signs: ['accent'] }]],
        [
          [{ kind: 'hihat' }],
          [...closed, { kind: 'kick', signs: ['accent'] }],
          closed,
          [{ kind: 'hihat.pedal' }],
        ],
      ),
    );
    const beats = barBeats.flat(2);
    expect(beats.map((b) => b.text || '')).toEqual(['', 'o', '', '+', '', '']);
    expect(beats[1].chord).toMatchObject({ name: '>', showDiagram: false });
    expect(beats[3].chord).toBe(beats[1].chord);
    expect(score.tracks[0].staves[0].chords?.size).toBe(1);
  });

  it('keeps ghost brackets local to the snare and draws one buzz on the shared stem', () => {
    const beat = build(sheet([[...kick, { kind: 'snare', signs: ['ghost', 'buzz'] }]]))
      .barBeats[0][0][0];
    expect(beat.notes.filter((n) => n.isGhost).map(kind)).toEqual(['snare']);
    expect(beat.tremoloPicking).toMatchObject({
      style: model.TremoloPickingStyle.BuzzRoll,
      marks: 1,
    });
  });

  it('adds both grey toms, with one slashed grace slurred to the first tom', () => {
    const { barBeats, beatMap, score } = build(
      sheet([[...kick, { kind: 'tom.mid', also: ['tom.low'], signs: ['flam'], sure: false }]]),
    );
    const [grace, main] = score.tracks[0].staves[0].bars[0].voices[0].beats;
    expect(grace.graceType).toBe(model.GraceType.BeforeBeat);
    expect(grace.notes.map(kind)).toEqual(['tom.mid']);
    expect(main.notes.map(kind).sort()).toEqual(['kick', 'tom.low', 'tom.mid']);
    expect(
      main.notes
        .filter((n) => n.style?.colors.has(model.NoteSubElement.StandardNotationNoteHead))
        .map(kind)
        .sort(),
    ).toEqual(['tom.low', 'tom.mid']);
    expect(grace.notes[0].slurDestination).toBe(main.notes.find((n) => kind(n) === 'tom.mid'));
    expect(beatMap.has(grace)).toBe(false);
    expect(barBeats.flat(2).map((b) => b.id)).toEqual([main.id]);
  });

  it('starts a bar with a slurred drag outside the timing maps', () => {
    const { score, barBeats, beatMap } = build(
      sheet([kick], [[{ kind: 'snare', signs: ['drag'] }], kick]),
    );
    const [first, second, main] = score.tracks[0].staves[0].bars[1].voices[0].beats;
    for (const grace of [first, second]) {
      expect(grace.graceType).toBe(model.GraceType.OnBeat);
      expect(beatMap.has(grace)).toBe(false);
    }
    expect(main.notes[0].slurOrigin).toBe(first.notes[0]);
    expect(barBeats[1][0]).toHaveLength(2);
    expect(beatMap.get(main)).toMatchObject({ startTime: 1, endTime: 1.5 });
  });

  it('spans bars and triplets with touching wedges, allowing 45 ms lateness', () => {
    const source = sheet([kick, kick], [kick, kick, kick], [kick]);
    source.swells = [
      { from: 0.544, to: 1.37, way: 'louder' },
      { from: 1.37, to: 2, way: 'softer' },
    ];
    const { None, Crescendo, Decrescendo } = model.CrescendoType;
    expect(
      build(source)
        .barBeats.flat(2)
        .map((b) => b.crescendo),
    ).toEqual([None, Crescendo, Crescendo, Decrescendo, Decrescendo, None]);
  });

  it('keeps a wedge continuous through a drag without timing either grace', () => {
    const source = sheet([kick, [{ kind: 'snare', signs: ['drag'] }]]);
    source.swells = [{ from: 0, to: 1, way: 'louder' }];
    const { score, barBeats } = build(source);
    const voice = score.tracks[0].staves[0].bars[0].voices[0];
    expect(barBeats[0][0]).toHaveLength(2);
    expect(voice.beats.map((b) => b.crescendo)).toEqual(
      Array(4).fill(model.CrescendoType.Crescendo),
    );
  });

  it('uses the containing beat when no slice starts within the wedge', () => {
    const source = sheet([kick], [kick]);
    source.swells = [{ from: 0.25, to: 0.5, way: 'softer' }];
    expect(build(source).barBeats[0][0][0].crescendo).toBe(model.CrescendoType.Decrescendo);
  });

  it('keeps a short wedge in the beat containing its start even within 45 ms of a bar line', () => {
    const source = sheet([kick], [kick]);
    source.swells = [{ from: 1.01, to: 1.04, way: 'louder' }];
    expect(build(source).barBeats[1][0][0].crescendo).toBe(model.CrescendoType.Crescendo);
  });

  it('redraws from the earliest changed stroke, drum or wedge start', () => {
    const base = sheet([kick], [[{ kind: 'tom.mid' }]], [kick]);
    for (const change of [{ also: ['tom.low'] }, { signs: ['buzz'] }]) {
      const next = structuredClone(base);
      Object.assign(next.bars[1].beats[0].places[0].notes[0], change);
      expect(firstChangedBarIndex(base, next)).toBe(1);
    }
    base.swells = [{ from: 1, to: 2.5, way: 'louder' }];
    expect(firstChangedBarIndex(base, structuredClone(base))).toBeNull();
    const moved = { ...base, swells: [{ ...base.swells[0], from: 2 }] };
    expect(firstChangedBarIndex(base, moved)).toBe(1);
    expect(firstChangedBarIndex(moved, base)).toBe(1);
    expect(firstChangedBarIndex(moved, { ...base, swells: [] })).toBe(2);
    expect(
      firstChangedBarIndex(base, {
        ...base,
        swells: [{ ...base.swells[0], way: 'softer' }],
      }),
    ).toBe(1);
  });
});
