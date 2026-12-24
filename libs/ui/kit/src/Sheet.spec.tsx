import { fireEvent, render, screen } from '@testing-library/react';
import { Sheet } from './Sheet';

describe('Sheet', () => {
  it('renders nothing when closed', () => {
    render(
      <Sheet open={false} title="Presets" onClose={vi.fn()}>
        body
      </Sheet>,
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('is a modal dialog named by its title, focused on open', () => {
    render(
      <Sheet open title="Presets" onClose={vi.fn()}>
        body
      </Sheet>,
    );
    const dialog = screen.getByRole('dialog', { name: 'Presets' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(document.activeElement).toBe(dialog);
  });

  it('closes on Done, Escape and the backdrop, but not on clicks inside', () => {
    const onClose = vi.fn();
    const { container } = render(
      <Sheet open title="Presets" onClose={onClose}>
        <p>inside</p>
      </Sheet>,
    );
    fireEvent.click(screen.getByText('inside'));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    fireEvent.click(container.querySelector('.sheet-backdrop') as Element);
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it('keeps Tab inside and gives focus back to its opener', () => {
    const page = (open: boolean) => (
      <>
        <button type="button">Open</button>
        <Sheet open={open} title="Presets" onClose={vi.fn()}>
          <button type="button">Last</button>
        </Sheet>
      </>
    );
    const { rerender } = render(page(false));
    const opener = screen.getByRole('button', { name: 'Open' });
    opener.focus();
    rerender(page(true));
    const dialog = screen.getByRole('dialog');
    screen.getByRole('button', { name: 'Last' }).focus();
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Done' }));
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Last' }));
    rerender(page(false));
    expect(document.activeElement).toBe(opener);
  });

  it('keeps the focus when the focused control goes away', () => {
    const sheet = (withButton: boolean) => (
      <Sheet open title="Presets" onClose={vi.fn()}>
        {withButton && <button type="button">Delete</button>}
      </Sheet>
    );
    const { rerender } = render(sheet(true));
    screen.getByRole('button', { name: 'Delete' }).focus();
    rerender(sheet(false));
    expect(document.activeElement).toBe(screen.getByRole('dialog', { name: 'Presets' }));
  });
});
