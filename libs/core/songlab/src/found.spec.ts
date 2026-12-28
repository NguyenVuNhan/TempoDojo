import {
  applyChange,
  fillsBefore,
  invert,
  mergeNext,
  moveStart,
  nearestBar,
  remove,
  rename,
  sectionEnd,
  sectionTitles,
  shownList,
  splitAt,
  stepStart,
  type FoundSection,
  type FoundSections,
  type SectionChange,
  type SectionKind,
} from './found';

function makeFound(patch: Partial<FoundSections> = {}): FoundSections {
  return {
    state: 'ready',
    run: 'run-1',
    list: [
      { id: 's1', start: 0, kind: 'intro' },
      { id: 's2', start: 16, kind: 'verse' },
      { id: 's3', start: 48, kind: 'chorus' },
    ],
    drums: { changes: [], fills: [] },
    mine: null,
    shift: 0,
    duration: 96,
    beats: [],
    unsent: [],
    undo: [],
    ...patch,
  };
}

function makeChange(
  step: Pick<SectionChange, 'op' | 'before' | 'after'>,
  id = 'c1',
  at = 1_000,
  base = 'run-1',
): SectionChange {
  return { id, at, base, ...step };
}

function requireStep(
  step: Pick<SectionChange, 'op' | 'before' | 'after'> | null,
): Pick<SectionChange, 'op' | 'before' | 'after'> {
  expect(step).not.toBeNull();
  if (!step) throw new Error('expected step');
  return step;
}

/** Builds 4/4 beats at 0.5 s per beat (2 s per bar). */
function regularBeats(bars: number, barSec = 2): [number, 0 | 1][] {
  const beatSec = barSec / 4;
  const beats: [number, 0 | 1][] = [];
  for (let bar = 0; bar < bars; bar++) {
    for (let b = 0; b < 4; b++) {
      beats.push([bar * barSec + b * beatSec, b === 0 ? 1 : 0]);
    }
  }
  return beats;
}

describe('shownList', () => {
  it('returns the model list when mine is null', () => {
    const found = makeFound();
    expect(shownList(found)).toEqual(found.list);
  });

  it('returns mine.list when mine is present', () => {
    const mineList: FoundSection[] = [
      { id: 's1', start: 0, kind: 'intro' },
      { id: 's2', start: 20, kind: 'chorus' },
    ];
    const found = makeFound({
      mine: { base: 'run-1', list: mineList, checked: false, changedAt: 500 },
    });
    expect(shownList(found)).toEqual(mineList);
  });
});

describe('sectionTitles', () => {
  it('names every SectionKind when each occurs once', () => {
    const kinds: SectionKind[] = [
      'intro',
      'verse',
      'prechorus',
      'chorus',
      'bridge',
      'solo',
      'inst',
      'break',
      'outro',
      'other',
    ];
    const list: FoundSection[] = kinds.map((kind, i) => ({
      id: `s${i + 1}`,
      start: i * 10,
      kind,
    }));
    expect(sectionTitles(list)).toEqual([
      'Intro',
      'Verse',
      'Pre-chorus',
      'Chorus',
      'Bridge',
      'Solo',
      'Instrumental',
      'Break',
      'Outro',
      'Other',
    ]);
  });

  it('numbers only unnamed parts of kinds that occur more than once', () => {
    const list: FoundSection[] = [
      { id: 's1', start: 0, kind: 'intro' },
      { id: 's2', start: 10, kind: 'verse' },
      { id: 's3', start: 30, kind: 'chorus' },
      { id: 's4', start: 50, kind: 'verse' },
      { id: 's5', start: 70, kind: 'chorus' },
      { id: 's6', start: 90, kind: 'bridge' },
      { id: 's7', start: 110, kind: 'chorus' },
    ];
    expect(sectionTitles(list)).toEqual([
      'Intro',
      'Verse 1',
      'Chorus 1',
      'Verse 2',
      'Chorus 2',
      'Bridge',
      'Chorus 3',
    ]);
  });

  it('uses own names without numbering and counts only unnamed parts per kind', () => {
    const list: FoundSection[] = [
      { id: 's1', start: 0, kind: 'verse' },
      { id: 's2', start: 20, kind: 'verse', name: '  Quiet verse  ' },
      { id: 's3', start: 40, kind: 'other' },
      { id: 's4', start: 60, kind: 'other', name: 'Drum break' },
      { id: 's5', start: 80, kind: 'other', name: '   ' },
    ];
    expect(sectionTitles(list)).toEqual([
      'Verse',
      'Quiet verse',
      'Other 1',
      'Drum break',
      'Other 2',
    ]);
  });

  it('returns an empty list for no sections', () => {
    expect(sectionTitles([])).toEqual([]);
  });
});

