import { act, fireEvent, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FillSection } from './FillSections';
import { CHOICE_WAIT_MS, type LoopSnapshot } from './section-choice';
import { useSectionChoice } from './useSectionChoice';

const rows: FillSection[] = [
  { id: 'found-1', title: 'Intro', start: 0, end: 14, own: false },
  { id: 'found-2', title: 'Verse 1', start: 14, end: 38, own: false },
  { id: 'found-3', title: 'Chorus 1', start: 38, end: 74, own: false },
];

describe('useSectionChoice (Test 2: 4 s timer, reset, keyboard, pointer-down, list change)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('ends the choice after 4 s and restarts the 4 s clock on resetTimer (scroll / mouse move)', () => {
    vi.useFakeTimers();
    const onApplyLoop = vi.fn();
    const onChoiceEnd = vi.fn();
    const { result } = renderHook(() =>
      useSectionChoice({
        rows,
        loop: null,
        getPlayhead: () => 0,
        onApplyLoop,
        onChoiceEnd,
      }),
    );

    act(() => result.current.tapSection(rows[1]));
    expect(result.current.choice?.first.id).toBe('found-2');
    expect(onChoiceEnd).not.toHaveBeenCalled();

    // Advance 3 s, then resetTimer (e.g. scrolling the list).
    act(() => vi.advanceTimersByTime(3000));
    expect(result.current.choice).not.toBeNull();
    act(() => result.current.resetTimer());

    // 3 s later (6 s total) it is still open because the timer restarted.
    act(() => vi.advanceTimersByTime(3000));
    expect(result.current.choice).not.toBeNull();

    // 1 s later (4 s since reset) it ends.
    act(() => vi.advanceTimersByTime(1000));
    expect(result.current.choice).toBeNull();
    expect(onChoiceEnd).toHaveBeenCalledTimes(1);
  });

  it('has no 4 s clock when driven by keyboard (byKey: true)', () => {
    vi.useFakeTimers();
    const onChoiceEnd = vi.fn();
    const { result } = renderHook(() =>
      useSectionChoice({
        rows,
        loop: null,
        getPlayhead: () => 0,
        onApplyLoop: vi.fn(),
        onChoiceEnd,
      }),
    );

    act(() => result.current.tapSection(rows[1], { byKey: true }));
    act(() => vi.advanceTimersByTime(20_000));
    expect(result.current.choice).not.toBeNull();
    expect(onChoiceEnd).not.toHaveBeenCalled();

    act(() => result.current.endChoice(true));
    expect(result.current.choice).toBeNull();
    expect(onChoiceEnd).toHaveBeenCalledWith(true);
  });

  it('does not end the choice while a finger is down, then ends once lifted', () => {
    vi.useFakeTimers();
    const onChoiceEnd = vi.fn();
    const { result } = renderHook(() =>
      useSectionChoice({
        rows,
        loop: null,
        getPlayhead: () => 0,
        onApplyLoop: vi.fn(),
        onChoiceEnd,
      }),
    );

    act(() => result.current.tapSection(rows[1]));
    fireEvent.pointerDown(window);
    act(() => vi.advanceTimersByTime(CHOICE_WAIT_MS + 500));
    expect(result.current.choice).not.toBeNull();

    fireEvent.pointerUp(window);
    act(() => vi.advanceTimersByTime(100));
    expect(result.current.choice).toBeNull();
    expect(onChoiceEnd).toHaveBeenCalledTimes(1);
  });

  it('ends the choice if the section list changes during a choice, keeping the loop', () => {
    vi.useFakeTimers();
    const onChoiceEnd = vi.fn();
    let list = rows;
    const loop: LoopSnapshot = { start: 14, end: 38, on: true };
    const { result, rerender } = renderHook(
      ({ r }) =>
        useSectionChoice({
          rows: r,
          loop,
          getPlayhead: () => 20,
          onApplyLoop: vi.fn(),
          onChoiceEnd,
        }),
      { initialProps: { r: list } },
    );

    act(() => result.current.tapSection(rows[1]));
    expect(result.current.choice).not.toBeNull();

    list = rows.map((r) => (r.id === 'found-2' ? { ...r, start: 12 } : r));
    rerender({ r: list });
    expect(result.current.choice).toBeNull();
    expect(onChoiceEnd).toHaveBeenCalledTimes(1);
  });
});
