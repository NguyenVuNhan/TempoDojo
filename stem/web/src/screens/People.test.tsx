// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { PersonRow } from '../accounts';

const mockAccounts = vi.hoisted(() => ({
  people: vi.fn<() => Promise<PersonRow[]>>(),
  addPerson: vi.fn<(name: string) => Promise<{ person: PersonRow; code: string }>>(),
}));

vi.mock('../accounts', () => ({ accounts: mockAccounts }));

import { People } from './People';

const CODE = '7K3M-9QXA-4TBN-R2WD';
const row = (more: Partial<PersonRow>): PersonRow => ({
  id: 1, name: 'Alex', owner: false, off: false, hasCode: true, devices: 0, songs: 0, plays7: 0, plays30: 0,
  lastUsed: null, ...more,
});
const OWNER = row({ owner: true, hasCode: false });
const NEW = row({ id: 2, name: 'Sam' });
const BUSY = row({ id: 3, name: 'Pat', devices: 2, songs: 4, plays7: 1, plays30: 9, lastUsed: Date.now() / 1000 });
const OFF = row({ id: 4, name: 'Kim', devices: 1, off: true });

const show = (props: Partial<Parameters<typeof People>[0]> = {}) =>
  render(<People onBack={vi.fn()} onOpen={vi.fn()} onSplits={vi.fn()} onSections={vi.fn()} {...props} />);

function setClipboard(writeText: ((text: string) => Promise<void>) | undefined) {
  Object.defineProperty(navigator, 'clipboard', {
    value: writeText ? { writeText } : undefined, configurable: true, writable: true,
  });
}

describe('People', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAccounts.people.mockResolvedValue([OWNER, NEW, BUSY, OFF]);
  });
  afterEach(cleanup);

  test('says who uses it and how often', async () => {
    show();
    await screen.findByText('Alex');
    const rows = screen.getAllByRole('listitem').map((item) => item.textContent);
    expect(rows).toEqual([
      'AlexOwner · No code yet',
      'SamNo device yet',
      'Pat4 songs · 1 play in 7 days, 9 in 30 · Last used today',
      'KimOff · 0 songs · 0 plays in 7 days, 0 in 30 · Never used',
    ]);
  });

  test('opens a person, the split songs and the library', async () => {
    const user = userEvent.setup();
    const [onBack, onOpen, onSplits] = [vi.fn(), vi.fn(), vi.fn()];
    show({ onBack, onOpen, onSplits });
    await user.click(await screen.findByRole('button', { name: /^Pat/ }));
    expect(onOpen).toHaveBeenCalledWith(3);
    await user.click(screen.getByRole('button', { name: 'Split songs' }));
    expect(onSplits).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Back to library' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  test('says when there is nobody else yet', async () => {
    mockAccounts.people.mockResolvedValue([OWNER]);
    show();
    expect(await screen.findByText('Nobody else has a code yet.')).toBeTruthy();
  });

  test('adds a person and shows the code to copy', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    setClipboard(writeText);
    mockAccounts.addPerson.mockResolvedValue({ person: row({ id: 5, name: 'Taylor' }), code: CODE });
    show();
    await screen.findByText('Alex');
    const name = screen.getByLabelText('Name') as HTMLInputElement;
    await user.type(name, '  Taylor  ');
    await user.click(screen.getByRole('button', { name: 'Add person' }));
    expect(mockAccounts.addPerson).toHaveBeenCalledWith('Taylor');
    expect(await screen.findByRole('button', { name: /^Taylor/ })).toBeTruthy();
    expect(name.value).toBe('');
    const panel = screen.getByRole('status');
    within(panel).getByText("Send this code to Taylor. It works on up to 5 devices. You can't see it again.");
    const code = within(panel).getByLabelText('Code') as HTMLInputElement;
    expect([code.value, code.readOnly]).toEqual([CODE, true]);
    await user.click(within(panel).getByRole('button', { name: 'Copy' }));
    expect(writeText).toHaveBeenCalledWith(CODE);
    expect(await within(panel).findByRole('button', { name: 'Copied' })).toBeTruthy();
  });

  test('selects the code when it cannot be copied', async () => {
    const user = userEvent.setup();
    setClipboard(undefined);
    mockAccounts.addPerson.mockResolvedValue({ person: row({ id: 5, name: 'Taylor' }), code: CODE });
    show();
    await screen.findByText('Alex');
    await user.type(screen.getByLabelText('Name'), 'Taylor{Enter}');
    const code = (await screen.findByLabelText('Code')) as HTMLInputElement;
    const select = vi.spyOn(code, 'select');
    await user.click(screen.getByRole('button', { name: 'Copy' }));
    await waitFor(() => expect(select).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('button', { name: 'Copied' })).toBeNull();
  });

  test('a refused name stays in the field', async () => {
    const user = userEvent.setup();
    mockAccounts.addPerson.mockRejectedValue(new Error('Someone already has that name.'));
    show();
    await screen.findByText('Alex');
    await user.type(screen.getByLabelText('Name'), 'Pat{Enter}');
    expect((await screen.findByRole('alert')).textContent).toBe('Someone already has that name.');
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Pat');
    expect(screen.queryByRole('status')).toBeNull();
  });

  test('says why the list did not load', async () => {
    mockAccounts.people.mockRejectedValue(new Error('Could not reach server.'));
    show();
    expect((await screen.findByRole('alert')).textContent).toBe('Could not reach server.');
  });
});
