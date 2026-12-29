import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fireEvent, render, screen } from '@testing-library/react';
import type { FoundSection, FoundSections, Section } from '@tempodojo/core-songlab';
import { SectionStrip } from './SectionStrip';

const css = readFileSync(resolve(import.meta.dirname, 'section-strip.css'), 'utf8');

function makeBeats(count: number, barEvery = 4, stepSec = 1): [number, 0 | 1][] {
  return Array.from({ length: count }, (_, i) => [i * stepSec, (i % barEvery === 0 ? 1 : 0) as 0 | 1]);
}

function makeFound(patch: Partial<FoundSections> = {}): FoundSections {
  const list: FoundSection[] = patch.list ?? [
    { id: 's1', start: 0, kind: 'intro' },
    { id: 's2', start: 20, kind: 'verse' },
    { id: 's3', start: 40, kind: 'prechorus' },
    { id: 's4', start: 60, kind: 'chorus' },
    { id: 's5', start: 80, kind: 'bridge' },
    { id: 's6', start: 100, kind: 'outro' },
  ];
  return {
    state: 'ready',
    run: 'run-1',
    list,
    drums: {
      changes: [24, 64],
      fills: [
        [16, 19.5], // 1 bar before s2 (20s) -> shown
        [30, 32], // far from any section start -> hidden
        [52, 55.5], // 2 bars before s4 (60s) -> shown
      ],
    },
    mine: null,
    shift: 0,
    duration: 120,
    beats: makeBeats(121, 4, 1),
    unsent: [],
    undo: [],
    ...patch,
  };
}

const ownSection: Section = {
  id: 'own-1',
  name: 'My hard part',
  range: { kind: 'time', startSec: 50, endSec: 70 },
  bestCleanPercent: 75,
  exerciseId: null,
  fromFile: false,
};

