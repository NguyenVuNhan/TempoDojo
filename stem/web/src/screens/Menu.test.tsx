// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { Menu } from './Menu';

describe('Menu', () => {
  afterEach(() => {
    cleanup();
  });

  test('renders wrapper and trigger button with menu aria attributes', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <Menu me={{ name: 'Alex', owner: true }} onPeople={vi.fn()} onSignOut={vi.fn()} />,
    );

    expect(container.querySelector('.menu')).toBeTruthy();
    const trigger = screen.getByRole('button', { name: 'Alex' });
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('menu')).toBeNull();

    await user.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const menu = screen.getByRole('menu');
    expect(menu.className).toBe('menu-list');
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'People',
      'Sign out',
    ]);
  });

  test('has nothing to sign out of when the app has no sign-in', async () => {
    const user = userEvent.setup();
    render(<Menu me={{ name: 'Owner', owner: true, open: true }} onPeople={vi.fn()} onSignOut={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: 'Owner' }));
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['People']);
  });

  test('hides People for non-owners', async () => {
    const user = userEvent.setup();
    render(<Menu me={{ name: 'Pat', owner: false }} onPeople={vi.fn()} onSignOut={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: 'Pat' }));
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Sign out']);
    expect(screen.queryByRole('menuitem', { name: 'People' })).toBeNull();
  });

  test('closes and calls callback when choosing People or Sign out', async () => {
    const user = userEvent.setup();
    const onPeople = vi.fn();
    const onSignOut = vi.fn();
    render(<Menu me={{ name: 'Alex', owner: true }} onPeople={onPeople} onSignOut={onSignOut} />);

    const trigger = screen.getByRole('button', { name: 'Alex' });
    await user.click(trigger);
    await user.click(screen.getByRole('menuitem', { name: 'People' }));
    expect(onPeople).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');

    await user.click(trigger);
    await user.click(screen.getByRole('menuitem', { name: 'Sign out' }));
    expect(onSignOut).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  test('closes on Escape and returns focus to the trigger button', async () => {
    const user = userEvent.setup();
    render(<Menu me={{ name: 'Alex', owner: true }} onPeople={vi.fn()} onSignOut={vi.fn()} />);

    const trigger = screen.getByRole('button', { name: 'Alex' });
    await user.click(trigger);
    const peopleItem = screen.getByRole('menuitem', { name: 'People' });
    peopleItem.focus();
    expect(document.activeElement).toBe(peopleItem);

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
  });

  test('closes when pressing outside or toggling the trigger button', async () => {
    const user = userEvent.setup();
    render(
      <div>
        <button type="button">Outside</button>
        <Menu me={{ name: 'Alex', owner: true }} onPeople={vi.fn()} onSignOut={vi.fn()} />
      </div>,
    );

    const trigger = screen.getByRole('button', { name: 'Alex' });
    await user.click(trigger);
    expect(screen.getByRole('menu')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Outside' }));
    expect(screen.queryByRole('menu')).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');

    await user.click(trigger);
    expect(screen.getByRole('menu')).toBeTruthy();
    await user.click(trigger);
    expect(screen.queryByRole('menu')).toBeNull();
  });
});
