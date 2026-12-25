// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Me } from '../session';

const mockAccounts = vi.hoisted(() => ({
  checkLink: vi.fn<(secret: string) => Promise<{ name: string }>>(),
  join: vi.fn<(secret: string, password: string) => Promise<Me>>(),
}));

vi.mock('../accounts', async (original) => ({ ...(await original<typeof import('../accounts')>()), accounts: mockAccounts }));

import { Refused } from '../accounts';
import { Join } from './Join';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('Join', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.history.replaceState(null, '', '/app/#/join/secret-123');
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  test('removes secret from address bar on mount and renders form after checkLink succeeds', async () => {
    const replaceSpy = vi.spyOn(history, 'replaceState');
    mockAccounts.checkLink.mockResolvedValue({ name: 'Sam' });

    const { container } = render(<Join secret="secret-123" onDone={vi.fn()} />);

    expect(replaceSpy).toHaveBeenCalledWith(null, '', location.pathname);
    expect(window.location.hash).toBe('');
    expect(mockAccounts.checkLink).toHaveBeenCalledWith('secret-123');

    expect(await screen.findByRole('heading', { name: 'Welcome, Sam' })).toBeTruthy();
    expect(screen.getByText('Choose a password. Use at least 10 characters.')).toBeTruthy();
    expect(container.querySelector('main.door')).not.toBeNull();
    expect(container.querySelector('form.door-form')).not.toBeNull();
    expect(container.querySelectorAll('label.field')).toHaveLength(1);

    const passwordInput = screen.getByLabelText('Password');
    expect(passwordInput.getAttribute('autocomplete')).toBe('new-password');

    const button = screen.getByRole('button', { name: 'Start' });
    expect(button.classList.contains('primary')).toBe(true);
  });

  test('shows invalid link message and no form when checkLink fails', async () => {
    mockAccounts.checkLink.mockRejectedValue(new Refused('expired', 404));

    const { container } = render(<Join secret="old-secret" onDone={vi.fn()} />);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(
      'This link has expired or was already used. Ask for a new one.',
    );
    expect(container.querySelector('form')).toBeNull();
    expect(screen.queryByLabelText('Password')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Start' })).toBeNull();
  });

  test('rejects passwords shorter than 10 characters without calling the server', async () => {
    const user = userEvent.setup();
    mockAccounts.checkLink.mockResolvedValue({ name: 'Sam' });

    render(<Join secret="secret-123" onDone={vi.fn()} />);
    await screen.findByRole('heading', { name: 'Welcome, Sam' });

    await user.type(screen.getByLabelText('Password'), '123456789');
    await user.click(screen.getByRole('button', { name: 'Start' }));

    expect((await screen.findByRole('alert')).textContent).toBe('Use at least 10 characters.');
    expect(mockAccounts.join).not.toHaveBeenCalled();
  });

  test('calls join with secret and valid password, disables button while waiting, and calls onDone', async () => {
    const user = userEvent.setup();
    const onDone = vi.fn();
    const pending = deferred<Me>();
    mockAccounts.checkLink.mockResolvedValue({ name: 'Sam' });
    mockAccounts.join.mockReturnValue(pending.promise);

    render(<Join secret="secret-123" onDone={onDone} />);
    await screen.findByRole('heading', { name: 'Welcome, Sam' });

    await user.type(screen.getByLabelText('Password'), '1234567890');
    const button = screen.getByRole('button', { name: 'Start' }) as HTMLButtonElement;
    await user.click(button);

    expect(mockAccounts.join).toHaveBeenCalledWith('secret-123', '1234567890');
    expect(button.disabled).toBe(true);

    const me = { name: 'Sam', owner: false };
    await act(async () => {
      pending.resolve(me);
      await pending.promise;
    });

    expect(onDone).toHaveBeenCalledWith(me);
    expect(button.disabled).toBe(false);
  });

  test('shows server error in role="alert" when join fails', async () => {
    const user = userEvent.setup();
    mockAccounts.checkLink.mockResolvedValue({ name: 'Sam' });
    mockAccounts.join.mockRejectedValue(new Error('This link has expired.'));

    render(<Join secret="secret-123" onDone={vi.fn()} />);
    await screen.findByRole('heading', { name: 'Welcome, Sam' });

    await user.type(screen.getByLabelText('Password'), '1234567890');
    const button = screen.getByRole('button', { name: 'Start' }) as HTMLButtonElement;
    await user.click(button);

    expect((await screen.findByRole('alert')).textContent).toBe('This link has expired.');
    expect(button.disabled).toBe(false);
  });
});

test('a bad connection can be tried again without losing the link', async () => {
  mockAccounts.checkLink
    .mockReset()
    .mockRejectedValueOnce(new Error("Can't reach the app. Check your connection."))
    .mockResolvedValueOnce({ name: 'Max' });
  render(<Join secret="s" onDone={vi.fn()} />);
  expect((await screen.findByRole('alert')).textContent).toBe("Can't reach the app. Check your connection.");
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByRole('heading', { name: 'Welcome, Max' })).toBeTruthy();
});
