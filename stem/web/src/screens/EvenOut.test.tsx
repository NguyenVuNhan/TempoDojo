// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Beat, Range } from '../types';

const mockEvenCount = vi.hoisted(() => vi.fn<(beats: Beat[], r: Range) => number>());
vi.mock('../beats', () => ({ evenCount: mockEvenCount }));

import { EvenOut } from './EvenOut';

const BEATS: Beat[] = [
  { t: 0, down: true },
  { t: 1, down: false },
];

beforeEach(() => {
  mockEvenCount.mockReset();
});

afterEach(() => {
  cleanup();
});

test('renders the group and controls in order with the suggested count', () => {
  mockEvenCount.mockReturnValue(14);
  render(<EvenOut beats={BEATS} range={{ a: 1, b: 8 }} onApply={vi.fn()} />);

  const group = screen.getByRole('group', { name: 'Even out the click' });
  expect(group.className).toBe('even-out');

  const children = Array.from(group.children);
  expect(children.map((el) => el.tagName)).toEqual(['BUTTON', 'SPAN', 'BUTTON', 'BUTTON']);

  const minus = children[0] as HTMLButtonElement;
  const count = children[1];
  const plus = children[2] as HTMLButtonElement;
  const apply = children[3] as HTMLButtonElement;

  expect(minus.type).toBe('button');
  expect(minus.getAttribute('aria-label')).toBe('Fewer beats');
  expect(minus.textContent).toBe('\u2212');

  expect(count.className).toBe('even-count');
  expect(count.textContent).toBe('14 beats');

  expect(plus.type).toBe('button');
  expect(plus.getAttribute('aria-label')).toBe('More beats');
  expect(plus.textContent).toBe('+');

  expect(apply.type).toBe('button');
  expect(apply.textContent).toBe('Even out');
  expect(mockEvenCount).toHaveBeenCalledWith(BEATS, { a: 1, b: 8 });
});

test('changes the count with minus and plus, uses singular for 1, and applies the chosen count', () => {
  mockEvenCount.mockReturnValue(2);
  const onApply = vi.fn();
  render(<EvenOut beats={BEATS} range={{ a: 2, b: 6 }} onApply={onApply} />);

  const minus = screen.getByRole('button', { name: 'Fewer beats' });
  const plus = screen.getByRole('button', { name: 'More beats' });
  const apply = screen.getByRole('button', { name: 'Even out' });

  expect(screen.getByText('2 beats')).toBeTruthy();

  fireEvent.click(minus);
  expect(screen.getByText('1 beat')).toBeTruthy();

  fireEvent.click(plus);
  fireEvent.click(plus);
  expect(screen.getByText('3 beats')).toBeTruthy();

  fireEvent.click(apply);
  expect(onApply).toHaveBeenCalledExactlyOnceWith(3);
});

test('clamps the count between 1 and 999', () => {
  mockEvenCount.mockReturnValue(1);
  const { rerender } = render(<EvenOut beats={BEATS} range={{ a: 0, b: 1 }} onApply={vi.fn()} />);

  const minus = screen.getByRole('button', { name: 'Fewer beats' }) as HTMLButtonElement;
  expect(minus.disabled).toBe(true);
  fireEvent.click(minus);
  expect(screen.getByText('1 beat')).toBeTruthy();

  mockEvenCount.mockReturnValue(999);
  rerender(<EvenOut beats={BEATS} range={{ a: 0, b: 2 }} onApply={vi.fn()} />);

  const plus = screen.getByRole('button', { name: 'More beats' }) as HTMLButtonElement;
  expect(plus.disabled).toBe(true);
  fireEvent.click(plus);
  expect(screen.getByText('999 beats')).toBeTruthy();
});

test('keeps the user choice until range.a or range.b changes, then resets to the suggestion', () => {
  mockEvenCount.mockImplementation((_, r) => Math.round(r.b - r.a));
  const otherBeats: Beat[] = [
    { t: 0, down: true },
    { t: 0.5, down: false },
  ];

  const { rerender } = render(<EvenOut beats={BEATS} range={{ a: 1, b: 5 }} onApply={vi.fn()} />);
  expect(screen.getByText('4 beats')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'More beats' }));
  fireEvent.click(screen.getByRole('button', { name: 'More beats' }));
  expect(screen.getByText('6 beats')).toBeTruthy();

  // Same range values with a new object and updated beats keeps the manual choice.
  rerender(<EvenOut beats={otherBeats} range={{ a: 1, b: 5 }} onApply={vi.fn()} />);
  expect(screen.getByText('6 beats')).toBeTruthy();

  // Changing range.b resets to the suggestion.
  rerender(<EvenOut beats={otherBeats} range={{ a: 1, b: 8 }} onApply={vi.fn()} />);
  expect(screen.getByText('7 beats')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Fewer beats' }));
  expect(screen.getByText('6 beats')).toBeTruthy();

  // Changing range.a resets to the suggestion.
  rerender(<EvenOut beats={otherBeats} range={{ a: 3, b: 8 }} onApply={vi.fn()} />);
  expect(screen.getByText('5 beats')).toBeTruthy();
  expect(mockEvenCount).toHaveBeenLastCalledWith(otherBeats, { a: 3, b: 8 });
});

test('disables every button and shows 0 beats when range is null', () => {
  mockEvenCount.mockReturnValue(8);
  const onApply = vi.fn();
  const { rerender } = render(<EvenOut beats={BEATS} range={null} onApply={onApply} />);

  const minus = screen.getByRole('button', { name: 'Fewer beats' }) as HTMLButtonElement;
  const plus = screen.getByRole('button', { name: 'More beats' }) as HTMLButtonElement;
  const apply = screen.getByRole('button', { name: 'Even out' }) as HTMLButtonElement;

  expect(screen.getByText('0 beats')).toBeTruthy();
  expect(minus.disabled).toBe(true);
  expect(plus.disabled).toBe(true);
  expect(apply.disabled).toBe(true);
  expect(mockEvenCount).not.toHaveBeenCalled();

  fireEvent.click(apply);
  expect(onApply).not.toHaveBeenCalled();

  // Clearing a range clears any manual choice even if the same range returns later.
  rerender(<EvenOut beats={BEATS} range={{ a: 1, b: 5 }} onApply={onApply} />);
  expect(screen.getByText('8 beats')).toBeTruthy();
  fireEvent.click(plus);
  expect(screen.getByText('9 beats')).toBeTruthy();

  rerender(<EvenOut beats={BEATS} range={null} onApply={onApply} />);
  expect(screen.getByText('0 beats')).toBeTruthy();

  rerender(<EvenOut beats={BEATS} range={{ a: 1, b: 5 }} onApply={onApply} />);
  expect(screen.getByText('8 beats')).toBeTruthy();
});
