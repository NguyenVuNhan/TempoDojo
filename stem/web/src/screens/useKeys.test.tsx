// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { isTextField, useKeys } from './useKeys';

afterEach(cleanup);

function KeysHost({ keys }: { keys: Parameters<typeof useKeys>[0] }) {
  useKeys(keys);
  return (
    <div>
      <input type="text" aria-label="text" />
      <input type="range" aria-label="range" />
      <input type="checkbox" aria-label="checkbox" />
      <textarea aria-label="textarea" />
      <select aria-label="select">
        <option>One</option>
      </select>
      <button type="button">Btn</button>
      <div aria-label="editable" contentEditable />
    </div>
  );
}

function press(target: EventTarget, init: KeyboardEventInit) {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

test('all supported keys call their handlers and prevent default', () => {
  const keys = {
    space: vi.fn(),
    i: vi.fn(),
    o: vi.fn(),
    l: vi.fn(),
    t: vi.fn(),
    zoomIn: vi.fn(),
    zoomOut: vi.fn(),
    home: vi.fn(),
    undo: vi.fn(),
  };
  render(<KeysHost keys={keys} />);

  const cases: Array<[KeyboardEventInit, keyof typeof keys]> = [
    [{ key: ' ', code: 'Space' }, 'space'],
    [{ key: 'i' }, 'i'],
    [{ key: 'I' }, 'i'],
    [{ key: 'o' }, 'o'],
    [{ key: 'O' }, 'o'],
    [{ key: 'l' }, 'l'],
    [{ key: 'L' }, 'l'],
    [{ key: 't' }, 't'],
    [{ key: 'T' }, 't'],
    [{ key: '=' }, 'zoomIn'],
    [{ key: '+' }, 'zoomIn'],
    [{ key: '-' }, 'zoomOut'],
    [{ key: 'Home' }, 'home'],
    [{ key: 'z', ctrlKey: true }, 'undo'],
    [{ key: 'Z', metaKey: true }, 'undo'],
  ];

  for (const [init, name] of cases) {
    const before = keys[name].mock.calls.length;
    const event = press(window, init);
    expect(keys[name]).toHaveBeenCalledTimes(before + 1);
    expect(event.defaultPrevented).toBe(true);
  }
});

test('repeats are ignored except for zoom keys', () => {
  const keys = {
    space: vi.fn(),
    i: vi.fn(),
    home: vi.fn(),
    undo: vi.fn(),
    zoomIn: vi.fn(),
    zoomOut: vi.fn(),
  };
  render(<KeysHost keys={keys} />);

  for (const init of [
    { key: ' ', code: 'Space', repeat: true },
    { key: 'i', repeat: true },
    { key: 'Home', repeat: true },
    { key: 'z', ctrlKey: true, repeat: true },
  ]) {
    const event = press(window, init);
    expect(event.defaultPrevented).toBe(false);
  }
  expect(keys.space).not.toHaveBeenCalled();
  expect(keys.i).not.toHaveBeenCalled();
  expect(keys.home).not.toHaveBeenCalled();
  expect(keys.undo).not.toHaveBeenCalled();

  for (const init of [
    { key: '=', repeat: true },
    { key: '+', repeat: true },
    { key: '-', repeat: true },
  ]) {
    const event = press(window, init);
    expect(event.defaultPrevented).toBe(true);
  }
  expect(keys.zoomIn).toHaveBeenCalledTimes(2);
  expect(keys.zoomOut).toHaveBeenCalledTimes(1);
});

test('keys in text fields are ignored, and isTextField distinguishes controls', () => {
  const keys = { space: vi.fn(), i: vi.fn(), undo: vi.fn() };
  const { getByLabelText, getByRole } = render(<KeysHost keys={keys} />);

  const text = getByLabelText('text');
  const textarea = getByLabelText('textarea');
  const select = getByLabelText('select');
  const editable = getByLabelText('editable');
  Object.defineProperty(editable, 'isContentEditable', { value: true });

  for (const el of [text, textarea, select, editable]) {
    expect(isTextField(el)).toBe(true);
    expect(press(el, { key: 'i' }).defaultPrevented).toBe(false);
    expect(press(el, { key: ' ', code: 'Space' }).defaultPrevented).toBe(false);
    expect(press(el, { key: 'z', ctrlKey: true }).defaultPrevented).toBe(false);
  }
  expect(keys.i).not.toHaveBeenCalled();
  expect(keys.space).not.toHaveBeenCalled();
  expect(keys.undo).not.toHaveBeenCalled();

  const range = getByLabelText('range');
  const checkbox = getByLabelText('checkbox');
  const button = getByRole('button', { name: 'Btn' });
  expect(isTextField(range)).toBe(false);
  expect(isTextField(checkbox)).toBe(false);
  expect(isTextField(button)).toBe(false);

  fireEvent.keyDown(range, { key: 'i' });
  expect(keys.i).toHaveBeenCalledTimes(1);
});

test('modified keys, Shift+Space, and keys without handlers are ignored', () => {
  const keys = { space: vi.fn(), i: vi.fn(), undo: vi.fn() };
  render(<KeysHost keys={keys} />);

  const ignored: KeyboardEventInit[] = [
    { key: 'i', ctrlKey: true },
    { key: 'i', altKey: true },
    { key: 'i', metaKey: true },
    { key: 'z', ctrlKey: true, shiftKey: true },
    { key: 'z', metaKey: true, shiftKey: true },
    { key: ' ', code: 'Space', shiftKey: true },
    { key: 'o' },
    { key: '=' },
    { key: 'k' },
  ];

  for (const init of ignored) {
    const event = press(window, init);
    expect(event.defaultPrevented).toBe(false);
  }
  expect(keys.space).not.toHaveBeenCalled();
  expect(keys.i).not.toHaveBeenCalled();
  expect(keys.undo).not.toHaveBeenCalled();
});

test('Home on a slider is left to the slider', () => {
  const keys = { home: vi.fn() };
  const { getByLabelText } = render(<KeysHost keys={keys} />);
  expect(press(getByLabelText('range'), { key: 'Home' }).defaultPrevented).toBe(false);
  expect(keys.home).not.toHaveBeenCalled();
});
