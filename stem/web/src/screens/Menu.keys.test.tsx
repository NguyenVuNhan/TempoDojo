// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { Menu } from './Menu';

afterEach(() => {
  cleanup();
});

describe('Menu keyboard behavior', () => {
  test('renders a decorative chevron while keeping the trigger accessible name exact', () => {
    const { container } = render(
      <Menu me={{ name: 'Alex', owner: true }} onPeople={vi.fn()} onSignOut={vi.fn()} />,
    );
    const trigger = screen.getByRole('button', { name: 'Alex' });
    const svg = container.querySelector('svg.menu-chevron');
    expect(svg).toBeTruthy();
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
    expect(trigger.contains(svg!)).toBe(true);
  });

  test.each(['{Enter}', ' ', '{ArrowDown}'])(
    'opening by keyboard with %s focuses the first item with tabIndex -1',
    async (key) => {
      const user = userEvent.setup();
      render(<Menu me={{ name: 'Alex', owner: true }} onPeople={vi.fn()} onSignOut={vi.fn()} />);

      const trigger = screen.getByRole('button', { name: 'Alex' });
      trigger.focus();
      await user.keyboard(key);

      const people = screen.getByRole('menuitem', { name: 'People' });
      const signOut = screen.getByRole('menuitem', { name: 'Sign out' });
      expect(people.getAttribute('tabindex')).toBe('-1');
      expect(signOut.getAttribute('tabindex')).toBe('-1');
      expect(document.activeElement).toBe(people);
    },
  );

  test('opening by pointer leaves focus on the trigger button', async () => {
    const user = userEvent.setup();
    render(<Menu me={{ name: 'Alex', owner: true }} onPeople={vi.fn()} onSignOut={vi.fn()} />);

    const trigger = screen.getByRole('button', { name: 'Alex' });
    await user.click(trigger);
    expect(screen.getByRole('menu')).toBeTruthy();
    expect(document.activeElement).toBe(trigger);
  });

  test('ArrowDown, ArrowUp wrap and Home/End jump', async () => {
    const user = userEvent.setup();
    render(<Menu me={{ name: 'Alex', owner: true }} onPeople={vi.fn()} onSignOut={vi.fn()} />);

    const trigger = screen.getByRole('button', { name: 'Alex' });
    trigger.focus();
    await user.keyboard('{ArrowDown}');

    const people = screen.getByRole('menuitem', { name: 'People' });
    const signOut = screen.getByRole('menuitem', { name: 'Sign out' });
    expect(document.activeElement).toBe(people);

    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(signOut);

    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(people);

    await user.keyboard('{ArrowUp}');
    expect(document.activeElement).toBe(signOut);

    await user.keyboard('{Home}');
    expect(document.activeElement).toBe(people);

    await user.keyboard('{End}');
    expect(document.activeElement).toBe(signOut);
  });

  test('Escape closes and returns focus to trigger; Tab closes and moves on', async () => {
    const user = userEvent.setup();
    render(
      <div>
        <Menu me={{ name: 'Alex', owner: true }} onPeople={vi.fn()} onSignOut={vi.fn()} />
        <button type="button">After</button>
      </div>,
    );

    const trigger = screen.getByRole('button', { name: 'Alex' });
    const after = screen.getByRole('button', { name: 'After' });
    trigger.focus();
    await user.keyboard('{Enter}');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'People' }));
    await user.tab();
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(after);
  });
});