describe('sectionEnd', () => {
  const list: FoundSection[] = [
    { id: 's1', start: 0, kind: 'intro' },
    { id: 's2', start: 15, kind: 'verse' },
    { id: 's3', start: 45, kind: 'outro' },
  ];

  it('ends at the next section start for non-last parts and at duration for the last', () => {
    expect(sectionEnd(list, 0, 90)).toBe(15);
    expect(sectionEnd(list, 1, 90)).toBe(45);
    expect(sectionEnd(list, 2, 90)).toBe(90);
  });

  it('ends at duration when there is only one part', () => {
    expect(sectionEnd([list[0]], 0, 120)).toBe(120);
  });
});

describe('moveStart', () => {
  const list: FoundSection[] = [
    { id: 's1', start: 0, kind: 'intro' },
    { id: 's2', start: 20, kind: 'verse' },
    { id: 's3', start: 50, kind: 'outro' },
  ];

  it('moves a middle or last part and keeps the 1 s minimum on both sides', () => {
    expect(moveStart(list, 's2', 1, 80)).toEqual({
      op: 'move',
      before: [list[1]],
      after: [{ id: 's2', start: 1, kind: 'verse' }],
    });
    expect(moveStart(list, 's2', 49, 80)).toEqual({
      op: 'move',
      before: [list[1]],
      after: [{ id: 's2', start: 49, kind: 'verse' }],
    });
    expect(moveStart(list, 's3', 79, 80)).toEqual({
      op: 'move',
      before: [list[2]],
      after: [{ id: 's3', start: 79, kind: 'outro' }],
    });
  });

  it('rejects moving the first part, unchanged start, unknown id, or under 1 s', () => {
    expect(moveStart(list, 's1', 5, 80)).toBeNull();
    expect(moveStart([list[0]], 's1', 2, 80)).toBeNull();
    expect(moveStart(list, 's2', 20, 80)).toBeNull();
    expect(moveStart(list, 'missing', 25, 80)).toBeNull();
    expect(moveStart(list, 's2', 0.99, 80)).toBeNull();
    expect(moveStart(list, 's2', 49.01, 80)).toBeNull();
    expect(moveStart(list, 's3', 79.01, 80)).toBeNull();
    expect(moveStart(list, 's2', Number.NaN, 80)).toBeNull();
  });
});

describe('rename', () => {
  const list: FoundSection[] = [
    { id: 's1', start: 0, kind: 'intro' },
    { id: 's2', start: 20, kind: 'verse', name: 'Soft' },
  ];

  it('updates kind and optional own name, trimming whitespace', () => {
    expect(rename(list, 's1', 'verse')).toEqual({
      op: 'rename',
      before: [list[0]],
      after: [{ id: 's1', start: 0, kind: 'verse' }],
    });
    expect(rename(list, 's1', 'other', '  Count in  ')).toEqual({
      op: 'rename',
      before: [list[0]],
      after: [{ id: 's1', start: 0, kind: 'other', name: 'Count in' }],
    });
  });

  it('clears an own name when omitted or blank', () => {
    const step = rename(list, 's2', 'verse', '   ');
    expect(step).toEqual({
      op: 'rename',
      before: [list[1]],
      after: [{ id: 's2', start: 20, kind: 'verse' }],
    });
    expect('name' in (step?.after[0] ?? {})).toBe(false);
  });

  it('returns null when nothing changes or the id is unknown', () => {
    expect(rename(list, 's1', 'intro')).toBeNull();
    expect(rename(list, 's1', 'intro', '')).toBeNull();
    expect(rename(list, 's2', 'verse', 'Soft')).toBeNull();
    expect(rename(list, 'missing', 'chorus')).toBeNull();
  });

  it('enforces limits of 40 characters and 80 UTF-8 bytes', () => {
    const ascii40 = 'a'.repeat(40);
    const ascii41 = 'a'.repeat(41);
    expect(rename(list, 's1', 'other', ascii40)).not.toBeNull();
    expect(rename(list, 's1', 'other', ascii41)).toBeNull();

    // 40 2-byte characters = 40 chars, 80 bytes.
    const twoByte40 = 'é'.repeat(40);
    const twoByte41 = 'é'.repeat(41);
    expect(rename(list, 's1', 'other', twoByte40)).not.toBeNull();
    expect(rename(list, 's1', 'other', twoByte41)).toBeNull();

    // 26 3-byte characters = 26 chars, 78 bytes; 27 = 81 bytes.
    const threeByte26 = 'あ'.repeat(26);
    const threeByte27 = 'あ'.repeat(27);
    expect(rename(list, 's1', 'other', threeByte26)).not.toBeNull();
    expect(rename(list, 's1', 'other', threeByte27)).toBeNull();

    // 20 4-byte emoji = 20 chars, 80 bytes; 21 = 84 bytes.
    const emoji20 = '🥁'.repeat(20);
    const emoji21 = '🥁'.repeat(21);
    expect(rename(list, 's1', 'other', emoji20)).not.toBeNull();
    expect(rename(list, 's1', 'other', emoji21)).toBeNull();

    // 38 ASCII + 2 emoji = 40 code points, 46 bytes (42 UTF-16 units).
    expect(rename(list, 's1', 'other', `${'a'.repeat(38)}🥁🥁`)).not.toBeNull();
    expect(rename(list, 's1', 'other', `${'a'.repeat(39)}🥁🥁`)).toBeNull();
  });
});

