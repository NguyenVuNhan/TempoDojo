import type { FoundSection, FoundSections } from '@tempodojo/core-songlab';
import {
  chapterNotchTimes,
  foundDescription,
  hitZones,
  ownDescription,
  ownHitIndex,
  placeBubble,
  visibleFoundParts,
  zoneIndexAt,
} from './section-marks';

function makeFound(patch: Partial<FoundSections> = {}): FoundSections {
  const list: FoundSection[] = patch.list ?? [
    { id: 's1', start: 0, kind: 'intro' },
    { id: 's2', start: 20, kind: 'verse' },
    { id: 's3', start: 45, kind: 'chorus' },
  ];
  return {
    state: 'ready',
    run: 'run-1',
    list,
    drums: { changes: [], fills: [] },
    mine: null,
    shift: 0,
    duration: 100,
    beats: [],
    unsent: [],
    undo: [],
    ...patch,
  };
}

describe('hitZones', () => {
  it('gives 15 equal marks equal zones adding up to width with no gaps or overlap', () => {
    const width = 300;
    const parts = Array.from({ length: 15 }, (_, i) => ({ start: i * 20, end: (i + 1) * 20 }));
    const zones = hitZones(parts, width);

    expect(zones).toHaveLength(15);
    expect(zones[0].from).toBe(0);
    expect(zones[14].to).toBe(width);
    for (let i = 0; i < 15; i += 1) {
      expect(zones[i].from).toBeCloseTo(i * 20, 5);
      expect(zones[i].to).toBeCloseTo((i + 1) * 20, 5);
      if (i > 0) expect(zones[i].from).toBe(zones[i - 1].to);
    }
    const total = zones.reduce((acc, z) => acc + (z.to - z.from), 0);
    expect(total).toBeCloseTo(width, 6);
  });

  it('expands a 6 px mark between two 60 px marks symmetrically to 40 px', () => {
    const parts = [
      { start: 0, end: 60 },
      { start: 60, end: 66 },
      { start: 66, end: 126 },
    ];
    const zones = hitZones(parts, 126);

    expect(zones[0].from).toBe(0);
    expect(zones[0].to).toBeCloseTo(43, 4);
    expect(zones[1].from).toBeCloseTo(43, 4);
    expect(zones[1].to).toBeCloseTo(83, 4);
    expect(zones[2].from).toBeCloseTo(83, 4);
    expect(zones[2].to).toBe(126);
    expect(zones[1].to - zones[1].from).toBeCloseTo(40, 4);
    expect(zones.reduce((s, z) => s + (z.to - z.from), 0)).toBeCloseTo(126, 6);
  });

  it('never moves a boundary further than 40 % into a neighbour drawn width', () => {
    // Middle 4 px mark flanked by two 20 px marks, with a wide mark at the end so target = 40.
    const parts = [
      { start: 0, end: 20 },
      { start: 20, end: 24 },
      { start: 24, end: 44 },
      { start: 44, end: 244 },
    ];
    const zones = hitZones(parts, 244);

    // Boundary 1 (originally 20) may move left by at most 0.4 * 20 = 8 -> >= 12.
    expect(zones[1].from).toBeGreaterThanOrEqual(12 - 1e-6);
    expect(zones[1].from).toBeLessThanOrEqual(20 + 0.4 * 4 + 1e-6);
    // Boundary 2 (originally 24) may move right by at most 0.4 * 20 = 8 -> <= 32.
    expect(zones[1].to).toBeLessThanOrEqual(32 + 1e-6);
    expect(zones[1].to).toBeGreaterThanOrEqual(24 - 0.4 * 4 - 1e-6);
    // Mark 2 borrows from mark 3 to reach 40 px.
    expect(zones[2].to - zones[2].from).toBeCloseTo(40, 4);
    // Contiguous and sums to width.
    expect(zones[0].from).toBe(0);
    expect(zones[3].to).toBe(244);
    for (let i = 1; i < zones.length; i += 1) {
      expect(zones[i].from).toBe(zones[i - 1].to);
      expect(zones[i].to).toBeGreaterThanOrEqual(zones[i].from);
    }
  });

  it('expands narrow first and last marks from their single neighbour within the 40 % limit', () => {
    const firstNarrow = hitZones(
      [
        { start: 0, end: 6 },
        { start: 6, end: 120 },
      ],
      120,
    );
    expect(firstNarrow[0].from).toBe(0);
    expect(firstNarrow[0].to).toBeCloseTo(40, 4);
    expect(firstNarrow[1].from).toBeCloseTo(40, 4);
    expect(firstNarrow[1].to).toBe(120);

    const lastNarrow = hitZones(
      [
        { start: 0, end: 114 },
        { start: 114, end: 120 },
      ],
      120,
    );
    expect(lastNarrow[0].from).toBe(0);
    expect(lastNarrow[0].to).toBeCloseTo(80, 4);
    expect(lastNarrow[1].from).toBeCloseTo(80, 4);
    expect(lastNarrow[1].to).toBe(120);

    // When neighbour is too narrow for full 40 px, 40 % limit holds.
    const cappedFirst = hitZones(
      [
        { start: 0, end: 4 },
        { start: 4, end: 44 },
        { start: 44, end: 244 },
      ],
      244,
    );
    // At most 4 + 0.4 * 40 = 20.
    expect(cappedFirst[0].to).toBeCloseTo(20, 4);
  });

  it('keeps widths adding up across unequal 13-section layout with a 4 px mark', () => {
    const widths = [18, 22, 4, 26, 12, 34, 16, 28, 10, 24, 30, 14, 22];
    let pos = 0;
    const parts = widths.map((w) => {
      const p = { start: pos, end: pos + w };
      pos += w;
      return p;
    });
    const zones = hitZones(parts, pos);

    expect(zones).toHaveLength(13);
    expect(zones[0].from).toBe(0);
    expect(zones[12].to).toBe(pos);
    let sum = 0;
    for (let i = 0; i < zones.length; i += 1) {
      expect(zones[i].to).toBeGreaterThan(zones[i].from);
      if (i > 0) expect(zones[i].from).toBe(zones[i - 1].to);
      sum += zones[i].to - zones[i].from;
    }
    expect(sum).toBeCloseTo(pos, 6);
    // The 4 px mark (index 2) gained room from its 22 px and 26 px neighbours.
    expect(zones[2].to - zones[2].from).toBeGreaterThan(18);
    expect(zoneIndexAt(zones, (zones[2].from + zones[2].to) / 2)).toBe(2);
  });
});

