// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Device, PersonDetail, PersonRow, PersonSong } from '../accounts';

const mockAccounts = vi.hoisted(() => ({
  person: vi.fn<(id: number) => Promise<PersonDetail>>(),
  newCode: vi.fn<(id: number) => Promise<{ code: string }>>(),
  switchOff: vi.fn<(id: number, off: boolean) => Promise<PersonRow>>(),
  removeDevice: vi.fn<(id: number, device: number) => Promise<void>>(),
  removePerson: vi.fn<(id: number) => Promise<void>>(),
}));

vi.mock('../accounts', () => ({ accounts: mockAccounts }));

import { Person } from './Person';

const NOW = Date.now() / 1000;
const YESTERDAY = NOW - 24 * 60 * 60;
const CODE = '7K3M-9QXA-4TBN-R2WD';

const row = (more: Partial<PersonRow> = {}): PersonRow => ({
  id: 3, name: 'Pat', owner: false, off: false, hasCode: true, devices: 2, songs: 2, plays7: 1, plays30: 9,
  lastUsed: NOW, ...more,
});
const PHONE: Device = { id: 11, label: 'iPhone', made: YESTERDAY, lastUsed: NOW };
const LAPTOP: Device = { id: 12, label: 'MacBook', made: YESTERDAY, lastUsed: YESTERDAY };
const SONG_A: PersonSong = {
  id: 's1', title: 'Track One', artist: 'Band A', added: YESTERDAY, status: 'ready', plays: 3, lastPlayed: NOW,
};
const SONG_B: PersonSong = {
  id: 's2', title: 'Track Two', artist: '', added: NOW, status: 'ready', plays: 0, lastPlayed: null,
};

const detail = (more: Partial<PersonDetail> = {}): PersonDetail => ({
  person: row(), devices: [PHONE, LAPTOP], songs: [SONG_A, SONG_B], ...more,
});

