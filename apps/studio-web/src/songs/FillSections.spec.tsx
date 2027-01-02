import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { FoundSections, Section } from '@tempodojo/core-songlab';
import { FillBar, type FillBarProps } from './FillBar';
import { fillSections } from './FillSections';

const css = readFileSync(resolve(import.meta.dirname, 'fill-screen.css'), 'utf8');

const found: FoundSections = {
  state: 'ready',
  run: 'r',
  list: [
    { id: 's1', start: 0, kind: 'intro' },
    { id: 's2', start: 22, kind: 'verse' },
    { id: 's3', start: 63, kind: 'chorus' },
  ],
  drums: { changes: [], fills: [] },
  mine: null,
  shift: 0,
  duration: 240,
  beats: [],
  unsent: [],
  undo: [],
};

const own = (id: string, name: string, startSec: number, endSec: number): Section => ({
  id,
  name,
  range: { kind: 'time', startSec, endSec },
  bestCleanPercent: null,
  exerciseId: null,
  fromFile: false,
});

const rows = fillSections(found, [], 240);

const props = (patch: Partial<FillBarProps> = {}): FillBarProps => ({
  playing: false,
  onToggle: vi.fn(),
  loopOn: false,
  onLoop: vi.fn(),
  drums: false,
  onDrums: vi.fn(),
  onExit: vi.fn(),
  onSettings: vi.fn(),
  sections: rows,
  time: 30,
  loop: null,
  onSection: vi.fn(),
  ...patch,
});

const name = () => screen.getByRole('button', { name: 'All sections' });
const list = () => screen.queryByRole('group', { name: 'Sections' });

describe('fillSections', () => {
  it('lists found and own sections by start time, as the marks show them', () => {
    const all = fillSections(found, [own('o1', 'Hard bit', 40, 50), own('o2', 'Past the end', 300, 310)], 240);
    expect(all.map((r) => [r.title, r.start, r.end])).toEqual([
      ['Intro', 0, 22],
      ['Verse', 22, 63],
      ['Hard bit', 40, 50],
      ['Chorus', 63, 240],
    ]);
  });

  it('is empty without sections', () => {
    expect(fillSections(null, [], 240)).toEqual([]);
    expect(fillSections({ ...found, state: 'waiting' }, [], 240)).toEqual([]);
    expect(fillSections(found, [], 0)).toEqual([]);
  });
});

describe('FillBar section name and list', () => {
  afterEach(() => vi.useRealTimers());

  it('names the section playing now, says Sections between them, and is gone without any', () => {
    const { rerender } = render(<FillBar {...props()} />);
    expect(name().textContent).toBe('Verse');
    expect(name().getAttribute('aria-expanded')).toBe('false');

    const lone = fillSections(null, [own('o1', 'Hard bit', 40, 50)], 240);
    rerender(<FillBar {...props({ sections: lone })} />);
    expect(name().textContent).toBe('Sections');

    rerender(<FillBar {...props({ sections: [] })} />);
    expect(screen.queryByRole('button', { name: 'All sections' })).toBeNull();
    expect(list()).toBeNull();
  });

  it('opens all sections with their start times and marks the present one', () => {
    render(<FillBar {...props()} />);
    fireEvent.click(name());
    const items = within(list()!).getAllByRole('button');
    expect(items.map((b) => b.textContent)).toEqual(['Intro0:00', 'Verse0:22', 'Chorus1:03']);
    expect(items.map((b) => b.getAttribute('aria-current'))).toEqual([null, 'true', null]);
  });

  it('gives the chosen section to onSection, stays open for 4 s, and keeps looping on a second press', () => {
    vi.useFakeTimers();
    const onSection = vi.fn();
    const { rerender } = render(<FillBar {...props({ onSection })} />);
    fireEvent.click(name());
    act(() => vi.advanceTimersByTime(400));
    fireEvent.click(within(list()!).getByRole('button', { name: /Chorus/ }), { detail: 1 });
    expect(onSection).toHaveBeenLastCalledWith(63, 240, false);
    // List stays open waiting 4 s for a second tap, then closes by itself.
    expect(list()).not.toBeNull();
    act(() => vi.advanceTimersByTime(4000));
    expect(list()).toBeNull();

    rerender(<FillBar {...props({ onSection, loop: { start: 63, end: 240 }, loopOn: true })} />);
    fireEvent.click(name());
    act(() => vi.advanceTimersByTime(400));
    fireEvent.click(within(list()!).getByRole('button', { name: /Chorus/ }), { detail: 1 });
    expect(onSection).toHaveBeenLastCalledWith(63, 240, false);
    expect(list()).not.toBeNull();
  });

  it('closes only the list on a press elsewhere and on Escape', () => {
    const onExit = vi.fn();
    const onSection = vi.fn();
    const onEscape = vi.fn((e: KeyboardEvent) => e.defaultPrevented);
    render(<FillBar {...props({ onExit, onSection })} />);
    window.addEventListener('keydown', onEscape);
    try {
      fireEvent.click(name());
      fireEvent.click(document.querySelector('.fill-away')!);
      expect(list()).toBeNull();

      fireEvent.click(name());
      fireEvent.keyDown(window.document.body, { key: 'Escape' });
      expect(list()).toBeNull();
      expect(onEscape).not.toHaveBeenCalled();
      expect(onSection).not.toHaveBeenCalled();
      expect(onExit).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', onEscape);
    }
  });

  it('hides nothing while the list is open', () => {
    vi.useFakeTimers();
    render(<FillBar {...props({ playing: true })} />);
    fireEvent.click(name());
    act(() => vi.advanceTimersByTime(10_000));
    expect(document.querySelector('.fill-left')?.getAttribute('data-dimmed')).toBeNull();
    fireEvent.click(document.querySelector('.fill-away')!);
    act(() => vi.advanceTimersByTime(3000));
    expect(document.querySelector('.fill-left')?.getAttribute('data-dimmed')).toBe('true');
    expect(document.querySelector('.fill-scrim')?.getAttribute('data-dimmed')).toBe('true');
  });
});