describe('splitAt', () => {
  const list: FoundSection[] = [
    { id: 's1', start: 0, kind: 'intro', name: 'Soft start' },
    { id: 's2', start: 20, kind: 'verse' },
    { id: 's3', start: 50, kind: 'outro' },
  ];

  it('splits a part keeping the same kind and own name on the new second part', () => {
    expect(splitAt(list, 10, 80, 's4')).toEqual({
      op: 'split',
      before: [list[0]],
      after: [list[0], { id: 's4', start: 10, kind: 'intro', name: 'Soft start' }],
    });
    expect(splitAt(list, 60, 80, 's5')).toEqual({
      op: 'split',
      before: [list[2]],
      after: [list[2], { id: 's5', start: 60, kind: 'outro' }],
    });
  });

  it('splits a single-part song and enforces the 1 s minimum on both halves', () => {
    const single: FoundSection[] = [{ id: 's1', start: 0, kind: 'verse' }];
    expect(splitAt(single, 1, 2, 's2')).toEqual({
      op: 'split',
      before: [single[0]],
      after: [single[0], { id: 's2', start: 1, kind: 'verse' }],
    });
    expect(splitAt(single, 0.99, 10, 's2')).toBeNull();
    expect(splitAt(single, 9.01, 10, 's2')).toBeNull();
    expect(splitAt(list, 20.99, 80, 's4')).toBeNull();
    expect(splitAt(list, 49.01, 80, 's4')).toBeNull();
    expect(splitAt(list, 0, 80, 's4')).toBeNull();
    expect(splitAt(list, 80, 80, 's4')).toBeNull();
  });

  it('allows up to 60 parts and refuses a 61st', () => {
    const fiftyNine: FoundSection[] = Array.from({ length: 59 }, (_, i) => ({
      id: `s${i + 1}`,
      start: i * 4,
      kind: 'verse',
    }));
    const step = requireStep(splitAt(fiftyNine, 2, 300, 's60'));
    const sixty = applyChange(fiftyNine, makeChange(step));
    expect(sixty).toHaveLength(60);
    expect(splitAt(sixty, 6, 300, 's61')).toBeNull();
  });

  it('returns null for empty list or duplicate newId', () => {
    expect(splitAt([], 5, 60, 's1')).toBeNull();
    expect(splitAt(list, 30, 80, 's2')).toBeNull();
  });
});

describe('mergeNext', () => {
  const list: FoundSection[] = [
    { id: 's1', start: 0, kind: 'intro', name: 'Lead in' },
    { id: 's2', start: 20, kind: 'verse' },
    { id: 's3', start: 50, kind: 'outro' },
  ];

  it('merges a part with the next one and keeps its own kind and name', () => {
    expect(mergeNext(list, 's1')).toEqual({
      op: 'merge',
      before: [list[0], list[1]],
      after: [list[0]],
    });
    expect(mergeNext(list, 's2')).toEqual({
      op: 'merge',
      before: [list[1], list[2]],
      after: [list[1]],
    });
  });

  it('returns null for the last part, a single part, or an unknown id', () => {
    expect(mergeNext(list, 's3')).toBeNull();
    expect(mergeNext([list[0]], 's1')).toBeNull();
    expect(mergeNext(list, 'missing')).toBeNull();
  });
});