const show = (props: Partial<Parameters<typeof Person>[0]> = {}) =>
  render(<Person id={3} onBack={vi.fn()} {...props} />);

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('Person', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAccounts.person.mockResolvedValue(detail());
  });
  afterEach(cleanup);

  test('shows the person, devices and songs', async () => {
    const onBack = vi.fn();
    show({ onBack });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Person');
    expect(screen.queryByRole('heading', { name: 'Devices' })).toBeNull();

    expect((await screen.findByRole('heading', { level: 1, name: 'Pat' })).textContent).toBe('Pat');
    expect(screen.getByText('2 songs · 1 play in 7 days, 9 in 30 · Last used today')).toBeTruthy();

    const items = screen.getAllByRole('listitem').map((item) => item.textContent);
    expect(items).toEqual([
      'iPhoneAdded yesterday · Last used todayRemove',
      'MacBookAdded yesterday · Last used yesterdayRemove',
      'Track One · Band AAdded yesterday · 3 plays · Last played today',
      'Track TwoAdded today · 0 plays',
    ]);

    await userEvent.setup().click(screen.getByRole('button', { name: 'Back to people' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  test('shows both empty texts', async () => {
    mockAccounts.person.mockResolvedValue(detail({ devices: [], songs: [] }));
    show();
    expect(await screen.findByText('No devices yet.')).toBeTruthy();
    expect(screen.getByText('No songs yet.')).toBeTruthy();
  });

  test('shows a failed load below the header', async () => {
    mockAccounts.person.mockRejectedValue(new Error('Could not reach server.'));
    show();
    expect((await screen.findByRole('alert')).textContent).toBe('Could not reach server.');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Person');
    expect(screen.queryByRole('heading', { name: 'Devices' })).toBeNull();
  });

  test('a song that is waiting and one that is deleted say so, a ready one does not', async () => {
    mockAccounts.person.mockResolvedValue(
      detail({
        songs: [
          { ...SONG_A, id: 'w', title: 'Waiter', status: 'waiting', plays: 0, lastPlayed: null },
          { ...SONG_A, id: 'd', title: 'Gone', status: 'gone', plays: 1, lastPlayed: YESTERDAY },
          { ...SONG_A, id: 'r', title: 'Ready', status: 'ready', plays: 2, lastPlayed: NOW },
        ],
      }),
    );
    show();
    await screen.findByText('Waiter · Band A');
    expect(screen.getByText('Added yesterday · Waiting · 0 plays')).toBeTruthy();
    expect(screen.getByText('Added yesterday · Deleted · 1 play · Last played yesterday')).toBeTruthy();
    expect(screen.getByText('Added yesterday · 2 plays · Last played today')).toBeTruthy();
  });

  test('the owner has only New code, and it does not ask when there is no code yet', async () => {
    const user = userEvent.setup();
    mockAccounts.person.mockResolvedValue(
      detail({ person: row({ id: 1, name: 'Alex', owner: true, hasCode: false, devices: 0 }), devices: [] }),
    );
    mockAccounts.newCode.mockResolvedValue({ code: CODE });
    show({ id: 1 });
    await screen.findByRole('heading', { level: 1, name: 'Alex' });
    expect(screen.queryByRole('button', { name: 'Switch off' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Switch on' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove person' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'New code' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mockAccounts.newCode).toHaveBeenCalledWith(1);
    const panel = await screen.findByRole('status');
    expect((within(panel).getByLabelText('Code') as HTMLInputElement).value).toBe(CODE);
    expect(screen.getByText('Owner · No device yet')).toBeTruthy();
  });

  test('a new code asks first, then shows the code and empties the devices; Cancel and Escape call nothing', async () => {
    const user = userEvent.setup();
    mockAccounts.newCode.mockResolvedValue({ code: CODE });
    show();
    await screen.findByText('iPhone');

    await user.click(screen.getByRole('button', { name: 'New code' }));
    const first = screen.getByRole('dialog');
    within(first).getByText('Make a new code for Pat? This signs out all their devices.');
    await user.click(within(first).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mockAccounts.newCode).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'New code' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mockAccounts.newCode).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'New code' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Make code' }));
    expect(mockAccounts.newCode).toHaveBeenCalledWith(3);
    expect(await screen.findByRole('status')).toBeTruthy();
    expect(screen.getByText('No devices yet.')).toBeTruthy();
    expect(screen.getByText('No device yet')).toBeTruthy();
  });

  test('switching off asks, switching on does not, and the button changes', async () => {
    const user = userEvent.setup();
    mockAccounts.switchOff
      .mockResolvedValueOnce(row({ off: true }))
      .mockResolvedValueOnce(row({ off: false }));
    show();
    await screen.findByRole('heading', { level: 1, name: 'Pat' });

    await user.click(screen.getByRole('button', { name: 'Switch off' }));
    const dialog = screen.getByRole('dialog');
    within(dialog).getByText('Switch off Pat? Their devices stop working until you switch them on again.');
    await user.click(within(dialog).getByRole('button', { name: 'Switch off' }));
    expect(mockAccounts.switchOff).toHaveBeenCalledWith(3, true);
    expect(await screen.findByRole('button', { name: 'Switch on' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Switch on' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mockAccounts.switchOff).toHaveBeenCalledWith(3, false);
    expect(await screen.findByRole('button', { name: 'Switch off' })).toBeTruthy();
  });

  test('removing a device removes only that one; removing the person calls onBack', async () => {
    const user = userEvent.setup();
    const onBack = vi.fn();
    mockAccounts.removeDevice.mockResolvedValue(undefined);
    mockAccounts.removePerson.mockResolvedValue(undefined);
    show({ onBack });
    await screen.findByText('iPhone');

    await user.click(screen.getByRole('button', { name: 'Remove iPhone' }));
    const deviceDialog = screen.getByRole('dialog');
    within(deviceDialog).getByText('Remove iPhone? It needs the code again to come back.');
    await user.click(within(deviceDialog).getByRole('button', { name: 'Remove' }));
    expect(mockAccounts.removeDevice).toHaveBeenCalledWith(3, 11);
    expect(screen.queryByText('iPhone')).toBeNull();
    expect(screen.getByText('MacBook')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Remove person' }));
    const personDialog = screen.getByRole('dialog');
    within(personDialog).getByText(
      'Remove Pat? Their code stops working and their list is deleted. Songs that were split stay.',
    );
    await user.click(within(personDialog).getByRole('button', { name: 'Remove' }));
    expect(mockAccounts.removePerson).toHaveBeenCalledWith(3);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  test('a failed call shows its message, closes the dialog and keeps the list', async () => {
    const user = userEvent.setup();
    mockAccounts.removeDevice.mockRejectedValue(new Error('Could not remove device right now.'));
    show();
    await screen.findByText('iPhone');

    await user.click(screen.getByRole('button', { name: 'Remove iPhone' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Could not remove device right now.');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('iPhone')).toBeTruthy();
    expect(screen.getByText('MacBook')).toBeTruthy();
  });

  test('when id changes, the first person late answer is ignored', async () => {
    const first = deferred<PersonDetail>();
    const second = deferred<PersonDetail>();
    mockAccounts.person.mockImplementation((id) => (id === 3 ? first.promise : second.promise));

    const { rerender } = render(<Person id={3} onBack={vi.fn()} />);
    rerender(<Person id={4} onBack={vi.fn()} />);

    second.resolve(detail({ person: row({ id: 4, name: 'Kim' }), devices: [], songs: [] }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Kim' })).toBeTruthy();

    first.resolve(detail({ person: row({ id: 3, name: 'Pat' }) }));
    await Promise.resolve();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Kim');
    expect(screen.queryByText('Pat')).toBeNull();
  });
});
