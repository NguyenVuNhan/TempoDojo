import { fireEvent, screen } from '@testing-library/react';
import type { KvRepository } from '@tempodojo/storage';

export function memoryKv(use?: unknown) {
  const rows = new Map<string, unknown>(use === undefined ? [] : [['speed-use', use]]);
  const kv = {
    rows,
    get: vi.fn(async (key: string) => rows.get(key)),
    set: vi.fn(async (key: string, value: unknown) => void rows.set(key, value)),
  };
  return kv as typeof kv & KvRepository;
}

/** One touch on the track, which is made 100 wide: a speed is at x = speed − 50. */
export function touch(type: 'down' | 'move' | 'up' | 'cancel', speed: number) {
  const rail = document.querySelector('.speed-rail') as HTMLElement;
  rail.getBoundingClientRect = () => ({ left: 0, width: 100 }) as DOMRect;
  const event = new MouseEvent(`pointer${type}`, { bubbles: true, cancelable: true, clientX: speed - 50, button: 0 });
  Object.defineProperties(event, { pointerId: { value: 1 }, pointerType: { value: 'touch' } });
  fireEvent(rail.parentElement as HTMLElement, event);
}

export const sheet = () => screen.getByRole('dialog', { name: 'Speed' });
export const big = () => sheet().querySelector('.speed-big output')?.textContent;
export const quickLabels = () =>
  [...screen.getByRole('group', { name: 'Quick speeds' }).querySelectorAll('button')].map((b) => b.textContent);
export const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
