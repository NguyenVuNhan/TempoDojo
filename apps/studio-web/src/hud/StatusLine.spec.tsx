import { render, screen } from '@testing-library/react';
import { StatusLine } from './StatusLine';

const withBattery = (getBattery: unknown) =>
  Object.defineProperty(navigator, 'getBattery', { value: getBattery, configurable: true });

describe('StatusLine battery', () => {
  afterEach(() => withBattery(undefined));

  it('shows the real level', async () => {
    withBattery(async () => Object.assign(new EventTarget(), { level: 0.42 }));
    render(<StatusLine />);
    expect(await screen.findByText('Battery 42%')).toBeTruthy();
  });

  it('shows no battery when the browser does not report one', async () => {
    withBattery(undefined);
    const { container } = render(<StatusLine />);
    expect(container.textContent).toBe('');
  });

  it('shows no battery when reading it fails', async () => {
    withBattery(() => Promise.reject(new Error('denied')));
    render(<StatusLine />);
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByText(/Battery/)).toBeNull();
  });
});
