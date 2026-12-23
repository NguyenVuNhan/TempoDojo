import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { NumberField } from './NumberField';

const setup = (value = 60) => {
  const onCommit = vi.fn();
  function Harness() {
    const [v, setV] = useState(value);
    return (
      <NumberField
        value={v}
        min={25}
        max={200}
        onCommit={(n) => {
          onCommit(n);
          setV(n);
        }}
      />
    );
  }
  render(<Harness />);
  const input = screen.getByRole('spinbutton') as HTMLInputElement;
  const type = (v: string) => fireEvent.change(input, { target: { value: v } });
  return { onCommit, input, type };
};

describe('NumberField', () => {
  it('lets 80 be typed one digit at a time', () => {
    const { onCommit, input, type } = setup();
    type('');
    expect(input.value).toBe('');
    type('8');
    expect(input.value).toBe('8');
    expect(onCommit).not.toHaveBeenCalled();
    type('80');
    expect(onCommit.mock.calls).toEqual([[80]]);
  });

  it('puts an out-of-range number right on leaving the field', () => {
    const { onCommit, input, type } = setup();
    type('900');
    fireEvent.blur(input);
    expect(onCommit.mock.calls).toEqual([[200]]);
    expect(input.value).toBe('200');
  });

  it('an emptied field goes back to its value', () => {
    const { onCommit, input, type } = setup();
    type('');
    fireEvent.blur(input);
    expect(input.value).toBe('60');
    expect(onCommit).not.toHaveBeenCalled();
  });
});
