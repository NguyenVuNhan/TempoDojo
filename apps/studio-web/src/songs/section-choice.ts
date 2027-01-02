import type { FillSection } from './FillSections';

/** Loop points are kept in tenths of a second. */
export const SECTION_EPS = 0.06;
/** Ignore a tap on a different section within this window of the first tap (stick/finger bounce). */
export const BOUNCE_GUARD_MS = 300;
/** How long a pointer/touch choice waits for another tap before ending by itself. */
export const CHOICE_WAIT_MS = 4000;

export interface LoopBounds {
  start: number;
  end: number;
}

export interface LoopSnapshot extends LoopBounds {
  on: boolean;
}

export interface ChoiceAnchor {
  id: string | null;
  title: string;
  start: number;
  end: number;
}

export type ChoiceSource = 'list' | 'sheet' | 'marks';

export interface ChoiceState {
  first: ChoiceAnchor;
  lastId: string | null;
  last: FillSection | null;
  /** True after the first tap or after "start again": the next tap extends from `first`. */
  single: boolean;
  /** Timestamp (ms) of the last tap. */
  tapAt: number;
  /** True when driven by keyboard or screen reader (`detail === 0`): no auto-close timer. */
  byKey: boolean;
  /** Where the choice was started (list, sheet, or marks). */
  source?: ChoiceSource;
  /** The loop before this choice began, kept across "start again" for Undo. */
  was: LoopSnapshot | null;
}

export type ChoiceEffect =
  | { kind: 'none' }
  | { kind: 'loop'; start: number; end: number; seek: number | null; isExtend: boolean };

export interface UndoOffer {
  text: string;
  was: LoopSnapshot;
}

export interface ChoiceResult {
  choice: ChoiceState | null;
  effect: ChoiceEffect;
  announcement: string | null;
  undo: UndoOffer | null;
}

export type ChoiceAction =
  | {
      type: 'tap';
      row: FillSection;
      now: number;
      byKey: boolean;
      extend: boolean;
      source?: ChoiceSource;
      currentLoop: LoopSnapshot | null;
      rows: readonly FillSection[];
      playhead: number;
    }
  | {
      type: 'end';
      currentLoop: LoopBounds | null;
      rows: readonly FillSection[];
    }
  | {
      type: 'cancel';
    };

export function nearBorder(a: number, b: number): boolean {
  return Math.abs(a - b) < SECTION_EPS;
}

export function isSingleSectionLoop(loop: LoopBounds | null, row: FillSection): boolean {
  return loop !== null && nearBorder(loop.start, row.start) && nearBorder(loop.end, row.end);
}

/** True when `row` lies completely inside the active loop. */
export function sectionInLoop(loop: LoopBounds | null, on: boolean, row: FillSection): boolean {
  return loop !== null && on && row.start > loop.start - SECTION_EPS && row.end < loop.end + SECTION_EPS;
}

/** True when `row` overlaps the active loop without lying completely inside it. */
export function sectionPartlyInLoop(loop: LoopBounds | null, on: boolean, row: FillSection): boolean {
  return (
    loop !== null &&
    on &&
    !sectionInLoop(loop, on, row) &&
    row.start < loop.end - SECTION_EPS &&
    row.end > loop.start + SECTION_EPS
  );
}

function preferFound(hits: readonly FillSection[]): FillSection | undefined {
  return hits.find((r) => !r.own) ?? hits[0];
}

/**
 * Works out the name of a loop from its borders (never stored).
 * Found sections take precedence over own ones when borders coincide.
 */
export function loopName(
  loop: LoopBounds | null,
  rows: readonly FillSection[],
): { one: boolean; text: string } | null {
  if (!loop || rows.length === 0) return null;
  const single = preferFound(rows.filter((r) => isSingleSectionLoop(loop, r)));
  if (single) return { one: true, text: single.title };
  const startRow = preferFound(rows.filter((r) => nearBorder(r.start, loop.start)));
  const endRow = preferFound(rows.filter((r) => nearBorder(r.end, loop.end)));
  if (startRow && endRow && startRow.id !== endRow.id) {
    return { one: false, text: `${startRow.title} to ${endRow.title}` };
  }
  return null;
}

/**
 * Whether a run name fits in the fullscreen Loop button beside the longest section name of the song,
 * so the button never changes form while playing.
 */
export function loopRunFits(
  runText: string,
  rows: readonly FillSection[],
  stageWidth: number,
  charWidth: number,
  hasExtraToggle: boolean,
): boolean {
  if (!(stageWidth > 0 && charWidth > 0)) return false;
  const longest = rows.reduce((max, r) => Math.max(max, r.title.length), 0);
  const extra = hasExtraToggle ? 104 : 0;
  const room =
    stageWidth -
    32 -
    48 -
    extra -
    (13 * charWidth + 20) -
    Math.min(200, longest * charWidth + 42) -
    56 -
    (runText.length * charWidth + 47);
  return room >= 0;
}

