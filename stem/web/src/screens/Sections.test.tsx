// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { SectionScores } from '../accounts';

const mockAccounts = vi.hoisted(() => ({
  sections: vi.fn<() => Promise<SectionScores>>(),
  people: vi.fn(),
}));

vi.mock('../accounts', () => ({ accounts: mockAccounts }));

import { People } from './People';
import { Sections } from './Sections';

const SCORES: SectionScores = {
  songs: { checked: 24, started: 3, untouched: 12, waiting: 5 },
  models: [
    {
      model: 'songformer',
      version: '139b2aa-half-420',
      songs: 24,
      starts: 57.4,
      found: 51.6,
      missed: 5.8,
      extra: 3.2,
      named: 0.876,
      fixes: 2.14,
    },
    {
      model: 'allinone',
      version: 'ai-1',
      songs: 1,
      starts: 6,
      found: 4,
      missed: 2,
      extra: 1,
      named: 0.75,
      fixes: 3.5,
    },
  ],
  verdict: 'SongFormer is better.',
};

const show = (onBack = vi.fn()) => render(<Sections onBack={onBack} />);

describe('Sections', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAccounts.sections.mockResolvedValue(SCORES);
  });
  afterEach(cleanup);

  test('shows the four counts, model cards, verdict and both notes', async () => {
    show();
    expect(await screen.findByText('24 checked · 3 started · 12 untouched · 5 waiting')).toBeTruthy();

    const cards = screen.getAllByRole('article');
    expect(cards).toHaveLength(2);

    expect(within(cards[0]).getByText('SongFormer')).toBeTruthy();
    expect(cards[0].textContent).toContain('139b2aa-half-420');
    expect(cards[0].textContent).toContain('24 songs');
    expect(
      within(cards[0]).getByText('Starts found 52 of 57 · 3 too many · right name 88 % of the time · 2.1 fixes per song'),
    ).toBeTruthy();

    expect(within(cards[1]).getByText('All-in-one')).toBeTruthy();
    expect(cards[1].textContent).toContain('ai-1');
    expect(cards[1].textContent).toContain('1 song');
    expect(
      within(cards[1]).getByText('Starts found 4 of 6 · 1 too many · right name 75 % of the time · 3.5 fixes per song'),
    ).toBeTruthy();

    expect(screen.getByText('SongFormer is better.')).toBeTruthy();
    expect(screen.getByText('People correct what SongFormer shows them, so it has a small advantage.')).toBeTruthy();
    expect(screen.getByText('SongFormer uses MuQ, whose weights may not be used commercially. See LICENCES.md.')).toBeTruthy();
  });

  test('shows the counts, verdict and notes even before any song is checked', async () => {
    mockAccounts.sections.mockResolvedValue({
      songs: { checked: 0, started: 1, untouched: 4, waiting: 2 },
      models: [],
      verdict: '0 of 20 songs checked and done by both models. Too early to tell.',
    });
    show();
    expect(await screen.findByText('0 checked · 1 started · 4 untouched · 2 waiting')).toBeTruthy();
    expect(screen.queryAllByRole('article')).toHaveLength(0);
    expect(screen.getByText('0 of 20 songs checked and done by both models. Too early to tell.')).toBeTruthy();
    expect(screen.getByText('People correct what SongFormer shows them, so it has a small advantage.')).toBeTruthy();
    expect(screen.getByText('SongFormer uses MuQ, whose weights may not be used commercially. See LICENCES.md.')).toBeTruthy();
  });

  test('says why the comparison did not load', async () => {
    mockAccounts.sections.mockRejectedValue(new Error('Could not reach server.'));
    show();
    expect((await screen.findByRole('alert')).textContent).toBe('Could not reach server.');
  });

  test('goes back to people', async () => {
    const user = userEvent.setup();
    const onBack = vi.fn();
    show(onBack);
    await user.click(screen.getByRole('button', { name: 'Back to people' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  test('People opens Sections beside Split songs', async () => {
    const user = userEvent.setup();
    mockAccounts.people.mockResolvedValue([]);
    const onSections = vi.fn();
    const onSplits = vi.fn();
    render(<People onBack={vi.fn()} onOpen={vi.fn()} onSplits={onSplits} onSections={onSections} />);
    await user.click(screen.getByRole('button', { name: 'Sections' }));
    expect(onSections).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Split songs' })).toBeTruthy();
  });
});
