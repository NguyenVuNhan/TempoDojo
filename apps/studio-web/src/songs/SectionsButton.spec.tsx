import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fireEvent, render, screen } from '@testing-library/react';
import type { FoundSection, FoundSections } from '@tempodojo/core-songlab';
import { SectionsButton } from './SectionsButton';

const css = readFileSync(resolve(import.meta.dirname, 'song-player.css'), 'utf8');

function makeParts(count: number): FoundSection[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `s${i + 1}`,
    start: i * 15,
    kind: i === 0 ? 'intro' : i % 2 === 1 ? 'verse' : 'chorus',
  }));
}

function makeFound(patch: Partial<FoundSections> = {}): FoundSections {
  const list = patch.list ?? makeParts(13);
  return {
    state: 'ready',
    run: 'run-1',
    list,
    drums: { changes: [], fills: [] },
    mine: null,
    shift: 0,
    duration: 210,
    beats: [],
    unsent: [],
    undo: [],
    ...patch,
  };
}

describe('SectionsButton', () => {
  const cases: { name: string; found: FoundSections | null; own: number; expected: string }[] = [
    {
      name: 'found, nothing changed (13 parts)',
      found: makeFound(),
      own: 0,
      expected: 'STEM found 13 parts · not checked yet',
    },
    {
      name: 'found, nothing changed (1 part)',
      found: makeFound({ list: makeParts(1) }),
      own: 0,
      expected: 'STEM found 1 part · not checked yet',
    },
    {
      name: 'found, nothing changed ignores own count',
      found: makeFound(),
      own: 2,
      expected: 'STEM found 13 parts · not checked yet',
    },
    {
      name: 'corrected (not checked yet)',
      found: makeFound({
        mine: { base: 'run-1', list: makeParts(13), checked: false, changedAt: 10 },
      }),
      own: 0,
      expected: '13 parts · corrected, not checked yet',
    },
    {
      name: 'corrected uses shownList count (mine length differs from model list)',
      found: makeFound({
        list: makeParts(5),
        mine: { base: 'run-1', list: makeParts(1), checked: false, changedAt: 10 },
      }),
      own: 0,
      expected: '1 part · corrected, not checked yet',
    },
    {
      name: 'checked by you (13 parts)',
      found: makeFound({
        mine: { base: 'run-1', list: makeParts(13), checked: true, changedAt: 10 },
      }),
      own: 0,
      expected: '13 parts · checked by you',
    },
    {
      name: 'checked by you (1 part)',
      found: makeFound({
        list: makeParts(1),
        mine: { base: 'run-1', list: makeParts(1), checked: true, changedAt: 10 },
      }),
      own: 0,
      expected: '1 part · checked by you',
    },
    {
      name: 'not looked yet without own',
      found: makeFound({ state: 'waiting', run: null, list: [] }),
      own: 0,
      expected: "STEM hasn't looked yet",
    },
    {
      name: 'not looked yet with own',
      found: makeFound({ state: 'waiting', run: null, list: [] }),
      own: 2,
      expected: "STEM hasn't looked yet · 2 of your own",
    },
    {
      name: 'nothing found without own',
      found: makeFound({ state: 'none', run: null, list: [] }),
      own: 0,
      expected: "STEM couldn't find parts",
    },
    {
      name: 'nothing found with own',
      found: makeFound({ state: 'none', run: null, list: [] }),
      own: 2,
      expected: "STEM couldn't find parts · 2 of your own",
    },
    {
      name: 'without STEM or older STEM with own sections',
      found: null,
      own: 2,
      expected: '2 of your own',
    },
    {
      name: 'without STEM or older STEM without own sections',
      found: null,
      own: 0,
      expected: 'Save a loop as a section',
    },
  ];

  it.each(cases)('shows "$expected" for $name', ({ found, own, expected }) => {
    const onOpen = vi.fn();
    render(<SectionsButton found={found} own={own} onOpen={onOpen} />);

    const button = screen.getByRole('button', { name: 'Sections' });
    expect(button.getAttribute('aria-label')).toBe('Sections');
    expect(button.getAttribute('aria-haspopup')).toBe('dialog');

    const descId = button.getAttribute('aria-describedby');
    expect(descId).toBeTruthy();
    const desc = document.getElementById(descId!);
    expect(desc?.textContent).toBe(expected);

    const arrow = button.querySelector('svg');
    expect(arrow?.getAttribute('aria-hidden')).toBe('true');

    fireEvent.click(button);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('styles the button full-width, at least 64 px high, and wrapping long words', () => {
    expect(css).toMatch(/\.sections-button\s*\{[^}]*width:\s*100%/s);
    expect(css).toMatch(/\.sections-button\s*\{[^}]*min-height:\s*64px/s);
    expect(css).toMatch(/\.sections-button-sub\s*\{[^}]*overflow-wrap:\s*anywhere/s);
    expect(css).not.toMatch(/\.sections-button-sub\s*\{[^}]*text-overflow:\s*ellipsis/s);
  });
});
