// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Me } from '../session';

const mockAccounts = vi.hoisted(() => ({
  signIn: vi.fn<(name: string, password: string) => Promise<Me>>(),
  setup: vi.fn<(code: string, name: string, password: string) => Promise<Me>>(),
}));

vi.mock('../accounts', () => ({ accounts: mockAccounts }));

import { SignIn } from './SignIn';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('SignIn', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  test('renders sign-in form with expected fields, classes, autocomplete, and prefilled name', () => {
    const { container } = render(<SignIn needsSetup={false} name="Alice" onDone={vi.fn()} />);

    expect(container.querySelector('main.door')).not.toBeNull();
    expect(container.querySelector('form.door-form')).not.toBeNull();
    expect(container.querySelectorAll('label.field')).toHaveLength(2);
    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeTruthy();
    expect(screen.queryByLabelText('Setup code')).toBeNull();
    expect(screen.queryByText("The code is in the app's log on the NAS.")).toBeNull();

    const nameInput = screen.getByLabelText('Name') as HTMLInputElement;
    const passwordInput = screen.getByLabelText('Password') as HTMLInputElement;
    expect(nameInput.value).toBe('Alice');
    expect(nameInput.getAttribute('autocomplete')).toBe('username');
    expect(passwordInput.getAttribute('autocomplete')).toBe('current-password');

    const submit = screen.getByRole('button', { name: 'Sign in' });
    expect(submit.classList.contains('primary')).toBe(true);
  });

  test('submits sign-in, disables button while waiting, and calls onDone', async () => {
    const user = userEvent.setup();
    const onDone = vi.fn();
    const pending = deferred<Me>();
    mockAccounts.signIn.mockReturnValue(pending.promise);

    render(<SignIn needsSetup={false} onDone={onDone} />);
    await user.type(screen.getByLabelText('Name'), 'Alice');
    await user.type(screen.getByLabelText('Password'), 'correct-horse');
    const button = screen.getByRole('button', { name: 'Sign in' }) as HTMLButtonElement;
    await user.click(button);

    expect(mockAccounts.signIn).toHaveBeenCalledWith('Alice', 'correct-horse');
    expect(button.disabled).toBe(true);

    const me = { name: 'Alice', owner: false };
    await act(async () => {
      pending.resolve(me);
      await pending.promise;
    });

    expect(onDone).toHaveBeenCalledWith(me);
    expect(button.disabled).toBe(false);
  });

  test('shows sign-in error in role="alert" and re-enables button', async () => {
    const user = userEvent.setup();
    const onDone = vi.fn();
    mockAccounts.signIn.mockRejectedValue(new Error("That name and password don't match."));

    render(<SignIn needsSetup={false} onDone={onDone} />);
    await user.type(screen.getByLabelText('Name'), 'Alice');
    await user.type(screen.getByLabelText('Password'), 'wrong');
    const button = screen.getByRole('button', { name: 'Sign in' }) as HTMLButtonElement;
    await user.click(button);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe("That name and password don't match.");
    expect(button.disabled).toBe(false);
    expect(onDone).not.toHaveBeenCalled();
  });

  test('renders setup mode with setup code first, hint, new-password autocomplete, and submits setup', async () => {
    const user = userEvent.setup();
    const onDone = vi.fn();
    const pending = deferred<Me>();
    mockAccounts.setup.mockReturnValue(pending.promise);

    const { container } = render(<SignIn needsSetup={true} onDone={onDone} />);

    expect(container.querySelector('main.door')).not.toBeNull();
    expect(container.querySelector('form.door-form')).not.toBeNull();
    expect(screen.getByRole('heading', { name: 'Set up the app' })).toBeTruthy();
    expect(screen.getByText("The code is in the app's log on the NAS.")).toBeTruthy();

    const labels = [...container.querySelectorAll('label.field > span')].map((el) => el.textContent);
    expect(labels).toEqual(['Setup code', 'Name', 'Password']);

    const nameInput = screen.getByLabelText('Name');
    const passwordInput = screen.getByLabelText('Password');
    expect(nameInput.getAttribute('autocomplete')).toBe('username');
    expect(passwordInput.getAttribute('autocomplete')).toBe('new-password');

    await user.type(screen.getByLabelText('Setup code'), 'code-123');
    await user.type(nameInput, 'Owner');
    await user.type(passwordInput, 'very-long-password');
    const button = screen.getByRole('button', { name: 'Create owner account' }) as HTMLButtonElement;
    expect(button.classList.contains('primary')).toBe(true);
    await user.click(button);

    expect(mockAccounts.setup).toHaveBeenCalledWith('code-123', 'Owner', 'very-long-password');
    expect(button.disabled).toBe(true);

    const owner = { name: 'Owner', owner: true };
    await act(async () => {
      pending.resolve(owner);
      await pending.promise;
    });

    expect(onDone).toHaveBeenCalledWith(owner);
  });

  test('shows setup error in role="alert"', async () => {
    const user = userEvent.setup();
    mockAccounts.setup.mockRejectedValue(new Error('Wrong setup code.'));

    render(<SignIn needsSetup={true} onDone={vi.fn()} />);
    await user.type(screen.getByLabelText('Setup code'), 'bad');
    await user.type(screen.getByLabelText('Name'), 'Owner');
    await user.type(screen.getByLabelText('Password'), 'very-long-password');
    await user.click(screen.getByRole('button', { name: 'Create owner account' }));

    expect((await screen.findByRole('alert')).textContent).toBe('Wrong setup code.');
  });
});
