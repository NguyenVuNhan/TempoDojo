import { useCallback, useEffect, useRef, useState } from 'react';
import type { FillSection } from './FillSections';
import {
  CHOICE_WAIT_MS,
  reduceSectionChoice,
  type ChoiceSource,
  type ChoiceState,
  type LoopSnapshot,
  type UndoOffer,
} from './section-choice';
import { useBrief } from './useBrief';

export interface TapOptions {
  byKey?: boolean;
  extend?: boolean;
  source?: ChoiceSource;
}

export interface UseSectionChoiceOptions {
  rows: readonly FillSection[];
  /** Current loop points and on/off state. */
  loop: LoopSnapshot | null;
  /** Reads the live playhead in video/audio seconds. */
  getPlayhead: () => number;
  /** Applies the loop points without unconditionally seeking; `seek` is non-null only when a jump is needed. */
  onApplyLoop: (start: number, end: number, seek: number | null, isExtend: boolean) => void;
  /** Called when an active choice ends (timer, tap outside, Escape, bar touch, etc.). */
  onChoiceEnd?: (byKey: boolean) => void;
}

function rowsSignature(rows: readonly FillSection[]): string {
  return rows.map((r) => `${r.id}:${r.start}:${r.end}:${r.title}`).join('|');
}

/**
 * Shared React controller around the pure `reduceSectionChoice` reducer.
 * Used by the fullscreen list, normal-page marks/own sections, and Sections sheet rows.
 */