/**
 * Offers Undo only when a choice replaced a run or hand-made loop (not a single section,
 * and not when the loop ended up on the same borders).
 */
export function shouldOfferUndo(
  was: LoopSnapshot | null,
  now: LoopBounds | null,
  rows: readonly FillSection[],
): boolean {
  if (!was) return false;
  if (now && nearBorder(was.start, now.start) && nearBorder(was.end, now.end)) return false;
  if (loopName({ start: was.start, end: was.end }, rows)?.one) return false;
  return true;
}

const NONE: ChoiceEffect = { kind: 'none' };

/** Pure state machine for choosing one or several sections with taps. */
export function reduceSectionChoice(state: ChoiceState | null, action: ChoiceAction): ChoiceResult {
  if (action.type === 'cancel') {
    return { choice: null, effect: NONE, announcement: null, undo: null };
  }

  if (action.type === 'end') {
    if (!state) return { choice: null, effect: NONE, announcement: null, undo: null };
    const undo = shouldOfferUndo(state.was, action.currentLoop, action.rows)
      ? { text: 'Loop replaced.', was: state.was! }
      : null;
    return { choice: null, effect: NONE, announcement: null, undo };
  }

  const { row, now, byKey, extend, source, currentLoop, rows, playhead } = action;
  const loop: LoopBounds | null = currentLoop ? { start: currentLoop.start, end: currentLoop.end } : null;
  const on = currentLoop?.on ?? false;

  // Bounce guard: a different section tapped within 300 ms of the first tap is ignored.
  if (state && !byKey && now - state.tapAt < BOUNCE_GUARD_MS && row.id !== state.lastId && state.single) {
    return { choice: state, effect: NONE, announcement: null, undo: null };
  }

  let active = state;

  // Shift+click / Shift+Enter with no active choice extends the running loop at once.
  if (!active && extend && loop && on) {
    active = {
      first: {
        id: null,
        title: loopName(loop, rows)?.text ?? 'Loop',
        start: loop.start,
        end: loop.end,
      },
      lastId: null,
      last: null,
      single: true,
      tapAt: now,
      byKey,
      source,
      was: { ...currentLoop! },
    };
  }

  // Same section tapped again:
  // - While still on a single tap (or Shift+extend): no change, no jump, refresh timer.
  // - On the end section of an existing run: a true double tap (< 300 ms) stays without effect;
  //   a deliberate third tap later (or by keyboard) falls through and starts again on that section.
  if (active && row.id === active.lastId) {
    if (active.single || extend) {
      return {
        choice: { ...active, tapAt: now, byKey, source: source ?? active.source },
        effect: NONE,
        announcement: null,
        undo: null,
      };
    }
    if (!byKey && now - active.tapAt < BOUNCE_GUARD_MS) {
      return {
        choice: active,
        effect: NONE,
        announcement: null,
        undo: null,
      };
    }
  }

  // Third tap after a run (not Shift+extend): start again with this section, keeping pre-choice `was`.
  const startingAgain = active !== null && !active.single && !extend;
  const prevWas = active ? active.was : (currentLoop ? { ...currentLoop } : null);

  if (!active || startingAgain) {
    const alreadyLoopingSingle = !startingAgain && on && isSingleSectionLoop(loop, row);
    const nextChoice: ChoiceState = {
      first: { id: row.id, title: row.title, start: row.start, end: row.end },
      lastId: row.id,
      last: row,
      single: true,
      tapAt: now,
      byKey,
      source: source ?? active?.source,
      was: prevWas,
    };
    return {
      choice: nextChoice,
      effect: {
        kind: 'loop',
        start: row.start,
        end: row.end,
        seek: alreadyLoopingSingle ? null : row.start,
        isExtend: false,
      },
      announcement: `${row.title}, looping. Choose another section to loop up to it.`,
      undo: null,
    };
  }

  // Extend from the start of the earlier-starting section to the end of the later-starting one.
  const firstIsEarlier =
    active.first.start < row.start ||
    (active.first.start === row.start && active.first.end <= row.end);
  const start = firstIsEarlier ? active.first.start : row.start;
  const end = firstIsEarlier ? row.end : active.first.end;
  const seek = playhead < start || playhead >= end ? start : null;
  const nextChoice: ChoiceState = {
    first: active.first,
    lastId: row.id,
    last: row,
    single: false,
    tapAt: now,
    byKey,
    source: source ?? active.source,
    was: active.was,
  };
  const named = loopName({ start, end }, rows)?.text ?? 'Loop';
  return {
    choice: nextChoice,
    effect: { kind: 'loop', start, end, seek, isExtend: true },
    announcement: `${named}, looping`,
    undo: null,
  };
}