describe('remove', () => {
  const list: FoundSection[] = [
    { id: 's1', start: 0, kind: 'intro' },
    { id: 's2', start: 20, kind: 'verse', name: 'Main' },
    { id: 's3', start: 50, kind: 'outro' },
  ];

  it('removes a non-first part with only that part in before and empty after', () => {
    expect(remove(list, 's2')).toEqual({
      op: 'delete',
      before: [list[1]],
      after: [],
    });
    expect(remove(list, 's3')).toEqual({
      op: 'delete',
      before: [list[2]],
      after: [],
    });
  });

  it('removes the first part and moves the second part to start at 0', () => {
    expect(remove(list, 's1')).toEqual({
      op: 'delete',
      before: [list[0], list[1]],
      after: [{ id: 's2', start: 0, kind: 'verse', name: 'Main' }],
    });
  });

  it('returns null for a single part or an unknown id', () => {
    expect(remove([list[0]], 's1')).toBeNull();
    expect(remove(list, 'missing')).toBeNull();
  });
});

describe('applyChange and invert', () => {
  const list: FoundSection[] = [
    { id: 's1', start: 0, kind: 'intro' },
    { id: 's2', start: 20, kind: 'verse' },
    { id: 's3', start: 50, kind: 'chorus' },
  ];

  it('applies every edit kind and inverts back to the exact original list', () => {
    const steps = [
      requireStep(moveStart(list, 's2', 24, 90)),
      requireStep(rename(list, 's2', 'bridge', 'Middle')),
      requireStep(splitAt(list, 35, 90, 's4')),
      requireStep(mergeNext(list, 's1')),
      requireStep(remove(list, 's1')),
      requireStep(remove(list, 's2')),
      requireStep(remove(list, 's3')),
    ];

    for (const step of steps) {
      const change = makeChange(step, 'c1', 1000, 'run-1');
      const next = applyChange(list, change);
      expect(next).not.toEqual(list);

      const undo = invert(change, { id: 'u1', at: 2000 });
      expect(undo).toEqual({
        id: 'u1',
        at: 2000,
        base: 'run-1',
        op: 'undo',
        before: change.after,
        after: change.before,
      });

      const restored = applyChange(next, undo);
      expect(restored).toEqual(list);
    }
  });

  it('does nothing for a right change', () => {
    const right = makeChange({ op: 'right', before: [], after: [] });
    expect(applyChange(list, right)).toEqual(list);
  });

  it('changes nothing when before is no longer in the list', () => {
    const moveGone = makeChange({
      op: 'move',
      before: [{ id: 's9', start: 30, kind: 'verse' }],
      after: [{ id: 's9', start: 34, kind: 'verse' }],
    });
    expect(applyChange(list, moveGone)).toEqual(list);

    const mergeHalfGone = makeChange({
      op: 'merge',
      before: [list[1], { id: 's9', start: 40, kind: 'verse' }],
      after: [list[1]],
    });
    expect(applyChange(list, mergeHalfGone)).toEqual(list);
  });

  it('does not duplicate a section if undo of delete is applied when it is already present', () => {
    const del = makeChange(requireStep(remove(list, 's2')));
    const undo = invert(del, { id: 'u1', at: 2000 });
    expect(applyChange(list, undo)).toEqual(list);
  });
});

describe('stepStart', () => {
  const beats = regularBeats(4, 2); // beats every 0.5 s from 0 to 7.5; bars at 0, 2, 4, 6

  it('steps by one beat or one bar when beats are present', () => {
    expect(stepStart(2, beats, 'beat', 1)).toBe(2.5);
    expect(stepStart(2, beats, 'beat', -1)).toBe(1.5);
    expect(stepStart(2, beats, 'bar', 1)).toBe(4);
    expect(stepStart(2, beats, 'bar', -1)).toBe(0);
  });

  it('steps from between beats or bars to the next or previous one', () => {
    expect(stepStart(2.2, beats, 'beat', 1)).toBe(2.5);
    expect(stepStart(2.2, beats, 'beat', -1)).toBe(2);
    expect(stepStart(2.8, beats, 'bar', 1)).toBe(4);
    expect(stepStart(2.8, beats, 'bar', -1)).toBe(2);
  });

  it('stays at start when already at or beyond the first or last beat or bar', () => {
    expect(stepStart(0, beats, 'beat', -1)).toBe(0);
    expect(stepStart(7.5, beats, 'beat', 1)).toBe(7.5);
    expect(stepStart(0, beats, 'bar', -1)).toBe(0);
    expect(stepStart(6, beats, 'bar', 1)).toBe(6);
  });

  it('steps by 0.1 s or 1 s without beats and clamps at 0', () => {
    expect(stepStart(10.1, [], 'beat', 1)).toBe(10.2);
    expect(stepStart(10.1, [], 'beat', -1)).toBe(10);
    expect(stepStart(10.1, [], 'bar', 1)).toBe(11.1);
    expect(stepStart(10.1, [], 'bar', -1)).toBe(9.1);
    expect(stepStart(0.05, [], 'beat', -1)).toBe(0);
    expect(stepStart(0.5, [], 'bar', -1)).toBe(0);
  });

  it('falls back to 1 s for bars when beats have no downbeats', () => {
    const noDown: [number, 0 | 1][] = [
      [1, 0],
      [1.5, 0],
      [2, 0],
    ];
    expect(stepStart(1.5, noDown, 'beat', 1)).toBe(2);
    expect(stepStart(1.5, noDown, 'bar', 1)).toBe(2.5);
  });
});