describe('ownHitIndex', () => {
  it('hits up to 44 px around item centre and lets nearest centre win', () => {
    const items = [
      { start: 50, end: 56 }, // centre 53, hit 31..75
      { start: 80, end: 90 }, // centre 85, hit 63..107
    ];
    expect(ownHitIndex(items, 30)).toBe(-1);
    expect(ownHitIndex(items, 31)).toBe(0);
    expect(ownHitIndex(items, 68)).toBe(0); // dist 15 vs 17
    expect(ownHitIndex(items, 70)).toBe(1); // dist 17 vs 15
    expect(ownHitIndex(items, 108)).toBe(-1);
  });
});

describe('description lines and notches', () => {
  it('builds found section description with bars, fill before it, drum changes, and corrected flag', () => {
    const beats: [number, 0 | 1][] = Array.from({ length: 100 }, (_, i) => [i, (i % 4 === 0 ? 1 : 0) as 0 | 1]);
    const list: FoundSection[] = [
      { id: 's1', start: 0, kind: 'intro' },
      { id: 's2', start: 20, kind: 'verse' },
      { id: 's3', start: 44, kind: 'chorus' },
    ];
    const modified = list.map((p) => (p.id === 's3' ? { ...p, start: 46 } : p));
    const found = makeFound({
      list,
      beats,
      shift: 2,
      drums: { changes: [50], fills: [[40, 44]] },
      mine: { base: 'run-1', list: modified, checked: false, changedAt: 1 },
    });

    const parts = visibleFoundParts(found, 102);
    expect(chapterNotchTimes(found, 102)).toEqual([22, 48]);

    // Intro: no bars? No, beats at 0,4,8,12,16 -> 5 bars, no fill/change/corrected.
    const introDesc = foundDescription(parts[0], found, 102);
    expect(introDesc).toEqual({
      times: '0:02 \u2013 0:22',
      lengthLine: '20 s \u00b7 5 bars',
      details: [],
    });

    // Chorus (s3): split 46..100 -> video 48..102 (54 s), bar starts at 48,52..96 = 13 bars;
    // fill at 40..44 (bar 10, target s3 nearest bar is 48 = bar 12 -> gap 2 -> Fill before it);
    // drum change at split 50 -> video 52 -> 0:52; corrected by you.
    const chorusDesc = foundDescription(parts[2], found, 102);
    expect(chorusDesc).toEqual({
      times: '0:48 \u2013 1:42',
      lengthLine: '54 s \u00b7 13 bars',
      details: ['Fill before it', 'Drums change at 0:52', 'Corrected by you'],
    });
  });

  it('omits bars when there are no bar starts in the section', () => {
    const found = makeFound({ beats: [] });
    const parts = visibleFoundParts(found, 100);
    const desc = foundDescription(parts[1], found, 100);
    expect(desc.lengthLine).toBe('25 s');
    expect(desc.details).toEqual([]);
  });

  it('builds own section description with Best clean only when present', () => {
    expect(ownDescription({ bestCleanPercent: 85 }, 82, 105)).toEqual({
      times: '1:22 \u2013 1:45',
      details: ['Best clean 85 %'],
    });
    expect(ownDescription({ bestCleanPercent: null }, 82, 105)).toEqual({
      times: '1:22 \u2013 1:45',
      details: [],
    });
  });

  it('pushes bubble inside screen gutter while keeping pointer over mark', () => {
    // 320 px screen, gutter 18, rail starts at 62, bubble 280 px wide, anchor at 2 px.
    const nearLeft = placeBubble(2, 280, 62, 320, 18);
    expect(nearLeft.left).toBe(-44); // 62 - 44 = 18
    expect(nearLeft.arrowLeft).toBe(46); // 18 + 46 = 64 = 62 + 2

    const nearRight = placeBubble(194, 280, 62, 320, 18);
    expect(nearRight.left).toBe(-40); // 62 - 40 + 280 = 302 = 320 - 18
    expect(nearRight.arrowLeft).toBe(234); // 22 + 234 = 256 = 62 + 194
  });
});
