// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { LoopBar, LoopTools } from './LoopTools';

afterEach(cleanup);

describe.each([
  ['phone', LoopTools],
  ['PC', LoopBar],
])('%s layout', (_name, Tools) => {
function setup(
  overrides: Partial<Parameters<typeof LoopTools>[0]> = {},
) {
  const props: Parameters<typeof LoopTools>[0] = {
    loop: { a: 83.456, b: 95.5 },
    snap: true,
    onSnap: vi.fn(),
    canUndo: true,
    onUndo: vi.fn(),
    onZoomIn: vi.fn(),
    onZoomOut: vi.fn(),
    onZoomLoop: vi.fn(),
    onWholeSong: vi.fn(),
    onStep: vi.fn(),
    onHere: vi.fn(),
    onType: vi.fn(),
    message: null,
    ...overrides,
  };
  const view = render(<Tools {...props} />);
  return { ...props, ...view };
}

test('each button label finds one button and calls its handler', () => {
  const props = setup();

  const cases: Array<[string, () => void]> = [
    ['Snap to beats', () => expect(props.onSnap).toHaveBeenCalledTimes(1)],
    ['Undo (Ctrl+Z)', () => expect(props.onUndo).toHaveBeenCalledTimes(1)],
    ['Zoom out (-)', () => expect(props.onZoomOut).toHaveBeenCalledTimes(1)],
    ['Zoom in (=)', () => expect(props.onZoomIn).toHaveBeenCalledTimes(1)],
    ['Zoom to loop', () => expect(props.onZoomLoop).toHaveBeenCalledTimes(1)],
    ['Whole song', () => expect(props.onWholeSong).toHaveBeenCalledTimes(1)],
    ['Start earlier', () => expect(props.onStep).toHaveBeenLastCalledWith('a', -1)],
    ['Start later', () => expect(props.onStep).toHaveBeenLastCalledWith('a', 1)],
    ['End earlier', () => expect(props.onStep).toHaveBeenLastCalledWith('b', -1)],
    ['End later', () => expect(props.onStep).toHaveBeenLastCalledWith('b', 1)],
    ['Start here (I)', () => expect(props.onHere).toHaveBeenLastCalledWith('a')],
    ['End here (O)', () => expect(props.onHere).toHaveBeenLastCalledWith('b')],
  ];

  for (const [label, check] of cases) {
    const btn = screen.getByRole('button', { name: label });
    fireEvent.click(btn);
    check();
  }
});

test('snap reflects aria-pressed and undo follows canUndo', () => {
  const { rerender } = setup({ snap: true, canUndo: true });
  expect(screen.getByRole('button', { name: 'Snap to beats' }).getAttribute('aria-pressed')).toBe('true');
  expect((screen.getByRole('button', { name: 'Undo (Ctrl+Z)' }) as HTMLButtonElement).disabled).toBe(false);

  rerender(
    <Tools
      loop={{ a: 10, b: 20 }}
      snap={false}
      onSnap={vi.fn()}
      canUndo={false}
      onUndo={vi.fn()}
      onZoomIn={vi.fn()}
      onZoomOut={vi.fn()}
      onZoomLoop={vi.fn()}
      onWholeSong={vi.fn()}
      onStep={vi.fn()}
      onHere={vi.fn()}
      onType={vi.fn()}
      message={null}
    />,
  );
  expect(screen.getByRole('button', { name: 'Snap to beats' }).getAttribute('aria-pressed')).toBe('false');
  expect((screen.getByRole('button', { name: 'Undo (Ctrl+Z)' }) as HTMLButtonElement).disabled).toBe(true);
});

test('with no loop, arrows, zoom to loop and fields are disabled, while start here and end here work', () => {
  const { onHere } = setup({ loop: null });

  for (const label of ['Zoom to loop', 'Start earlier', 'Start later', 'End earlier', 'End later']) {
    expect((screen.getByRole('button', { name: label }) as HTMLButtonElement).disabled).toBe(true);
  }
  for (const label of ['Start', 'End', 'Length']) {
    expect((screen.getByLabelText(label) as HTMLInputElement).disabled).toBe(true);
  }

  const startHere = screen.getByRole('button', { name: 'Start here (I)' }) as HTMLButtonElement;
  const endHere = screen.getByRole('button', { name: 'End here (O)' }) as HTMLButtonElement;
  expect(startHere.disabled).toBe(false);
  expect(endHere.disabled).toBe(false);

  fireEvent.click(startHere);
  fireEvent.click(endHere);
  expect(onHere).toHaveBeenNthCalledWith(1, 'a');
  expect(onHere).toHaveBeenNthCalledWith(2, 'b');
});

test('fields show 1:23.46 style, apply on Enter once and on blur', () => {
  const { onType } = setup({ loop: { a: 83.456, b: 95.5 } });
  const start = screen.getByLabelText('Start') as HTMLInputElement;
  const end = screen.getByLabelText('End') as HTMLInputElement;
  const length = screen.getByLabelText('Length') as HTMLInputElement;

  expect(start.value).toBe('1:23.46');
  expect(end.value).toBe('1:35.50');
  expect(length.value).toBe('0:12.04');

  fireEvent.change(start, { target: { value: '1:20.5' } });
  fireEvent.keyDown(start, { key: 'Enter' });
  expect(onType).toHaveBeenCalledTimes(1);
  expect(onType).toHaveBeenCalledWith('a', 80.5, true);

  fireEvent.blur(start);
  expect(onType).toHaveBeenCalledTimes(1);

  fireEvent.change(end, { target: { value: '1:40.00' } });
  fireEvent.blur(end);
  expect(onType).toHaveBeenCalledTimes(2);
  expect(onType).toHaveBeenLastCalledWith('b', 100, false);

  fireEvent.change(length, { target: { value: '5.5' } });
  fireEvent.blur(length);
  expect(onType).toHaveBeenCalledTimes(3);
  expect(onType).toHaveBeenLastCalledWith('length', 5.5, false);
});

test('invalid text, Escape and unchanged fields make no call and restore old value', () => {
  const { onType } = setup({ loop: { a: 83.456, b: 95.5 } });
  const start = screen.getByLabelText('Start') as HTMLInputElement;
  const end = screen.getByLabelText('End') as HTMLInputElement;

  fireEvent.change(start, { target: { value: 'abc' } });
  fireEvent.keyDown(start, { key: 'Enter' });
  expect(onType).not.toHaveBeenCalled();
  expect(start.value).toBe('1:23.46');

  fireEvent.change(end, { target: { value: '1:40' } });
  fireEvent.keyDown(end, { key: 'Escape' });
  expect(onType).not.toHaveBeenCalled();
  expect(end.value).toBe('1:35.50');

  fireEvent.focus(start);
  fireEvent.blur(start);
  expect(onType).not.toHaveBeenCalled();

  fireEvent.change(start, { target: { value: '1:23.46' } });
  fireEvent.blur(start);
  expect(onType).not.toHaveBeenCalled();
});

test('a loop change while typing does not overwrite the active field', () => {
  const props = setup({ loop: { a: 10, b: 20 } });
  const start = screen.getByLabelText('Start') as HTMLInputElement;
  const end = screen.getByLabelText('End') as HTMLInputElement;

  fireEvent.change(start, { target: { value: '0:12' } });
  props.rerender(
    <Tools
      {...props}
      loop={{ a: 15, b: 25 }}
    />,
  );

  expect(start.value).toBe('0:12');
  expect(end.value).toBe('0:25.00');
});

test('message lives in an always-present status element', () => {
  const props = setup({ message: null });
  const status = screen.getByRole('status');
  expect(status.textContent).toBe('');

  props.rerender(<Tools {...props} message="Playing from the start" />);
  expect(screen.getByRole('status').textContent).toBe('Playing from the start');
});

test('Enter and Escape leave the field, so the keys work again', () => {
  setup();
  for (const key of ['Enter', 'Escape']) {
    const start = screen.getByLabelText('Start');
    start.focus();
    fireEvent.keyDown(start, { key });
    expect(document.activeElement).not.toBe(start);
  }
});
});
