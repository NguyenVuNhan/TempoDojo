// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { PersonRow } from '../accounts';

const mockAccounts = vi.hoisted(() => ({
  people: vi.fn<() => Promise<PersonRow[]>>(),
  addPerson: vi.fn<(name: string) => Promise<{ person: PersonRow; link: string }>>(),
  newLink: vi.fn<(id: number) => Promise<{ link: string }>>(),
  removePerson: vi.fn<(id: number) => Promise<void>>(),
}));

vi.mock('../accounts', () => ({ accounts: mockAccounts }));

import { People } from './People';

const OWNER: PersonRow = { id: 1, name: 'Alex', owner: true, joined: true };
const PENDING: PersonRow = { id: 2, name: 'Sam', owner: false, joined: false };
const JOINED: PersonRow = { id: 3, name: 'Pat', owner: false, joined: true };

function setClipboard(writeText: ((text: string) => Promise<void>) | undefined) {
  Object.defineProperty(navigator, 'clipboard', {
    value: writeText ? { writeText } : undefined,
    configurable: true,
    writable: true,
  });
}

describe('People', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAccounts.people.mockResolvedValue([OWNER, PENDING, JOINED]);
  });

  afterEach(() => {
    cleanup();
  });

  test('renders header, expected class names, and calls onBack', async () => {
    const user = userEvent.setup();
    const onBack = vi.fn();
    const { container } = render(<People onBack={onBack} />);

    await screen.findByText('Alex');
    expect(container.querySelector('main.people')).toBeTruthy();
    expect(container.querySelector('header.people-header')).toBeTruthy();
    expect(container.querySelector('form.people-add')).toBeTruthy();
    expect(container.querySelector('ul.people-list')).toBeTruthy();
    expect(container.querySelectorAll('li.person')).toHaveLength(3);
    expect(screen.getByRole('heading', { name: 'People' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Back to library' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  test('shows owner with no buttons, unjoined with status text, and buttons for non-owners', async () => {
    render(<People onBack={vi.fn()} />);
    await screen.findByText('Alex');

    const rows = screen.getAllByRole('listitem');
    const ownerRow = rows[0];
    expect(within(ownerRow).getByText('Alex')).toBeTruthy();
    expect(within(ownerRow).getByText('Owner')).toBeTruthy();
    expect(within(ownerRow).queryAllByRole('button')).toHaveLength(0);

    const pendingRow = rows[1];
    expect(within(pendingRow).getByText('Sam')).toBeTruthy();
    expect(within(pendingRow).getByText("Hasn't joined yet")).toBeTruthy();
    expect(within(pendingRow).getByRole('button', { name: 'New link' })).toBeTruthy();
    expect(within(pendingRow).getByRole('button', { name: 'Remove Sam' })).toBeTruthy();

    const joinedRow = rows[2];
    expect(within(joinedRow).getByText('Pat')).toBeTruthy();
    expect(within(joinedRow).queryByText('Owner')).toBeNull();
    expect(within(joinedRow).queryByText("Hasn't joined yet")).toBeNull();
    expect(within(joinedRow).getByRole('button', { name: 'New link' })).toBeTruthy();
    expect(within(joinedRow).getByRole('button', { name: 'Remove Pat' })).toBeTruthy();
  });

  test('adds a person, displays the link panel, and copies the link', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    setClipboard(writeText);

    const added: PersonRow = { id: 4, name: 'Taylor', owner: false, joined: false };
    mockAccounts.addPerson.mockResolvedValue({
      person: added,
      link: 'https://example.com/#/join/abc',
    });

    const { container } = render(<People onBack={vi.fn()} />);
    await screen.findByText('Alex');

    const nameInput = screen.getByLabelText('Name') as HTMLInputElement;
    await user.type(nameInput, '  Taylor  ');
    await user.click(screen.getByRole('button', { name: 'Add person' }));

    expect(mockAccounts.addPerson).toHaveBeenCalledWith('Taylor');
    expect(nameInput.value).toBe('');
    expect(await screen.findByText('Taylor')).toBeTruthy();

    const panel = screen.getByRole('status');
    expect(container.querySelector('.link-panel')).toBe(panel);
    expect(
      within(panel).getByText('Send this link to Taylor. It works once, for 7 days.'),
    ).toBeTruthy();
    const linkInput = within(panel).getByLabelText('Link') as HTMLInputElement;
    expect(linkInput.readOnly).toBe(true);
    expect(linkInput.value).toBe('https://example.com/#/join/abc');

    await user.click(within(panel).getByRole('button', { name: 'Copy' }));
    expect(writeText).toHaveBeenCalledWith('https://example.com/#/join/abc');
    expect(await within(panel).findByRole('button', { name: 'Copied' })).toBeTruthy();
  });

  test('selects the link input when copying fails or clipboard is unavailable', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn<(text: string) => Promise<void>>().mockRejectedValue(new Error('Denied'));
    setClipboard(writeText);

    mockAccounts.newLink.mockResolvedValue({ link: 'https://example.com/#/join/xyz' });

    render(<People onBack={vi.fn()} />);
    await screen.findByText('Sam');

    const samRow = screen.getAllByRole('listitem')[1];
    await user.click(within(samRow).getByRole('button', { name: 'New link' }));

    const panel = await screen.findByRole('status');
    const linkInput = within(panel).getByLabelText('Link') as HTMLInputElement;
    const selectSpy = vi.spyOn(linkInput, 'select');

    await user.click(within(panel).getByRole('button', { name: 'Copy' }));
    expect(writeText).toHaveBeenCalledWith('https://example.com/#/join/xyz');
    await waitFor(() => expect(selectSpy).toHaveBeenCalledTimes(1));
    expect(within(panel).getByRole('button', { name: 'Copy' })).toBeTruthy();
    expect(within(panel).queryByRole('button', { name: 'Copied' })).toBeNull();

    setClipboard(undefined);
    await user.click(within(panel).getByRole('button', { name: 'Copy' }));
    await waitFor(() => expect(selectSpy).toHaveBeenCalledTimes(2));
  });

  test('creates a new link immediately for someone who has not joined and resets Copied', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    setClipboard(writeText);

    mockAccounts.newLink
      .mockResolvedValueOnce({ link: 'https://example.com/#/join/one' })
      .mockResolvedValueOnce({ link: 'https://example.com/#/join/two' });

    render(<People onBack={vi.fn()} />);
    await screen.findByText('Sam');

    const samRow = screen.getAllByRole('listitem')[1];
    await user.click(within(samRow).getByRole('button', { name: 'New link' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mockAccounts.newLink).toHaveBeenCalledWith(2);

    const panel = await screen.findByRole('status');
    expect(
      within(panel).getByText('Send this link to Sam. It works once, for 7 days.'),
    ).toBeTruthy();
    await user.click(within(panel).getByRole('button', { name: 'Copy' }));
    expect(await within(panel).findByRole('button', { name: 'Copied' })).toBeTruthy();

    await user.click(within(samRow).getByRole('button', { name: 'New link' }));
    expect(mockAccounts.newLink).toHaveBeenCalledTimes(2);
    expect((within(panel).getByLabelText('Link') as HTMLInputElement).value).toBe(
      'https://example.com/#/join/two',
    );
    expect(within(panel).getByRole('button', { name: 'Copy' })).toBeTruthy();
  });

  test('confirms before making a new link for someone who has joined and supports Cancel and Escape', async () => {
    const user = userEvent.setup();
    mockAccounts.newLink.mockResolvedValue({ link: 'https://example.com/#/join/renew' });

    render(<People onBack={vi.fn()} />);
    await screen.findByText('Pat');

    const patRow = screen.getAllByRole('listitem')[2];
    const newLinkButton = within(patRow).getByRole('button', { name: 'New link' });
    await user.click(newLinkButton);

    const dialog = screen.getByRole('dialog');
    expect(dialog.className).toBe('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(
      within(dialog).getByText('Make a new link for Pat? This signs them out everywhere.'),
    ).toBeTruthy();
    const cancelButton = within(dialog).getByRole('button', { name: 'Cancel' });
    expect(document.activeElement).toBe(cancelButton);

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(newLinkButton);
    expect(mockAccounts.newLink).not.toHaveBeenCalled();

    await user.click(newLinkButton);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mockAccounts.newLink).not.toHaveBeenCalled();

    await user.click(newLinkButton);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Make link' }));
    expect(mockAccounts.newLink).toHaveBeenCalledWith(3);
    expect(screen.queryByRole('dialog')).toBeNull();

    const panel = await screen.findByRole('status');
    expect(
      within(panel).getByText('Send this link to Pat. It works once, for 7 days.'),
    ).toBeTruthy();
    expect((within(panel).getByLabelText('Link') as HTMLInputElement).value).toBe(
      'https://example.com/#/join/renew',
    );
  });

  test('confirms before removing a person, supports Cancel and Escape, and clears their link panel', async () => {
    const user = userEvent.setup();
    mockAccounts.newLink.mockResolvedValue({ link: 'https://example.com/#/join/sam' });
    mockAccounts.removePerson.mockResolvedValue(undefined);

    render(<People onBack={vi.fn()} />);
    await screen.findByText('Sam');

    const samRow = screen.getAllByRole('listitem')[1];
    await user.click(within(samRow).getByRole('button', { name: 'New link' }));
    expect(await screen.findByRole('status')).toBeTruthy();

    const removeButton = within(samRow).getByRole('button', { name: 'Remove Sam' });
    await user.click(removeButton);

    const dialog = screen.getByRole('dialog');
    expect(dialog.className).toBe('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(
      within(dialog).getByText(
        'Remove Sam? Their settings for every song will be deleted. Songs they added stay.',
      ),
    ).toBeTruthy();
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }));

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(removeButton);
    expect(mockAccounts.removePerson).not.toHaveBeenCalled();

    await user.click(removeButton);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mockAccounts.removePerson).not.toHaveBeenCalled();

    await user.click(removeButton);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }));
    expect(mockAccounts.removePerson).toHaveBeenCalledWith(2);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText('Sam')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });

  test('shows add error in alert and keeps the typed name', async () => {
    const user = userEvent.setup();
    mockAccounts.addPerson.mockRejectedValue(new Error('That name is already taken.'));

    render(<People onBack={vi.fn()} />);
    await screen.findByText('Alex');

    const nameInput = screen.getByLabelText('Name') as HTMLInputElement;
    await user.type(nameInput, 'Pat');
    await user.click(screen.getByRole('button', { name: 'Add person' }));

    expect((await screen.findByRole('alert')).textContent).toBe('That name is already taken.');
    expect(nameInput.value).toBe('Pat');
    expect(screen.queryByRole('status')).toBeNull();
  });

  test('shows errors from loading, newLink, and failed remove confirmation', async () => {
    const user = userEvent.setup();
    mockAccounts.people.mockRejectedValueOnce(new Error('Could not reach server.'));
    const first = render(<People onBack={vi.fn()} />);
    expect((await screen.findByRole('alert')).textContent).toBe('Could not reach server.');
    first.unmount();

    mockAccounts.people.mockResolvedValue([OWNER, PENDING, JOINED]);
    mockAccounts.newLink.mockRejectedValueOnce(new Error('Link failed.'));
    mockAccounts.removePerson.mockRejectedValueOnce(new Error('Remove failed.'));

    render(<People onBack={vi.fn()} />);
    await screen.findByText('Sam');

    await user.click(within(screen.getAllByRole('listitem')[1]).getByRole('button', { name: 'New link' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Link failed.');

    await user.click(within(screen.getAllByRole('listitem')[2]).getByRole('button', { name: 'Remove Pat' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Remove failed.');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('Pat')).toBeTruthy();
  });
});
