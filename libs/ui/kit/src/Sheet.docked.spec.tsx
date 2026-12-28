import { fireEvent, render, screen, within } from '@testing-library/react';
import { Sheet } from './Sheet';

describe('Sheet (docked)', () => {
  it('renders nothing when closed', () => {
    render(
      <Sheet open={false} docked title="Sections" onClose={vi.fn()}>
        body
      </Sheet>,
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('has no backdrop, is not modal, and fills its container', () => {
    const { container } = render(
      <Sheet open docked title="Sections" onClose={vi.fn()}>
        body
      </Sheet>,
    );
    expect(container.querySelector('.sheet-backdrop')).toBeNull();
    const dialog = screen.getByRole('dialog', { name: 'Sections' });
    expect(dialog.getAttribute('aria-modal')).toBeNull();
    expect(dialog.classList.contains('sheet-docked')).toBe(true);
    expect(dialog.getAttribute('data-docked')).toBe('true');
    expect(document.activeElement).toBe(dialog);
  });

  it('leaves the page beside it usable and does not close on outside clicks', () => {
    const onClose = vi.fn();
    const onPlay = vi.fn();
    render(
      <>
        <button type="button" onClick={onPlay}>
          Play
        </button>
        <Sheet open docked title="Sections" onClose={onClose}>
          <p>inside</p>
        </Sheet>
      </>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    expect(onPlay).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('does not trap Tab inside the docked sheet', () => {
    render(
      <Sheet open docked title="Sections" onClose={vi.fn()}>
        <button type="button">Last</button>
      </Sheet>,
    );
    const dialog = screen.getByRole('dialog', { name: 'Sections' });
    const last = screen.getByRole('button', { name: 'Last' });
    last.focus();
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(document.activeElement).toBe(last);

    const done = screen.getByRole('button', { name: 'Done' });
    done.focus();
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(done);
  });

  it('closes on Done and Escape, returns focus to opener, and recovers lost focus', () => {
    const onClose = vi.fn();
    const page = (open: boolean, withButton = true) => (
      <>
        <button type="button">Open</button>
        <Sheet open={open} docked title="Sections" onClose={onClose}>
          {withButton && <button type="button">Remove</button>}
        </Sheet>
      </>
    );
    const { rerender } = render(page(false));
    const opener = screen.getByRole('button', { name: 'Open' });
    opener.focus();

    rerender(page(true, true));
    const dialog = screen.getByRole('dialog', { name: 'Sections' });
    expect(document.activeElement).toBe(dialog);

    screen.getByRole('button', { name: 'Remove' }).focus();
    rerender(page(true, false));
    expect(document.activeElement).toBe(dialog);

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);

    rerender(page(false));
    expect(document.activeElement).toBe(opener);
  });

  it('places optional header actions before Done and leaves head unchanged without them', () => {
    const { container, rerender } = render(
      <Sheet open docked title="Sections" onClose={vi.fn()}>
        body
      </Sheet>,
    );
    const head = container.querySelector('.sheet-head') as HTMLElement;
    expect(head.children).toHaveLength(2);

    rerender(
      <Sheet
        open
        docked
        title="Sections"
        onClose={vi.fn()}
        actions={<button type="button">Undo</button>}
      >
        body
      </Sheet>,
    );
    const buttons = within(head).getAllByRole('button');
    expect(buttons.map((b) => b.textContent)).toEqual(['Undo', 'Done']);
  });
});