describe('fill-screen.css over the picture', () => {
  it('lays the controls over the video, hides them whole, and leaves the video touchable', () => {
    expect(css).toMatch(/grid-template-areas:\s*'stage';/);
    // No shade at the sides: it greyed a bright video. The corner buttons have their own ground.
    expect(css).not.toMatch(/linear-gradient\(to (right|left)/);
    expect(css).toMatch(/linear-gradient\(to top, rgb\(0 0 0 \/ 0\.96\) calc\(48px \+ var\(--fill-safe-bottom\)\)[^;]*transparent calc\(138px \+ var\(--fill-safe-bottom\)\)/);
    expect(css).toMatch(/\.fill-scrim\s*\{[^}]*pointer-events:\s*none;/s);
    expect(css).toMatch(/\.fill-strip\s*\{[^}]*pointer-events:\s*none;/s);
    expect(css).toMatch(/\.fill-strip\[data-dimmed='true'\]\s+:is\(\.fill-btn, \.fill-now\),[^{]*\{[^}]*opacity:\s*0;[^}]*pointer-events:\s*none;/s);
    expect(css).toMatch(/opacity 220ms/);
    expect(css).toMatch(/opacity 160ms/);
    expect(css).not.toMatch(/backdrop-filter|blur\(/);
  });

  it('sizes Play, keeps a long name on one line, and keeps the sheet clear of the controls', () => {
    expect(css).toMatch(/\.fill-btn--play\s*\{[^}]*width:\s*64px;[^}]*height:\s*64px;/s);
    expect(css).toMatch(/\.fill-btn--play svg\s*\{[^}]*width:\s*44px;[^}]*height:\s*44px;/s);
    // Over a picture Play is 72 px; the sheet's stays as above.
    expect(css).toMatch(/\.song-screen > \.fill-btn--play\s*\{[^}]*width:\s*72px;[^}]*height:\s*72px;/s);
    expect(css).toMatch(/\.song-screen > \.fill-btn--play svg\s*\{[^}]*width:\s*38px;[^}]*height:\s*38px;/s);
    expect(css).toMatch(/\.fill-now\s*\{[^}]*max-width:\s*200px;/s);
    expect(css).toMatch(/\.fill-now span\s*\{[^}]*text-overflow:\s*ellipsis;[^}]*white-space:\s*nowrap;/s);
    expect(css).toMatch(/\[data-sheet='true'\]\s+\.sheet-stage\s*\{[^}]*calc\(72px \+ var\(--fill-safe-right\)\)[^}]*calc\(72px \+ var\(--fill-safe-left\)\)/s);
    expect(css).toMatch(/\[data-sheet='true'\]\s+\.sheet-stage\s*\{[^}]*calc\(92px \+ var\(--fill-safe-bottom\)\)/s);
    expect(css).toMatch(/\.fill-list button\s*\{[^}]*min-height:\s*48px;/s);
  });
});
