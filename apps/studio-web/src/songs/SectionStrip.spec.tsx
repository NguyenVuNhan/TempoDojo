import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { FoundSection, FoundSections, Section } from '@tempodojo/core-songlab';
import { HOLD_MS, TAP_TOAST_MS } from './section-marks';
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
    const verse = screen.getByRole('button', { name: 'Loop Verse, 0:22 to 0:42' });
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

  it('lines up with LoopTrack via --loop-side, takes no touch, and gives a corrected mark the brighter outline', () => {
    expect(css).toMatch(/\.section-strip\b[^}]*padding:\s*0\s+var\(--loop-side,\s*38px\)/s);
    expect(css).toMatch(/\.section-strip\b[^}]*pointer-events:\s*none/s);
    expect(css).toMatch(/\.section-strip-own\b[^}]*padding:\s*0\s+var\(--loop-side,\s*38px\)/s);
    expect(css).toMatch(/\.section-strip-own\b[^}]*pointer-events:\s*none/s);
    expect(css).toMatch(/\.section-strip-part \.section-strip-part-box\s*\{[^}]*border: 1px solid var\(--lime-dark\)/s);
    expect(css).toMatch(/\[data-changed='true'\] \.section-strip-part-box\s*\{[^}]*border-color: var\(--lime-edge\)/s);
  });

  describe('touch, popover, hover, and keyboard', () => {
    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    function mockRail(container: HTMLElement, width = 240, left = 44) {
      const row = container.querySelector('.section-strip-letters') as HTMLElement;
      vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(new DOMRect(left, 200, width, 28));
      return row;
    }

    it('taps to loop and shows the title tooltip for 1.2 s', () => {
      vi.useFakeTimers();
      const onLoop = vi.fn();
      const { container } = render(
        <SectionStrip found={makeFound()} own={[]} time={0} duration={120} onLoop={onLoop} />,
      );
      const row = mockRail(container, 240, 44);

      // Verse is 20..40 of 120 -> 40..80 px on 240 px rail; tap at x = 44 + 60 = 104.
      fireEvent.pointerDown(row, { pointerId: 1, pointerType: 'touch', clientX: 104, clientY: 214 });
      fireEvent.pointerUp(row, { pointerId: 1, pointerType: 'touch', clientX: 104, clientY: 214 });
      // Browsers may focus the tapped button after pointerup; tap toast stays title-only and still clears.
      const verseBtn = container.querySelectorAll('.section-strip-part')[1] as HTMLButtonElement;
      act(() => {
        verseBtn.focus();
      });

      expect(onLoop).toHaveBeenCalledWith(20, 40, false);
      const tip = screen.getByRole('tooltip');
      expect(tip.textContent).toBe('Verse');

      act(() => vi.advanceTimersByTime(TAP_TOAST_MS));
      expect(screen.queryByRole('tooltip')).toBeNull();
    });

    it('hits a narrow mark when tapped inside its expanded zone beside it', () => {
      const onLoop = vi.fn();
      const list: FoundSection[] = [
        { id: 's1', start: 0, kind: 'intro' }, // 0..60 px
        { id: 's2', start: 60, kind: 'break' }, // 60..66 px (6 px wide)
        { id: 's3', start: 66, kind: 'chorus' }, // 66..126 px
      ];
      const { container } = render(
        <SectionStrip
          found={makeFound({ list, duration: 126, drums: { changes: [], fills: [] } })}
          own={[]}
          time={0}
          duration={126}
          onLoop={onLoop}
        />,
      );
      const row = mockRail(container, 126, 44);

      // Break's drawn mark is 60..66 px, but its expanded hit zone is 43..83 px.
      // Tapping at 50 px (10 px left of the drawn mark, inside Intro's visual area) hits Break.
      fireEvent.pointerDown(row, { pointerId: 1, pointerType: 'touch', clientX: 44 + 50, clientY: 214 });
      fireEvent.pointerUp(row, { pointerId: 1, pointerType: 'touch', clientX: 44 + 50, clientY: 214 });

      expect(onLoop).toHaveBeenCalledWith(60, 66, false);
      expect(screen.getByRole('tooltip').textContent).toBe('Break');
    });

    it('opens popover on 300 ms hold, slides to neighbour, keeps open on release without looping, and enters hold immediately on slide', () => {
      vi.useFakeTimers();
      const onLoop = vi.fn();
      const vibrate = vi.fn();
      Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true });

      const { container } = render(
        <SectionStrip found={makeFound()} own={[]} time={0} duration={120} onLoop={onLoop} />,
      );
      const row = mockRail(container, 240, 44);

      // Hold on Verse (40..80 px -> clientX 104).
      fireEvent.pointerDown(row, { pointerId: 1, pointerType: 'touch', clientX: 104, clientY: 214 });
      act(() => vi.advanceTimersByTime(HOLD_MS));

      expect(vibrate).toHaveBeenCalledWith(10);
      expect(screen.getByRole('dialog', { name: 'Verse' })).toBeTruthy();
      expect(screen.getByRole('dialog', { name: 'Verse' }).getAttribute('aria-modal')).toBeNull();
      expect(container.querySelectorAll('.section-strip-part')[1].getAttribute('data-held')).toBe('true');

      // Slide over to Chorus (120..160 px -> clientX 184).
      fireEvent.pointerMove(row, { pointerId: 1, pointerType: 'touch', clientX: 184, clientY: 214 });
      expect(screen.getByRole('dialog', { name: 'Chorus' })).toBeTruthy();
      expect(container.querySelectorAll('.section-strip-part')[3].getAttribute('data-held')).toBe('true');

      // Release keeps popover open and does NOT loop.
      fireEvent.pointerUp(row, { pointerId: 1, pointerType: 'touch', clientX: 184, clientY: 214 });
      expect(screen.getByRole('dialog', { name: 'Chorus' })).toBeTruthy();
      expect(onLoop).not.toHaveBeenCalled();

      // Pointer cancel closes.
      fireEvent.pointerDown(row, { pointerId: 2, pointerType: 'touch', clientX: 60, clientY: 214 });
      fireEvent.pointerCancel(row, { pointerId: 2, pointerType: 'touch', clientX: 60, clientY: 214 });
      expect(screen.queryByRole('dialog')).toBeNull();

      // Sliding >= 6 px before 300 ms counts as hold immediately, never as tap.
      fireEvent.pointerDown(row, { pointerId: 3, pointerType: 'touch', clientX: 104, clientY: 214 });
      fireEvent.pointerMove(row, { pointerId: 3, pointerType: 'touch', clientX: 112, clientY: 214 });
      expect(screen.getByRole('dialog', { name: 'Verse' })).toBeTruthy();
      fireEvent.pointerUp(row, { pointerId: 3, pointerType: 'touch', clientX: 112, clientY: 214 });
      expect(onLoop).not.toHaveBeenCalled();
      expect(screen.getByRole('dialog', { name: 'Verse' })).toBeTruthy();
    });

    it('loops and stops loop from the popover while keeping it open, and moves with previous/next disabling at ends', () => {
      vi.useFakeTimers();
      const onLoop = vi.fn();
      const { container, rerender } = render(
        <SectionStrip found={makeFound()} own={[]} time={0} duration={120} loop={null} onLoop={onLoop} />,
      );
      const row = mockRail(container, 240, 44);

      // Hold Intro (index 0, 0..40 px -> clientX 60).
      fireEvent.pointerDown(row, { pointerId: 1, pointerType: 'touch', clientX: 60, clientY: 214 });
      act(() => vi.advanceTimersByTime(HOLD_MS));
      fireEvent.pointerUp(row, { pointerId: 1, pointerType: 'touch', clientX: 60, clientY: 214 });

      let dialog = screen.getByRole('dialog', { name: 'Intro' });
      const prevBtn = within(dialog).getByRole('button', { name: 'Previous section' }) as HTMLButtonElement;
      const nextBtn = within(dialog).getByRole('button', { name: 'Next section' }) as HTMLButtonElement;
      expect(prevBtn.disabled).toBe(true);
      expect(nextBtn.disabled).toBe(false);

      // Main button Loop keeps popover open.
      const loopBtn = within(dialog).getByRole('button', { name: 'Loop' });
      expect(loopBtn.getAttribute('aria-pressed')).toBe('false');
      fireEvent.click(loopBtn);
      expect(onLoop).toHaveBeenLastCalledWith(0, 20, false);
      expect(screen.getByRole('dialog', { name: 'Intro' })).toBeTruthy();

      // When looping, label becomes Stop loop and aria-pressed=true.
      rerender(
        <SectionStrip
          found={makeFound()}
          own={[]}
          time={0}
          duration={120}
          loop={{ start: 0, end: 20 }}
          onLoop={onLoop}
        />,
      );
      dialog = screen.getByRole('dialog', { name: 'Intro' });
      const stopBtn = within(dialog).getByRole('button', { name: 'Stop loop' });
      expect(stopBtn.getAttribute('aria-pressed')).toBe('true');
      fireEvent.click(stopBtn);
      expect(onLoop).toHaveBeenLastCalledWith(0, 20, true);
      expect(screen.getByRole('dialog', { name: 'Intro' })).toBeTruthy();

      // Next moves through to last section where Next is disabled.
      for (let i = 0; i < 5; i += 1) {
        fireEvent.click(screen.getByRole('button', { name: 'Next section' }));
      }
      dialog = screen.getByRole('dialog', { name: 'Outro' });
      expect((within(dialog).getByRole('button', { name: 'Next section' }) as HTMLButtonElement).disabled).toBe(true);
      expect((within(dialog).getByRole('button', { name: 'Previous section' }) as HTMLButtonElement).disabled).toBe(false);
      expect(container.querySelectorAll('.section-strip-part')[5].getAttribute('data-held')).toBe('true');
    });

    it('closes popover on outside tap, Escape (restoring focus to the mark), and sheetOpen', () => {
      vi.useFakeTimers();
      const { container, rerender } = render(
        <div>
          <button type="button">Outside</button>
          <SectionStrip found={makeFound()} own={[]} time={0} duration={120} />
        </div>,
      );
      const row = mockRail(container, 240, 44);

      const openVerse = () => {
        fireEvent.pointerDown(row, { pointerId: 1, pointerType: 'touch', clientX: 104, clientY: 214 });
        act(() => vi.advanceTimersByTime(HOLD_MS));
        fireEvent.pointerUp(row, { pointerId: 1, pointerType: 'touch', clientX: 104, clientY: 214 });
        expect(screen.getByRole('dialog', { name: 'Verse' })).toBeTruthy();
      };

      // Outside tap closes.
      openVerse();
      fireEvent.pointerDown(screen.getByRole('button', { name: 'Outside' }), { pointerId: 2, pointerType: 'touch' });
      expect(screen.queryByRole('dialog')).toBeNull();

      // Escape closes and returns focus to Verse mark.
      openVerse();
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Loop Verse, 0:20 to 0:40' }));

      // sheetOpen closes.
      openVerse();
      rerender(
        <div>
          <button type="button">Outside</button>
          <SectionStrip found={makeFound()} own={[]} time={0} duration={120} sheetOpen />
        </div>,
      );
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('ignores a second finger while the first pointer is active', () => {
      vi.useFakeTimers();
      const onLoop = vi.fn();
      const { container } = render(
        <SectionStrip found={makeFound()} own={[]} time={0} duration={120} onLoop={onLoop} />,
      );
      const row = mockRail(container, 240, 44);

      fireEvent.pointerDown(row, { pointerId: 1, pointerType: 'touch', clientX: 104, clientY: 214 });
      // Second finger down/move/up on Chorus should be completely ignored.
      fireEvent.pointerDown(row, { pointerId: 2, pointerType: 'touch', clientX: 184, clientY: 214 });
      fireEvent.pointerMove(row, { pointerId: 2, pointerType: 'touch', clientX: 204, clientY: 214 });
      fireEvent.pointerUp(row, { pointerId: 2, pointerType: 'touch', clientX: 204, clientY: 214 });

      expect(onLoop).not.toHaveBeenCalled();
      expect(screen.queryByRole('dialog')).toBeNull();

      // First finger up still completes the tap on Verse.
      fireEvent.pointerUp(row, { pointerId: 1, pointerType: 'touch', clientX: 104, clientY: 214 });
      expect(onLoop).toHaveBeenCalledTimes(1);
      expect(onLoop).toHaveBeenCalledWith(20, 40, false);
    });

    it('shows hover tooltip and outline only for mouse pointers and hides on leave', () => {
      const { container } = render(<SectionStrip found={makeFound()} own={[]} time={0} duration={120} />);
      const row = mockRail(container, 240, 44);
      const parts = container.querySelectorAll('.section-strip-part');

      // Touch pointerMove does not trigger hover.
      fireEvent.pointerMove(row, { pointerType: 'touch', clientX: 104, clientY: 214 });
      expect(screen.queryByRole('tooltip')).toBeNull();
      expect(parts[1].getAttribute('data-hovered')).toBeNull();

      // Mouse pointerMove shows title + times and sets data-hovered.
      fireEvent.pointerMove(row, { pointerType: 'mouse', clientX: 104, clientY: 214 });
      const tip = screen.getByRole('tooltip');
      expect(tip.textContent).toContain('Verse');
      expect(tip.textContent).toContain('0:20 \u2013 0:40');
      expect(parts[1].getAttribute('data-hovered')).toBe('true');
      // No native title attribute on marks.
      expect(parts[1].getAttribute('title')).toBeNull();

      fireEvent.pointerLeave(row, { pointerType: 'mouse' });
      expect(screen.queryByRole('tooltip')).toBeNull();
      expect(parts[1].getAttribute('data-hovered')).toBeNull();
    });

    it('uses roving tabindex, stops arrow keys from bubbling, shows focus tooltip, and opens popover on ArrowDown', () => {
      const parentKeyDown = vi.fn();
      const { container } = render(
        <div onKeyDown={parentKeyDown}>
          <SectionStrip found={makeFound()} own={[]} time={0} duration={120} />
        </div>,
      );
      const parts = [...container.querySelectorAll('.section-strip-part')] as HTMLButtonElement[];
      expect(parts.map((b) => b.tabIndex)).toEqual([0, -1, -1, -1, -1, -1]);

      act(() => {
        parts[0].focus();
      });
      expect(screen.getByRole('tooltip').textContent).toContain('Intro');

      fireEvent.keyDown(parts[0], { key: 'ArrowRight' });
      expect(document.activeElement).toBe(parts[1]);
      expect(parts.map((b) => b.tabIndex)).toEqual([-1, 0, -1, -1, -1, -1]);

      fireEvent.keyDown(parts[1], { key: 'End' });
      expect(document.activeElement).toBe(parts[5]);

      fireEvent.keyDown(parts[5], { key: 'ArrowLeft' });
      expect(document.activeElement).toBe(parts[4]);

      fireEvent.keyDown(parts[4], { key: 'Home' });
      expect(document.activeElement).toBe(parts[0]);

      // ArrowDown opens popover with focus on its main button.
      fireEvent.keyDown(parts[0], { key: 'ArrowDown' });
      const dialog = screen.getByRole('dialog', { name: 'Intro' });
      expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Loop' }));

      // None of Left/Right/Home/End/ArrowDown leaked to parent handlers.
      expect(parentKeyDown).not.toHaveBeenCalled();
    });

    it('shows description lines for found sections and own sections in popover, and disables growth transition under reduced motion', () => {
      vi.useFakeTimers();
      const base = makeFound();
      const modified = base.list.map((p) => (p.id === 's4' ? { ...p, start: 60, name: 'Chorus 2' } : p));
      const found = makeFound({
        mine: { base: 'run-1', list: modified, checked: false, changedAt: 1 },
      });

      const { container } = render(
        <SectionStrip
          found={found}
          own={[{ ...ownSection, bestCleanPercent: 85 }]}
          time={0}
          duration={120}
        />,
      );
      const row = mockRail(container, 240, 44);

      // Hold Chorus 2 (60..80 -> 120..160 px -> clientX 184).
      fireEvent.pointerDown(row, { pointerId: 1, pointerType: 'touch', clientX: 184, clientY: 214 });
      act(() => vi.advanceTimersByTime(HOLD_MS));
      fireEvent.pointerUp(row, { pointerId: 1, pointerType: 'touch', clientX: 184, clientY: 214 });

      const dialog = screen.getByRole('dialog', { name: 'Chorus 2' });
      expect(dialog.textContent).toContain('1:00 \u2013 1:20');
      expect(dialog.textContent).toContain('20 s \u00b7 5 bars');
      expect(dialog.textContent).toContain('Fill before it');
      expect(dialog.textContent).toContain('Drums change at 1:04');
      expect(dialog.textContent).toContain('Corrected by you');

      // Hold own section lane.
      const ownLane = container.querySelector('.section-strip-own-lane') as HTMLElement;
      vi.spyOn(ownLane, 'getBoundingClientRect').mockReturnValue(new DOMRect(44, 260, 240, 18));
      // ownSection is 50..70 of 120 -> 100..140 px -> centre 120 px -> clientX 164.
      fireEvent.pointerDown(ownLane, { pointerId: 2, pointerType: 'touch', clientX: 164, clientY: 268 });
      act(() => vi.advanceTimersByTime(HOLD_MS));
      fireEvent.pointerUp(ownLane, { pointerId: 2, pointerType: 'touch', clientX: 164, clientY: 268 });

      const ownDialog = screen.getByRole('dialog', { name: 'My hard part' });
      expect(ownDialog.textContent).toContain('0:50 \u2013 1:10');
      expect(ownDialog.textContent).toContain('Best clean 85 %');

      // Reduced motion rule disables transition on the mark box.
      expect(css).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[^}]*\.section-strip-part-box\s*\{[^}]*transition:\s*none;/s);
    });
  });
});
