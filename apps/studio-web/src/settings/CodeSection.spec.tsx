import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StemError } from '@tempodojo/stem-player';
import { fakeStem } from '../stem/test-utils';
import { CodeSection, CodeSheet } from './CodeSection';

describe('CodeSection', () => {
  it('shows off state without mentioning STEM', () => {
    const stem = fakeStem({ access: { kind: 'off' } });
    const { container } = render(<CodeSection stem={stem} />);

    expect(screen.getByRole('heading', { name: 'Activation code' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Enter a code' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Turn off on this device' })).toBeNull();
    expect(container.textContent).not.toContain('STEM');
  });

  it('shows active state with name and both buttons without mentioning STEM', () => {
    const stem = fakeStem({ access: { kind: 'on', name: 'Max' } });
    const { container } = render(<CodeSection stem={stem} />);

    expect(screen.getByRole('heading', { name: 'Activation code' })).toBeTruthy();
    expect(screen.getByText('Active for Max.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Enter a code' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Turn off on this device' })).toBeTruthy();
    expect(container.textContent).not.toContain('STEM');
  });

  it('shows signed-out state without mentioning STEM', () => {
    const stem = fakeStem({ access: { kind: 'signed-out' } });
    const { container } = render(<CodeSection stem={stem} />);

    expect(screen.getByRole('heading', { name: 'Activation code' })).toBeTruthy();
    expect(screen.getByText('This device is no longer active.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Enter a code' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Turn off on this device' })).toBeNull();
    expect(container.textContent).not.toContain('STEM');
  });

  it('asks before turning off and does nothing when declined', () => {
    const stem = fakeStem({ access: { kind: 'on', name: 'Max' } });
    const confirm = vi.fn(() => false);
    render(<CodeSection stem={stem} confirm={confirm} />);

    fireEvent.click(screen.getByRole('button', { name: 'Turn off on this device' }));

    expect(confirm).toHaveBeenCalledWith(
      'Turn this off on this device? You need the code to turn it on again.',
    );
    expect(stem.turnOff).not.toHaveBeenCalled();
  });

  it('calls turnOff when confirmed', async () => {
    const stem = fakeStem({ access: { kind: 'on', name: 'Max' } });
    const confirm = vi.fn(() => true);
    render(<CodeSection stem={stem} confirm={confirm} />);

    fireEvent.click(screen.getByRole('button', { name: 'Turn off on this device' }));

    await waitFor(() => expect(stem.turnOff).toHaveBeenCalledTimes(1));
  });

  it('leaves the device active with the unreachable message when turnOff fails', async () => {
    const stem = fakeStem({
      access: { kind: 'on', name: 'Max' },
      turnOff: vi.fn().mockRejectedValue(new StemError('away', 'Down')),
    });
    const confirm = vi.fn(() => true);
    render(<CodeSection stem={stem} confirm={confirm} />);

    fireEvent.click(screen.getByRole('button', { name: 'Turn off on this device' }));

    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      "STEM can't be reached right now. Try again in a minute.",
    );
    expect(screen.getByText('Active for Max.')).toBeTruthy();
  });

  it('shows STEM message when turnOff is refused', async () => {
    const stem = fakeStem({
      access: { kind: 'on', name: 'Max' },
      turnOff: vi.fn().mockRejectedValue(new StemError('refused', 'Cannot deactivate now.')),
    });
    const confirm = vi.fn(() => true);
    render(<CodeSection stem={stem} confirm={confirm} />);

    fireEvent.click(screen.getByRole('button', { name: 'Turn off on this device' }));

    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Cannot deactivate now.');
    expect(screen.getByText('Active for Max.')).toBeTruthy();
  });

  it('opens the code sheet from Enter a code', () => {
    const stem = fakeStem({ access: { kind: 'off' } });
    render(<CodeSection stem={stem} />);

    fireEvent.click(screen.getByRole('button', { name: 'Enter a code' }));

    expect(screen.getByRole('dialog', { name: 'Activation code' })).toBeTruthy();
  });
});

describe('CodeSheet', () => {
  it('renders sheet title, note, input attributes, and buttons', () => {
    const stem = fakeStem({ access: { kind: 'off' } });
    render(<CodeSheet open stem={stem} onClose={vi.fn()} />);

    expect(screen.getByRole('dialog', { name: 'Activation code' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
    expect(
      screen.getByText(
        'The person who gave you this code can see which songs you split and how often you play them.',
      ),
    ).toBeTruthy();

    const input = screen.getByLabelText('Code') as HTMLInputElement;
    expect(input.getAttribute('autocapitalize')).toBe('characters');
    expect(input.getAttribute('autocomplete')).toBe('off');
    expect(input.getAttribute('spellcheck')).toBe('false');
    expect(screen.getByRole('button', { name: 'Activate' })).toBeTruthy();
  });

  it('shows an error and focuses the input when nothing is typed', async () => {
    const stem = fakeStem({ access: { kind: 'off' } });
    render(<CodeSheet open stem={stem} onClose={vi.fn()} />);

    const input = screen.getByLabelText('Code') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Activate' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Type the code you were given.');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toBe(alert.id);
    expect(document.activeElement).toBe(input);
    expect(stem.activate).not.toHaveBeenCalled();
  });

  it('shows STEM message and keeps the typed text on a refused code', async () => {
    const stem = fakeStem({
      access: { kind: 'off' },
      activate: vi.fn().mockRejectedValue(new StemError('refused', 'That code is not valid.')),
    });
    render(<CodeSheet open stem={stem} onClose={vi.fn()} />);

    const input = screen.getByLabelText('Code') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'WRONG-123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Activate' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('That code is not valid.');
    expect(input.value).toBe('WRONG-123');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toBe(alert.id);
    expect(document.activeElement).toBe(input);
  });

  it('shows the unreachable message on non-refused errors and keeps typed text', async () => {
    const stem = fakeStem({
      access: { kind: 'off' },
      activate: vi.fn().mockRejectedValue(new StemError('away', 'Down')),
    });
    render(<CodeSheet open stem={stem} onClose={vi.fn()} />);

    const input = screen.getByLabelText('Code') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'ABCD-5678' } });
    fireEvent.click(screen.getByRole('button', { name: 'Activate' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe("STEM can't be reached right now. Try again in a minute.");
    expect(input.value).toBe('ABCD-5678');
    expect(document.activeElement).toBe(input);
  });

  it('disables Activate while running and calls onDone and onClose on success', async () => {
    let finish!: () => void;
    const stem = fakeStem({
      access: { kind: 'off' },
      activate: vi.fn(() => new Promise<void>((r) => { finish = r; })),
    });
    const onClose = vi.fn();
    const onDone = vi.fn();
    render(<CodeSheet open stem={stem} onClose={onClose} onDone={onDone} />);

    const input = screen.getByLabelText('Code') as HTMLInputElement;
    const button = screen.getByRole('button', { name: 'Activate' }) as HTMLButtonElement;
    fireEvent.change(input, { target: { value: 'GOOD-9999' } });
    fireEvent.click(button);

    expect(button.disabled).toBe(true);
    expect(stem.activate).toHaveBeenCalledWith('GOOD-9999');

    finish();
    await waitFor(() => {
      expect(onDone).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });
});