export function useSectionChoice({
  rows,
  loop,
  getPlayhead,
  onApplyLoop,
  onChoiceEnd,
}: UseSectionChoiceOptions) {
  const [choice, setChoice] = useState<ChoiceState | null>(null);
  const [timerTick, setTimerTick] = useState(0);
  const [holding, setHolding] = useState(false);
  const [undo, setUndo] = useBrief<UndoOffer>();
  const [announcement, setAnnouncement] = useState<{ id: number; text: string } | null>(null);

  const choiceRef = useRef<ChoiceState | null>(null);
  choiceRef.current = choice;
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const loopRef = useRef(loop);
  loopRef.current = loop;
  const getPlayheadRef = useRef(getPlayhead);
  getPlayheadRef.current = getPlayhead;
  const onApplyLoopRef = useRef(onApplyLoop);
  onApplyLoopRef.current = onApplyLoop;
  const onChoiceEndRef = useRef(onChoiceEnd);
  onChoiceEndRef.current = onChoiceEnd;

  const timerRef = useRef<number | undefined>(undefined);
  const pointerDownRef = useRef(false);
  const touchDownRef = useRef(false);
  const announceSeqRef = useRef(0);

  const isHeld = () => pointerDownRef.current || touchDownRef.current;

  const clearWait = useCallback(() => {
    window.clearTimeout(timerRef.current);
    timerRef.current = undefined;
  }, []);

  const endChoice = useCallback(
    (byKey = false) => {
      clearWait();
      const active = choiceRef.current;
      if (!active) return;
      choiceRef.current = null;
      setChoice(null);
      const cur = loopRef.current;
      const res = reduceSectionChoice(active, {
        type: 'end',
        currentLoop: cur ? { start: cur.start, end: cur.end } : null,
        rows: rowsRef.current,
      });
      if (res.undo) setUndo(res.undo);
      onChoiceEndRef.current?.(byKey || active.byKey);
    },
    [clearWait, setUndo],
  );

  const scheduleWait = useCallback(() => {
    clearWait();
    if (isHeld()) return;
    timerRef.current = window.setTimeout(() => {
      if (!choiceRef.current) return;
      if (isHeld()) return;
      endChoice(false);
    }, CHOICE_WAIT_MS);
    setTimerTick((n) => n + 1);
  }, [clearWait, endChoice]);

  useEffect(() => {
    const syncHeld = (wasHeld: boolean) => {
      const nowHeld = isHeld();
      if (nowHeld === wasHeld) return;
      setHolding(nowHeld);
      const active = choiceRef.current;
      if (!active || active.byKey) return;
      if (nowHeld) {
        clearWait();
      } else {
        // The 4 s countdown starts afresh once the finger/pointer is lifted.
        scheduleWait();
      }
    };
    const onPointerDown = () => {
      const was = isHeld();
      pointerDownRef.current = true;
      syncHeld(was);
    };
    const onPointerEnd = () => {
      const was = isHeld();
      pointerDownRef.current = false;
      // If a touch finger is still down (e.g. Chrome sent pointercancel when taking over scrolling),
      // touchDownRef stays true and keeps the choice alive until touchend.
      syncHeld(was);
    };
    const onTouchStart = (e: TouchEvent) => {
      const was = isHeld();
      touchDownRef.current = e.touches.length > 0;
      syncHeld(was);
    };
    const onTouchEnd = (e: TouchEvent) => {
      const was = isHeld();
      touchDownRef.current = e.touches.length > 0;
      syncHeld(was);
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('pointerup', onPointerEnd, true);
    window.addEventListener('pointercancel', onPointerEnd, true);
    window.addEventListener('touchstart', onTouchStart, true);
    window.addEventListener('touchend', onTouchEnd, true);
    window.addEventListener('touchcancel', onTouchEnd, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointerup', onPointerEnd, true);
      window.removeEventListener('pointercancel', onPointerEnd, true);
      window.removeEventListener('touchstart', onTouchStart, true);
      window.removeEventListener('touchend', onTouchEnd, true);
      window.removeEventListener('touchcancel', onTouchEnd, true);
      clearWait();
    };
  }, [clearWait, scheduleWait]);

  const resetTimer = useCallback(() => {
    const active = choiceRef.current;
    if (!active || active.byKey) return;
    scheduleWait();
  }, [scheduleWait]);

  const tapSection = useCallback(
    (row: FillSection, opts: TapOptions = {}) => {
      const byKey = Boolean(opts.byKey);
      const extend = Boolean(opts.extend);
      const source = opts.source;
      // Starting a choice in another place (list, sheet, marks) ends the previous one without changing the loop.
      if (choiceRef.current && source && choiceRef.current.source && choiceRef.current.source !== source) {
        endChoice(false);
      }
      const res = reduceSectionChoice(choiceRef.current, {
        type: 'tap',
        row,
        now: performance.now(),
        byKey,
        extend,
        source,
        currentLoop: loopRef.current,
        rows: rowsRef.current,
        playhead: getPlayheadRef.current(),
      });

      if (res.choice === choiceRef.current && res.effect.kind === 'none') {
        return;
      }

      choiceRef.current = res.choice;
      setChoice(res.choice);

      if (res.effect.kind === 'loop') {
        // Keep loopRef up to date immediately for synchronous follow-up calls (e.g. chooseSingle).
        loopRef.current = { start: res.effect.start, end: res.effect.end, on: true };
        onApplyLoopRef.current(res.effect.start, res.effect.end, res.effect.seek, res.effect.isExtend);
      }

      setUndo(null);
      if (res.announcement) {
        announceSeqRef.current += 1;
        setAnnouncement({ id: announceSeqRef.current, text: res.announcement });
      }

      if (res.choice && !res.choice.byKey) {
        scheduleWait();
      } else {
        clearWait();
      }
    },
    [clearWait, endChoice, scheduleWait, setUndo],
  );

  /** Single-section pick (e.g. SectionDock hold-and-slide): loops it and ends the choice immediately. */
  const chooseSingle = useCallback(
    (row: FillSection) => {
      clearWait();
      const first = reduceSectionChoice(null, {
        type: 'tap',
        row,
        now: performance.now(),
        byKey: false,
        extend: false,
        currentLoop: loopRef.current,
        rows: rowsRef.current,
        playhead: getPlayheadRef.current(),
      });
      if (first.effect.kind === 'loop') {
        loopRef.current = { start: first.effect.start, end: first.effect.end, on: true };
        onApplyLoopRef.current(first.effect.start, first.effect.end, first.effect.seek, first.effect.isExtend);
      }
      const ended = reduceSectionChoice(first.choice, {
        type: 'end',
        currentLoop: loopRef.current ? { start: loopRef.current.start, end: loopRef.current.end } : null,
        rows: rowsRef.current,
      });
      choiceRef.current = null;
      setChoice(null);
      setUndo(ended.undo);
      announceSeqRef.current += 1;
      setAnnouncement({ id: announceSeqRef.current, text: `${row.title}, looping` });
    },
    [clearWait, setUndo],
  );

  // If the section list changes during a choice, the choice ends and the loop stays.
  const sig = rowsSignature(rows);
  const prevSigRef = useRef(sig);
  useEffect(() => {
    if (prevSigRef.current === sig) return;
    prevSigRef.current = sig;
    if (choiceRef.current) {
      endChoice(false);
    }
  }, [sig, endChoice]);

  return {
    choice,
    timerTick,
    holding,
    undo,
    setUndo,
    announcement,
    tapSection,
    chooseSingle,
    endChoice,
    resetTimer,
  };
}