describe('nearestBar', () => {
  const beats = regularBeats(4, 2); // bars at 0, 2, 4, 6

  it('snaps to the nearest downbeat and breaks ties downward', () => {
    expect(nearestBar(2.4, beats)).toBe(2);
    expect(nearestBar(3.1, beats)).toBe(4);
    expect(nearestBar(3, beats)).toBe(2);
    expect(nearestBar(10, beats)).toBe(6);
  });

  it('returns t unchanged when there are no beats or no downbeats', () => {
    expect(nearestBar(12.34, [])).toBe(12.34);
    expect(nearestBar(12.34, [[1, 0], [2, 0]])).toBe(12.34);
  });
});

describe('fillsBefore', () => {
  const beats = regularBeats(20, 2); // bars 0..19 at 0, 2, 4, ..., 38

  it('keeps fills beginning one or two bars before a section start and tags that section id', () => {
    const found = makeFound({
      beats,
      duration: 40,
      list: [
        { id: 's1', start: 0, kind: 'intro' },
        { id: 's2', start: 16, kind: 'verse' }, // bar 8
        { id: 's3', start: 32, kind: 'chorus' }, // bar 16
      ],
      drums: {
        changes: [16],
        fills: [
          [0, 2], // bar 0 (too far from bar 8)
          [10, 12], // bar 5 (3 bars before s2 -> excluded)
          [12, 14], // bar 6 (2 bars before s2 -> included)
          [14, 16], // bar 7 (1 bar before s2 -> included)
          [16, 18], // bar 8 (on s2 -> excluded)
          [30, 32], // bar 15 (1 bar before s3 -> included)
          [36, 38], // bar 18 (after last start -> excluded)
        ],
      },
    });

    expect(fillsBefore(found)).toEqual([
      { from: 12, to: 14, section: 's2' },
      { from: 14, to: 16, section: 's2' },
      { from: 30, to: 32, section: 's3' },
    ]);
  });

  it('follows mine.list when a user moved a section start', () => {
    const found = makeFound({
      beats,
      duration: 40,
      list: [
        { id: 's1', start: 0, kind: 'intro' },
        { id: 's2', start: 16, kind: 'verse' },
      ],
      mine: {
        base: 'run-1',
        list: [
          { id: 's1', start: 0, kind: 'intro' },
          { id: 's2', start: 24, kind: 'verse' }, // moved to bar 12
        ],
        checked: false,
        changedAt: 100,
      },
      drums: {
        changes: [],
        fills: [
          [14, 16], // was 1 bar before old s2, now 5 bars before
          [22, 24], // 1 bar before moved s2
        ],
      },
    });

    expect(fillsBefore(found)).toEqual([{ from: 22, to: 24, section: 's2' }]);
  });

  it('assigns a fill once to the nearest following part when parts are 1 bar apart', () => {
    const found = makeFound({
      beats,
      duration: 40,
      list: [
        { id: 's1', start: 0, kind: 'intro' },
        { id: 's2', start: 10, kind: 'break' }, // bar 5
        { id: 's3', start: 12, kind: 'chorus' }, // bar 6
      ],
      drums: { changes: [], fills: [[8, 10]] }, // bar 4
    });

    expect(fillsBefore(found)).toEqual([{ from: 8, to: 10, section: 's2' }]);
  });

  it('returns empty when there are no beats or only one part', () => {
    const noBeats = makeFound({
      beats: [],
      drums: { changes: [], fills: [[14, 16]] },
    });
    expect(fillsBefore(noBeats)).toEqual([]);

    const onePart = makeFound({
      beats,
      list: [{ id: 's1', start: 0, kind: 'verse' }],
      drums: { changes: [], fills: [[2, 4]] },
    });
    expect(fillsBefore(onePart)).toEqual([]);
  });
});
