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

  it('A2: keeps the choice alive across pointercancel while a finger stays down during scroll, then starts 4 s on touchend', () => {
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
    act(() => vi.advanceTimersByTime(2500));

    // Finger touches down and Chrome takes over scrolling (fires pointercancel while touch stays down).
    fireEvent.touchStart(window, { touches: [{ identifier: 1 }] });
    fireEvent.pointerDown(window, { pointerId: 1, pointerType: 'touch' });
    fireEvent.pointerCancel(window, { pointerId: 1, pointerType: 'touch' });
    act(() => result.current.resetTimer());

    // Keep finger down well past 4 s: choice must stay open.
    act(() => vi.advanceTimersByTime(CHOICE_WAIT_MS + 1500));
    expect(result.current.choice).not.toBeNull();
    expect(onChoiceEnd).not.toHaveBeenCalled();

    // Lift finger: fresh 4 s countdown starts from touchend.
    fireEvent.touchEnd(window, { touches: [] });
    act(() => vi.advanceTimersByTime(CHOICE_WAIT_MS - 100));
    expect(result.current.choice).not.toBeNull();
    act(() => vi.advanceTimersByTime(100));
    expect(result.current.choice).toBeNull();
    expect(onChoiceEnd).toHaveBeenCalledTimes(1);
  });

  it('A5: starting a tap from another place ends the previous choice and treats the tap as a first tap', () => {
    vi.useFakeTimers();
    const onApplyLoop = vi.fn();
    const { result } = renderHook(() =>
      useSectionChoice({
        rows,
        loop: null,
        getPlayhead: () => 0,
        onApplyLoop,
      }),
    );

    act(() => result.current.tapSection(rows[0], { source: 'sheet' }));
    act(() => vi.advanceTimersByTime(500));
    // Tap in a different place (marks): must start fresh on Verse 1 alone, not extend Intro..Verse 1.
    act(() => result.current.tapSection(rows[1], { source: 'marks' }));
    expect(onApplyLoop).toHaveBeenLastCalledWith(14, 38, 14, false);
    expect(result.current.choice?.single).toBe(true);
    expect(result.current.choice?.first.id).toBe('found-2');
  });

  it('does not end the choice while a finger is down, then starts 4 s once lifted', () => {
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
    act(() => vi.advanceTimersByTime(CHOICE_WAIT_MS - 100));
    expect(result.current.choice).not.toBeNull();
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
