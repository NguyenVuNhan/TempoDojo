import { act, render, screen } from '@testing-library/react';
import { Sheet } from './Sheet';

class FakeView extends EventTarget {
  height = 800;
  offsetTop = 0;
  scale = 1;
  set(next: Partial<Pick<FakeView, 'height' | 'offsetTop' | 'scale'>>) {
    Object.assign(this, next);
    act(() => void this.dispatchEvent(new Event('resize')));
  }
}

const sheet = (props = {}) => (
  <Sheet open title="Rename song" onClose={vi.fn()} {...props}>
    <input aria-label="Name" />
  </Sheet>
);
const backdrop = () => document.querySelector<HTMLElement>('.sheet-backdrop');

describe('Sheet with an on-screen keyboard', () => {
  let view: FakeView;
  beforeEach(() => {
    view = new FakeView();
    vi.stubGlobal('visualViewport', view);
    vi.stubGlobal('innerHeight', 800);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('stays above the keyboard and goes back down after it', () => {
    render(sheet());
    expect(backdrop()?.hasAttribute('data-keyboard')).toBe(false);
    expect(backdrop()?.style.height).toBe('');

    view.set({ height: 460, offsetTop: 30 });
    expect(backdrop()?.hasAttribute('data-keyboard')).toBe(true);
    expect(backdrop()?.style.top).toBe('30px');
    expect(backdrop()?.style.height).toBe('460px');

    view.set({ height: 800, offsetTop: 0 });
    expect(backdrop()?.hasAttribute('data-keyboard')).toBe(false);
    expect(backdrop()?.style.height).toBe('');
  });

  it('fits when the keyboard is already open', () => {
    view.height = 460;
    render(sheet());
    expect(backdrop()?.style.height).toBe('460px');
  });

  it('keeps the field in view', () => {
    render(sheet());
    const field = screen.getByRole('textbox');
    field.scrollIntoView = vi.fn();
    act(() => field.focus());
    view.set({ height: 200 });
    expect(field.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
  });

  it('ignores browser bars and zooming', () => {
    render(sheet());
    view.set({ height: 740 });
    expect(backdrop()?.style.height).toBe('');
    view.set({ height: 400, scale: 2 });
    expect(backdrop()?.style.height).toBe('');
  });

  it('leaves a docked sheet and a browser without the interface alone', () => {
    const { unmount } = render(sheet({ docked: true }));
    view.set({ height: 400 });
    expect(screen.getByRole('dialog').getAttribute('style')).toBeNull();
    unmount();
    vi.stubGlobal('visualViewport', undefined);
    render(sheet());
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});