describe('SectionStrip', () => {
  it('renders letters, drum changes, fills before parts, and own sections below children while keeping children accessible', () => {
    const { container } = render(
      <SectionStrip found={makeFound()} own={[ownSection]} time={65} duration={120}>
        <div role="slider" aria-label="Loop start A" />
      </SectionStrip>,
    );

    // LoopTrack child stays accessible (not inside aria-hidden).
    expect(screen.getByRole('slider', { name: 'Loop start A' })).toBeTruthy();

    const topStrip = container.querySelector('.section-strip');
    const ownStrip = container.querySelector('.section-strip-own');
    expect(screen.getByRole('group', { name: 'Sections of the song' })).toBe(topStrip);
    expect(screen.getByRole('group', { name: 'My sections' })).toBe(ownStrip);

    // Order: top strip -> child -> own strip below.
    const child = screen.getByRole('slider', { name: 'Loop start A' });
    expect(topStrip!.compareDocumentPosition(child) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(child.compareDocumentPosition(ownStrip!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // Letters for intro, verse, prechorus, chorus, bridge, outro.
    const parts = [...container.querySelectorAll('.section-strip-part')];
    expect(parts.map((el) => el.textContent)).toEqual(['I', 'V', 'P', 'C', 'B', 'O']);

    // Playing now at 65s is chorus (60..80).
    expect(parts.map((el) => el.getAttribute('data-playing'))).toEqual([null, null, null, 'true', null, null]);
    expect(parts.every((el) => el.getAttribute('data-changed') === null)).toBe(true);

    // Drum changes (2) and fillsBefore (2 of 3 raw fills).
    const changes = container.querySelectorAll('.section-strip-change');
    const fills = container.querySelectorAll('.section-strip-fill');
    expect(changes).toHaveLength(2);
    expect(fills).toHaveLength(2);

    // Own section below timeline.
    const ownItem = container.querySelector('.section-strip-own-item') as HTMLElement;
    expect(ownItem.textContent).toBe('My hard part');
    expect(ownItem.style.left).toBe(`${(50 / 120) * 100}%`);
    expect(ownItem.style.width).toBe(`${(20 / 120) * 100}%`);
  });

  it('marks changed parts with data-changed and uses custom name first letter', () => {
    const base = makeFound();
    const modified: FoundSection[] = base.list.map((p) =>
      p.id === 's3' ? { ...p, start: 44, name: 'Quiet drop' } : p,
    );
    const found = makeFound({
      mine: { base: 'run-1', list: modified, checked: false, changedAt: 10 },
    });

    const { container } = render(<SectionStrip found={found} own={[]} time={10} duration={120} />);
    const parts = [...container.querySelectorAll('.section-strip-part')];
    expect(parts.map((el) => el.textContent)).toEqual(['I', 'V', 'Q', 'C', 'B', 'O']);
    expect(parts.map((el) => el.getAttribute('data-changed'))).toEqual([null, null, 'true', null, null, null]);
    expect(parts[0].getAttribute('data-playing')).toBe('true');
  });

  it('omits letters on parts narrower than 12 px', () => {
    const rectSpy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(0, 0, 200, 20));

    const list: FoundSection[] = [
      { id: 's1', start: 0, kind: 'intro' }, // 10s / 200s * 200px = 10px (< 12px) -> no letter
      { id: 's2', start: 10, kind: 'verse' }, // 30s / 200s * 200px = 30px (>= 12px) -> V
      { id: 's3', start: 40, kind: 'chorus' }, // 160s -> C
    ];
    const found = makeFound({ list, duration: 200, drums: { changes: [], fills: [] } });

    try {
      const { container } = render(<SectionStrip found={found} own={[]} time={0} duration={200} />);
      const parts = [...container.querySelectorAll('.section-strip-part')];
      expect(parts.map((el) => el.textContent)).toEqual(['', 'V', 'C']);
    } finally {
      rectSpy.mockRestore();
    }
  });

  it('applies shift to found parts and drum marks, clamps to 0..duration, and does not shift own sections', () => {
    const list: FoundSection[] = [
      { id: 's1', start: 0, kind: 'intro' },
      { id: 's2', start: 20, kind: 'verse' },
    ];
    const found = makeFound({
      list,
      shift: 10,
      duration: 90,
      drums: { changes: [20], fills: [[12, 16]] },
    });

    const { container } = render(<SectionStrip found={found} own={[ownSection]} time={35} duration={100} />);
    const parts = [...container.querySelectorAll('.section-strip-part')] as HTMLElement[];
    // s1: 0+10..20+10 = 10..30%
    expect(parts[0].style.left).toBe('10%');
    expect(parts[0].style.width).toBe('20%');
    expect(parts[0].getAttribute('data-playing')).toBeNull();
    // s2: 20+10..90+10 = 30..100%, time=35 is playing
    expect(parts[1].style.left).toBe('30%');
    expect(parts[1].style.width).toBe('70%');
    expect(parts[1].getAttribute('data-playing')).toBe('true');

    const change = container.querySelector('.section-strip-change') as HTMLElement;
    expect(change.style.left).toBe('30%');

    // Own section stays at video time 50..70 (not shifted by +10).
    const ownItem = container.querySelector('.section-strip-own-item') as HTMLElement;
    expect(ownItem.style.left).toBe('50%');
    expect(ownItem.style.width).toBe('20%');
  });

  it('puts neighbouring own sections on separate lines when their names would touch', () => {
    const rectSpy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(0, 0, 200, 20));
    const at = (id: string, startSec: number, endSec: number): Section => ({
      ...ownSection,
      id,
      range: { kind: 'time', startSec, endSec },
    });
    const lanes = (own: Section[]) => {
      const { container, unmount } = render(<SectionStrip found={null} own={own} time={0} duration={200} />);
      const count = container.querySelectorAll('.section-strip-own-lane').length;
      unmount();
      return count;
    };

    try {
      // "My hard part" is 84 px wide, its bar 10 px.
      expect(lanes([at('a', 50, 60), at('b', 60, 70)])).toBe(2);
      expect(lanes([at('a', 50, 60), at('b', 150, 160)])).toBe(1);
    } finally {
      rectSpy.mockRestore();
    }
  });

  it('renders nothing extra when found is absent or not ready and there are no own sections', () => {
    const { container, rerender } = render(<SectionStrip found={null} own={[]} time={0} duration={120} />);
    expect(container.querySelector('.section-strip')).toBeNull();
    expect(container.querySelector('.section-strip-own')).toBeNull();

    rerender(
      <SectionStrip
        found={makeFound({ state: 'waiting', run: null, list: [] })}
        own={[]}
        time={0}
        duration={120}
      />,
    );
    expect(container.querySelector('.section-strip')).toBeNull();
  });

  it('hands over the pressed part in video seconds, and says when it loops already', () => {
    const onLoop = vi.fn();
    const strip = (loop: { start: number; end: number } | null) => (
      <SectionStrip found={makeFound({ shift: 2 })} own={[ownSection]} time={0} duration={122} loop={loop} onLoop={onLoop} />
    );
    const { rerender } = render(strip(null));
    const verse = screen.getByRole('button', { name: 'Loop Verse' });
    expect(verse.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(verse);
    expect(onLoop).toHaveBeenLastCalledWith(22, 42, false);
    fireEvent.click(screen.getByRole('button', { name: 'Loop My hard part' }));
    expect(onLoop).toHaveBeenLastCalledWith(50, 70, false);

    rerender(strip({ start: 22, end: 42 }));
    expect(verse.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(verse);
    expect(onLoop).toHaveBeenLastCalledWith(22, 42, true);
  });

  it('lines up with LoopTrack via --loop-side, takes no touch, and uses dashed/solid outlines', () => {
    expect(css).toMatch(/\.section-strip\b[^}]*padding:\s*0\s+var\(--loop-side,\s*38px\)/s);
    expect(css).toMatch(/\.section-strip\b[^}]*pointer-events:\s*none/s);
    expect(css).toMatch(/\.section-strip-own\b[^}]*padding:\s*0\s+var\(--loop-side,\s*38px\)/s);
    expect(css).toMatch(/\.section-strip-own\b[^}]*pointer-events:\s*none/s);
    expect(css).toMatch(/\.section-strip-part\b[^}]*border:[^;]*dashed/s);
    expect(css).toMatch(/\.section-strip-part\[data-changed='true'\][^}]*border-style:\s*solid/s);
  });
});
