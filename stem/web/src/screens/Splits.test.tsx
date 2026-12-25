// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Split } from '../accounts';

const mockAccounts = vi.hoisted(() => ({
  splits: vi.fn<() => Promise<Split[]>>(),
}));

vi.mock('../accounts', () => ({ accounts: mockAccounts }));

import { Splits } from './Splits';

const song = (more: Partial<Split>): Split => ({
  id: 's1', title: 'Alpha', artist: 'Band', status: 'ready', people: ['Alex'], bytes: 100e6, ...more,
});

const FIRST = song({ id: 's1', title: 'zebra', artist: 'Band A', people: ['Alex', 'Pat'], bytes: 120e6 });
const SECOND = song({ id: 's2', title: 'Apple', artist: '', people: ['Sam'], bytes: 300e6 });
const THIRD = song({ id: 's3', title: 'middle', artist: 'Band C', people: [], status: 'splitting', bytes: 120e6 });

const show = (onBack = vi.fn()) => render(<Splits onBack={onBack} />);
const rows = () => screen.getAllByRole('listitem').map((item) => item.textContent);

describe('Splits', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAccounts.splits.mockResolvedValue([FIRST, SECOND, THIRD]);
  });
  afterEach(cleanup);

  test('shows title, artist, names, size and the total', async () => {
    mockAccounts.splits.mockResolvedValue([FIRST, SECOND]);
    show();
    expect(await screen.findByText('2 songs · 420 MB')).toBeTruthy();
    expect(rows()).toEqual([
      'zebra · Band AAlex, Pat120 MB',
      'AppleSam300 MB',
    ]);
    expect(screen.getByText('Apple')).toBeTruthy();
    expect(screen.queryByText(/Apple ·/)).toBeNull();
  });

  test('says when a song is on nobody\'s list or still being split', async () => {
    mockAccounts.splits.mockResolvedValue([THIRD]);
    show();
    await screen.findByRole('list');
    expect(rows()).toEqual(["middle · Band CSplitting · On nobody's list120 MB"]);
  });

  test('sorts by newest, largest and title while keeping equal songs in order', async () => {
    const user = userEvent.setup();
    show();
    await screen.findByRole('list');
    const group = screen.getByRole('group', { name: 'Sort by' });
    const newest = within(group).getByRole('button', { name: 'Newest' });
    const largest = within(group).getByRole('button', { name: 'Largest' });
    const title = within(group).getByRole('button', { name: 'Title' });

    expect(newest.getAttribute('aria-pressed')).toBe('true');
    expect(largest.getAttribute('aria-pressed')).toBe('false');
    expect(title.getAttribute('aria-pressed')).toBe('false');
    expect(rows().map((text) => text?.slice(0, 5))).toEqual(['zebra', 'Apple', 'middl']);

    await user.click(largest);
    expect(newest.getAttribute('aria-pressed')).toBe('false');
    expect(largest.getAttribute('aria-pressed')).toBe('true');
    expect(rows().map((text) => text?.slice(0, 5))).toEqual(['Apple', 'zebra', 'middl']);

    await user.click(title);
    expect(largest.getAttribute('aria-pressed')).toBe('false');
    expect(title.getAttribute('aria-pressed')).toBe('true');
    expect(rows().map((text) => text?.slice(0, 5))).toEqual(['Apple', 'middl', 'zebra']);

    await user.click(newest);
    expect(title.getAttribute('aria-pressed')).toBe('false');
    expect(newest.getAttribute('aria-pressed')).toBe('true');
    expect(rows().map((text) => text?.slice(0, 5))).toEqual(['zebra', 'Apple', 'middl']);
  });

  test('shows the empty text without sort buttons', async () => {
    mockAccounts.splits.mockResolvedValue([]);
    show();
    expect(await screen.findByText('No songs yet.')).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Sort by' })).toBeNull();
    expect(screen.queryByRole('list')).toBeNull();
  });

  test('says why the list did not load', async () => {
    mockAccounts.splits.mockRejectedValue(new Error('Could not reach server.'));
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
});
