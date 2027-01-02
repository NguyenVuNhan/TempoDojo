import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import {
  fillsBefore,
  type FoundSections,
  type Section,
} from '@tempodojo/core-songlab';
import {
  HOLD_MS,
  TAP_SLOP,
  TAP_TOAST_MS,
  formatRange,
  formatTime,
  foundDescription,
  hitZones,
  ownDescription,
  ownHitIndex,
  visibleFoundParts,
  zoneIndexAt,
} from './section-marks';
import { markKeyboardFocus } from '../platform/useKeyboardTransport';
import { fillSections, type FillSection } from './FillSections';
import { loopName, sectionInLoop, type ChoiceState } from './section-choice';
import type { TapOptions } from './useSectionChoice';
import { SectionPopover, SectionTooltip } from './SectionPopover';
import './section-strip.css';

export interface SectionStripProps {
  found: FoundSections | null;
  own: Section[];
  /** Current video time in seconds. */
  time: number;
  /** Video duration in seconds. */
  duration: number;
  /** The loop that is on, in video seconds. */
  loop?: { start: number; end: number } | null;
  /** A mark was pressed. Times are video seconds; `looping` says that this is the loop now. */
  onLoop?: (start: number, end: number, looping: boolean) => void;
  /** Shared multi-section choice handler when controlled by the parent screen. */
  choice?: ChoiceState | null;
  /** Computed name of the active loop (e.g. "Verse 1 to Chorus 1"). */
  loopNameText?: string | null;
  onChooseSection?: (row: FillSection, opts: TapOptions) => void;
  onEndChoice?: (byKey?: boolean) => void;
  /** Closes an open popover when another sheet or fullscreen opens. */
  sheetOpen?: boolean;
  /** LoopTrack sits between the found strip above and own sections below. */
  children?: ReactNode;
}

const MIN_LETTER_PX = 14;
/** Width of one letter of an own section's name under the timeline. */
const NAME_LETTER_PX = 7;

interface OwnItem {
  id: string;
  name: string;
  start: number;
  end: number;
  bestCleanPercent: number | null;
  flatIndex: number;
  laneIndex: number;
}

/** Puts sections whose bars or names would touch on separate lines. */
function packOwnLanes(items: Omit<OwnItem, 'flatIndex' | 'laneIndex'>[], secPerPx: number): {
  lanes: OwnItem[][];
  flat: OwnItem[];
} {
  // A name is centred under its bar and may be wider than it.
  const over = (item: { name: string; start: number; end: number }) =>
    Math.max(0, (item.name.length * NAME_LETTER_PX * secPerPx - (item.end - item.start)) / 2);
  const sorted = [...items].sort((a, b) => a.start - b.start || a.end - b.end);
  const lanes: OwnItem[][] = [];
  const flat: OwnItem[] = [];

  for (let flatIndex = 0; flatIndex < sorted.length; flatIndex += 1) {
    const raw = sorted[flatIndex];
    let laneIndex = lanes.findIndex((row) => {
      const last = row[row.length - 1];
      return last.end + over(last) <= raw.start - over(raw);
    });
    if (laneIndex < 0) {
      laneIndex = lanes.length;
      lanes.push([]);
    }
    const item: OwnItem = { ...raw, flatIndex, laneIndex };
    lanes[laneIndex].push(item);
    flat.push(item);
  }
  return { lanes, flat };
}

type MarkTarget = { kind: 'found'; index: number } | { kind: 'own'; index: number };

interface PopoverState {
  kind: 'found' | 'own';
  index: number;
  focusMain: boolean;
}

interface ActivePress {
  id: number;
  pointerType: string;
  kind: 'found' | 'own';
  laneIndex: number;
  startX: number;
  startY: number;
  currentIndex: number;
  held: boolean;
  box: DOMRect;
  timer?: number;
}

/** Strip above and below LoopTrack: chapter marks, drum marks, own sections, hover tooltips, and hold popover. */
export function SectionStrip({
  found,
  own,
  time,
  duration,
  loop = null,
  onLoop,
  choice = null,
  loopNameText = null,
  onChooseSection,
  onEndChoice,
  sheetOpen = false,
  children,
}: SectionStripProps) {
  const railRef = useRef<HTMLDivElement>(null);
  const ownRailRefs = useRef<{ current: HTMLDivElement | null }[]>([]);
  const getOwnRailRef = (laneIndex: number) => {
    while (ownRailRefs.current.length <= laneIndex) {
      ownRailRefs.current.push({ current: null });
    }
    return ownRailRefs.current[laneIndex];
  };
  const popoverRef = useRef<HTMLDivElement>(null);
  const partButtonsRef = useRef<(HTMLButtonElement | null)[]>([]);
  const ownButtonsRef = useRef<(HTMLButtonElement | null)[]>([]);
  const pressRef = useRef<ActivePress | null>(null);
  const toastTimerRef = useRef<number | undefined>(undefined);
  const suppressClickRef = useRef(false);
  const pointerFocusRef = useRef(false);

  const [railWidth, setRailWidth] = useState(0);
  const [activeFoundIdx, setActiveFoundIdx] = useState(0);
  const [popover, setPopover] = useState<PopoverState | null>(null);
  const [hovered, setHovered] = useState<MarkTarget | null>(null);
  const [focused, setFocused] = useState<MarkTarget | null>(null);
  const [toast, setToast] = useState<MarkTarget | null>(null);

  const usable = duration > 0 && Number.isFinite(duration);
  const ready = usable && found !== null && found.state === 'ready';

  const clearToast = useCallback(() => {
    window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = undefined;
    setToast(null);
  }, []);

  const showToast = useCallback((target: MarkTarget) => {
    window.clearTimeout(toastTimerRef.current);
    setToast(target);
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = undefined;
      setToast(null);
    }, TAP_TOAST_MS);
  }, []);

  useEffect(() => {
    return () => {
      window.clearTimeout(pressRef.current?.timer);
      window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  useLayoutEffect(() => {
    const el = railRef.current ?? ownRailRefs.current[0]?.current ?? null;
    if (!el) return;

    const measure = () => {
      const w = el.getBoundingClientRect().width;
      setRailWidth((prev) => (prev === w ? prev : w));
    };
    measure();

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver((entries) => {
        const entry = entries[0];
        const w = entry ? entry.contentRect.width : el.getBoundingClientRect().width;
        setRailWidth((prev) => (prev === w ? prev : w));
      });
      ro.observe(el);
      return () => ro.disconnect();
    }

    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [ready, own.length]);

  const allRows = useMemo(() => fillSections(found, own, duration), [found, own, duration]);
  const isSingleLoop = useMemo(
    () => (loop ? loopName(loop, allRows)?.one === true : false),
    [loop, allRows],
  );

  const looping = useCallback(
    (start: number, end: number) =>
      sectionInLoop(loop, true, { id: '', title: '', start, end, own: false }),
    [loop],
  );

  const pct = useCallback(
    (sec: number) => (usable ? Math.min(100, Math.max(0, (sec / duration) * 100)) : 0),
    [usable, duration],
  );

  const foundView = useMemo(() => {
    if (!ready || !found) return null;
    const parts = visibleFoundParts(found, duration);
    if (parts.length === 0) return null;

    const shift = found.shift;
    const changes = found.drums.changes
      .map((t) => t + shift)
      .filter((t) => Number.isFinite(t) && t >= 0 && t <= duration);

    const fills = fillsBefore(found)
      .map((f) => ({
        start: Math.max(0, Math.min(duration, f.from + shift)),
        end: Math.max(0, Math.min(duration, f.to + shift)),
      }))
      .filter((f) => f.end > f.start);

    return { parts, changes, fills };
  }, [ready, found, duration]);

  const ownPacked = useMemo(() => {
    if (!usable || own.length === 0) return { lanes: [] as OwnItem[][], flat: [] as OwnItem[] };
    const items: Omit<OwnItem, 'flatIndex' | 'laneIndex'>[] = [];
    for (const s of own) {
      if (s.range.kind !== 'time') continue;
      const rawStart = Math.min(s.range.startSec, s.range.endSec);
      const rawEnd = Math.max(s.range.startSec, s.range.endSec);
      const start = Math.max(0, Math.min(duration, rawStart));
      const end = Math.max(0, Math.min(duration, rawEnd));
      if (end <= start) continue;
      items.push({
        id: s.id,
        name: s.name,
        start,
        end,
        bestCleanPercent: s.bestCleanPercent,
      });
    }
    return packOwnLanes(items, railWidth > 0 ? duration / railWidth : 0);
  }, [usable, own, duration, railWidth]);

  const duplicateOwnNames = useMemo(() => {
    const seen = new Set<string>();
    const duplicates = new Set<string>();
    for (const { name } of ownPacked.flat) {
      if (seen.has(name)) duplicates.add(name);
      seen.add(name);
    }
    return duplicates;
  }, [ownPacked.flat]);

  const foundParts = useMemo(() => foundView?.parts ?? [], [foundView]);
  const hasParts = foundParts.length > 0;
  const hasMarks = Boolean(
    foundView && (foundView.changes.length > 0 || foundView.fills.length > 0),
  );

  // Keep roving tabIndex and open popover within valid bounds if sections change.
  const clampedActiveFoundIdx = hasParts ? Math.min(activeFoundIdx, foundParts.length - 1) : 0;

  useEffect(() => {
    if (!popover) return;
    const count = popover.kind === 'found' ? foundParts.length : ownPacked.flat.length;
    if (count === 0) setPopover(null);
    else if (popover.index >= count) setPopover({ ...popover, index: count - 1 });
  }, [popover, foundParts.length, ownPacked.flat.length]);

  useEffect(() => {
    if (!sheetOpen) return;
    setPopover(null);
    setHovered(null);
    setFocused(null);
    clearToast();
  }, [sheetOpen, clearToast]);

  // Reset pointer-focus suppression once the user navigates by keyboard.
  useEffect(() => {
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (
        e.key === 'Tab' ||
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight' ||
        e.key === 'Home' ||
        e.key === 'End'
      ) {
        pointerFocusRef.current = false;
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  // Close popover on tap outside or Escape (returning focus to the mark).
  useEffect(() => {
    if (!popover) return;

    const onPointerDown = (e: globalThis.PointerEvent) => {
      const target = e.target;
      if (!(target instanceof Node)) return;
      if (popoverRef.current?.contains(target)) return;
      if (railRef.current?.contains(target)) return;
      if (ownRailRefs.current.some((ref) => ref.current?.contains(target))) return;
      setPopover(null);
    };

    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      const targetBtn =
        popover.kind === 'found'
          ? partButtonsRef.current[popover.index]
          : ownButtonsRef.current[popover.index];
      setPopover(null);
      if (popover.kind === 'found') setActiveFoundIdx(popover.index);
      targetBtn?.focus({ preventScroll: true });
    };

    // A tap on YouTube's own frame never reaches this page; it only takes the focus.
    const onBlur = () => setPopover(null);

    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('blur', onBlur);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [popover]);

  const findFoundIndex = useCallback(
    (clientX: number, box: DOMRect, fallbackTarget?: EventTarget | null): number => {
      if (foundParts.length === 0) return -1;
      if (box.width > 0 && usable) {
        const pxParts = foundParts.map((p) => ({
          start: (p.videoStart / duration) * box.width,
          end: (p.videoEnd / duration) * box.width,
        }));
        const zones = hitZones(pxParts, box.width);
        return zoneIndexAt(zones, clientX - box.left);
      }
      if (fallbackTarget instanceof Element) {
        const btn = fallbackTarget.closest<HTMLElement>('[data-part-index]');
        if (btn) {
          const parsed = Number(btn.dataset.partIndex);
          if (Number.isInteger(parsed) && parsed >= 0 && parsed < foundParts.length) return parsed;
        }
      }
      return -1;
    },
    [foundParts, duration, usable],
  );

  const findOwnIndex = useCallback(
    (laneIndex: number, clientX: number, box: DOMRect, fallbackTarget?: EventTarget | null): number => {
      const lane = ownPacked.lanes[laneIndex];
      if (!lane || lane.length === 0) return -1;
      if (box.width > 0 && usable) {
        const pxItems = lane.map((item) => ({
          start: (item.start / duration) * box.width,
          end: (item.end / duration) * box.width,
        }));
        const hit = ownHitIndex(pxItems, clientX - box.left);
        return hit >= 0 ? lane[hit].flatIndex : -1;
      }
      if (fallbackTarget instanceof Element) {
        const btn = fallbackTarget.closest<HTMLElement>('[data-own-index]');
        if (btn) {
          const parsed = Number(btn.dataset.ownIndex);
          if (Number.isInteger(parsed) && parsed >= 0 && parsed < ownPacked.flat.length) return parsed;
        }
      }
      return -1;
    },
    [ownPacked.lanes, ownPacked.flat.length, duration, usable],
  );

  // End a keyboard-driven choice made on the marks when focus leaves the marks/own sections, or on Escape.
  useEffect(() => {
    if (sheetOpen || !choice || popover || (choice.source && choice.source !== 'marks')) return;
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onEndChoice?.(true);
    };
    const onFocusOut = () => {
      if (!choice.byKey) return;
      window.setTimeout(() => {
        const active = document.activeElement;
        if (
          active instanceof Node &&
          (railRef.current?.contains(active) ||
            ownRailRefs.current.some((r) => r.current?.contains(active)))
        ) {
          return;
        }
        onEndChoice?.(true);
      }, 0);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('focusout', onFocusOut);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('focusout', onFocusOut);
    };
  }, [sheetOpen, choice, popover, onEndChoice]);

  const triggerFoundLoop = useCallback(
    (index: number, opts: TapOptions = {}) => {
      const part = foundParts[index];
      if (!part) return;
      if (onChooseSection) {
        onChooseSection(
          {
            id: `found-${part.id}`,
            title: part.title,
            start: part.videoStart,
            end: part.videoEnd,
            own: false,
          },
          { ...opts, source: 'marks' },
        );
        return;
      }
      onLoop?.(part.videoStart, part.videoEnd, looping(part.videoStart, part.videoEnd));
    },
    [foundParts, looping, onLoop, onChooseSection],
  );

  const triggerOwnLoop = useCallback(
    (index: number, opts: TapOptions = {}) => {
      const item = ownPacked.flat[index];
      if (!item) return;
      if (onChooseSection) {
        onChooseSection(
          {
            id: `own-${item.id}`,
            title: item.name,
            start: item.start,
            end: item.end,
            own: true,
          },
          { ...opts, source: 'marks' },
        );
        return;
      }
      onLoop?.(item.start, item.end, looping(item.start, item.end));
    },
    [ownPacked.flat, looping, onLoop, onChooseSection],
  );

  const enterHold = useCallback(
    (press: ActivePress, index: number) => {
      window.clearTimeout(press.timer);
      press.timer = undefined;
      press.held = true;
      press.currentIndex = index;
      navigator.vibrate?.(10);
      clearToast();
      setHovered(null);
      setFocused(null);
      setPopover({ kind: press.kind, index, focusMain: false });
    },
    [clearToast],
  );

  const startPress = (
    e: PointerEvent<HTMLDivElement>,
    kind: 'found' | 'own',
    laneIndex: number,
  ) => {
    if (e.button > 0 || pressRef.current !== null) return;
    const box = e.currentTarget.getBoundingClientRect();
    const index =
      kind === 'found'
        ? findFoundIndex(e.clientX, box, e.target)
        : findOwnIndex(laneIndex, e.clientX, box, e.target);
    if (index < 0) return;

    pointerFocusRef.current = true;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    if (e.pointerType !== 'mouse') setHovered(null);

    const press: ActivePress = {
      id: e.pointerId,
      pointerType: e.pointerType,
      kind,
      laneIndex,
      startX: e.clientX,
      startY: e.clientY,
      currentIndex: index,
      held: false,
      box,
    };
    press.timer = window.setTimeout(() => {
      if (pressRef.current?.id === press.id) {
        enterHold(press, press.currentIndex);
      }
    }, HOLD_MS);
    pressRef.current = press;
  };

  const movePress = (
    e: PointerEvent<HTMLDivElement>,
    kind: 'found' | 'own',
    laneIndex: number,
  ) => {
    const press = pressRef.current;
    if (press) {
      if (press.id !== e.pointerId) return;
      const dist = Math.hypot(e.clientX - press.startX, e.clientY - press.startY);
      const nextIndex =
        press.kind === 'found'
          ? findFoundIndex(e.clientX, press.box, e.target)
          : findOwnIndex(press.laneIndex, e.clientX, press.box, e.target);

      if (!press.held) {
        if (dist < TAP_SLOP) return;
        const targetIndex = nextIndex >= 0 ? nextIndex : press.currentIndex;
        enterHold(press, targetIndex);
        return;
      }

      if (nextIndex >= 0 && nextIndex !== press.currentIndex) {
        press.currentIndex = nextIndex;
        setPopover({ kind: press.kind, index: nextIndex, focusMain: false });
      }
      return;
    }

    if (e.pointerType !== 'mouse' || popover !== null) return;
    const box = e.currentTarget.getBoundingClientRect();
    const index =
      kind === 'found'
        ? findFoundIndex(e.clientX, box, e.target)
        : findOwnIndex(laneIndex, e.clientX, box, e.target);
    setHovered((prev) => {
      if (index < 0) return null;
      if (prev && prev.kind === kind && prev.index === index) return prev;
      return { kind, index };
    });
  };

  const endPress = (e: PointerEvent<HTMLDivElement>, cancel = false) => {
    const press = pressRef.current;
    if (!press || press.id !== e.pointerId) return;
    pressRef.current = null;
    window.clearTimeout(press.timer);

    if (cancel) {
      setPopover(null);
      setHovered(null);
      clearToast();
      return;
    }

    suppressClickRef.current = true;
    if (press.held) {
      return;
    }

    setPopover(null);
    const tapOpts: TapOptions = { byKey: false, extend: e.shiftKey };
    if (press.kind === 'found') {
      triggerFoundLoop(press.currentIndex, tapOpts);
    } else {
      triggerOwnLoop(press.currentIndex, tapOpts);
    }
    if (!onChooseSection && press.pointerType !== 'mouse') {
      showToast({ kind: press.kind, index: press.currentIndex });
    }
  };

  const handleMarkClick = (e: MouseEvent<HTMLButtonElement>, kind: 'found' | 'own', index: number) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      // Ignore the synthetic pointer click that follows pointerup; keep keyboard / programmatic clicks.
      if (e.detail !== 0) return;
    }
    setPopover(null);
    const tapOpts: TapOptions = { byKey: e.detail === 0, extend: e.shiftKey };
    if (kind === 'found') triggerFoundLoop(index, tapOpts);
    else triggerOwnLoop(index, tapOpts);
  };

  const handleFoundKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (foundParts.length === 0) return;
    if (e.key === 'Enter' && e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      e.nativeEvent.stopPropagation();
      setPopover(null);
      triggerFoundLoop(index, { byKey: true, extend: true });
      return;
    }
    let next: number | null = null;
    if (e.key === 'ArrowRight') next = Math.min(foundParts.length - 1, index + 1);
    else if (e.key === 'ArrowLeft') next = Math.max(0, index - 1);
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = foundParts.length - 1;
    else if (e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      e.nativeEvent.stopPropagation();
      clearToast();
      setHovered(null);
      setFocused(null);
      setPopover({ kind: 'found', index, focusMain: true });
      return;
    }

    if (next === null) return;
    e.preventDefault();
    e.stopPropagation();
    e.nativeEvent.stopPropagation();
    markKeyboardFocus();
    pointerFocusRef.current = false;
    setActiveFoundIdx(next);
    partButtonsRef.current[next]?.focus({ preventScroll: true });
  };

  const handleOwnKeyDown = (e: KeyboardEvent<HTMLButtonElement>, flatIndex: number) => {
    if (e.key === 'Enter' && e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      e.nativeEvent.stopPropagation();
      setPopover(null);
      triggerOwnLoop(flatIndex, { byKey: true, extend: true });
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      e.nativeEvent.stopPropagation();
      clearToast();
      setHovered(null);
      setFocused(null);
      setPopover({ kind: 'own', index: flatIndex, focusMain: true });
    }
  };

  const activeTooltip = useMemo(() => {
    if (popover !== null) return null;
    if (hovered) return { target: hovered, showTimes: true };
    if (focused) return { target: focused, showTimes: true };
    if (toast) return { target: toast, showTimes: false };
    return null;
  }, [popover, hovered, focused, toast]);

  const foundPopoverData = useMemo(() => {
    if (!popover || popover.kind !== 'found' || !found) return null;
    const part = foundParts[popover.index];
    if (!part) return null;
    const leftPct = pct(part.videoStart);
    const widthPct = pct(part.videoEnd) - leftPct;
    return {
      part,
      anchorPct: leftPct + widthPct / 2,
      description: foundDescription(part, found, duration),
      looping: looping(part.videoStart, part.videoEnd),
    };
  }, [popover, found, foundParts, pct, duration, looping]);

  const ownPopoverData = useMemo(() => {
    if (!popover || popover.kind !== 'own') return null;
    const item = ownPacked.flat[popover.index];
    if (!item) return null;
    const leftPct = pct(item.start);
    const widthPct = pct(item.end) - leftPct;
    return {
      item,
      anchorPct: leftPct + widthPct / 2,
      description: ownDescription(item, item.start, item.end),
      looping: looping(item.start, item.end),
    };
  }, [popover, ownPacked.flat, pct, looping]);

  const renderFoundTooltip = () => {
    if (popover === null && choice?.last && !choice.last.own) {
      const part = foundParts.find((p) => `found-${p.id}` === choice.last!.id);
      if (part) {
        const leftPct = pct(part.videoStart);
        const widthPct = pct(part.videoEnd) - leftPct;
        return (
          <SectionTooltip
            railRef={railRef}
            anchorPct={leftPct + widthPct / 2}
            title={choice.single ? choice.first.title : (loopNameText ?? 'Loop')}
            hint={choice.single ? 'Tap another to extend' : undefined}
          />
        );
      }
    }
    if (!activeTooltip || activeTooltip.target.kind !== 'found') return null;
    const part = foundParts[activeTooltip.target.index];
    if (!part) return null;
    const leftPct = pct(part.videoStart);
    const widthPct = pct(part.videoEnd) - leftPct;
    return (
      <SectionTooltip
        railRef={railRef}
        anchorPct={leftPct + widthPct / 2}
        title={part.title}
        times={activeTooltip.showTimes ? formatRange(part.videoStart, part.videoEnd) : undefined}
      />
    );
  };

  const renderOwnLaneOverlay = (laneIndex: number) => {
    const laneRailRef = getOwnRailRef(laneIndex);

    if (ownPopoverData && ownPopoverData.item.laneIndex === laneIndex && popover?.kind === 'own') {
      return (
        <SectionPopover
          railRef={laneRailRef}
          popoverRef={popoverRef}
          anchorPct={ownPopoverData.anchorPct}
          title={ownPopoverData.item.name}
          description={ownPopoverData.description}
          looping={ownPopoverData.looping}
          hasPrev={popover.index > 0}
          hasNext={popover.index + 1 < ownPacked.flat.length}
          focusMain={popover.focusMain}
          onPrev={() => setPopover({ kind: 'own', index: Math.max(0, popover.index - 1), focusMain: false })}
          onNext={() =>
            setPopover({
              kind: 'own',
              index: Math.min(ownPacked.flat.length - 1, popover.index + 1),
              focusMain: false,
            })
          }
          onToggleLoop={() => {
            if (ownPopoverData.looping) {
              onEndChoice?.(false);
              onLoop?.(ownPopoverData.item.start, ownPopoverData.item.end, true);
            } else {
              triggerOwnLoop(popover.index);
            }
          }}
        />
      );
    }

    if (popover === null && choice?.last && choice.last.own) {
      const item = ownPacked.flat.find((o) => `own-${o.id}` === choice.last!.id);
      if (item && item.laneIndex === laneIndex) {
        const leftPct = pct(item.start);
        const widthPct = pct(item.end) - leftPct;
        return (
          <SectionTooltip
            railRef={laneRailRef}
            anchorPct={leftPct + widthPct / 2}
            title={choice.single ? choice.first.title : (loopNameText ?? 'Loop')}
            hint={choice.single ? 'Tap another to extend' : undefined}
          />
        );
      }
    }

    if (activeTooltip && activeTooltip.target.kind === 'own') {
      const item = ownPacked.flat[activeTooltip.target.index];
      if (item && item.laneIndex === laneIndex) {
        const leftPct = pct(item.start);
        const widthPct = pct(item.end) - leftPct;
        return (
          <SectionTooltip
            railRef={laneRailRef}
            anchorPct={leftPct + widthPct / 2}
            title={item.name}
            times={activeTooltip.showTimes ? formatRange(item.start, item.end) : undefined}
          />
        );
      }
    }

    return null;
  };

  return (
    <>
      {hasParts && foundView && (
        <div className="section-strip" role="group" aria-label="Sections of the song">
          <div
            ref={railRef}
            className="section-strip-rail section-strip-letters"
            data-has-marks={hasMarks ? 'true' : undefined}
            onContextMenu={(e) => e.preventDefault()}
            onPointerDown={(e) => startPress(e, 'found', 0)}
            onPointerMove={(e) => movePress(e, 'found', 0)}
            onPointerEnter={(e) => movePress(e, 'found', 0)}
            onPointerLeave={() => {
              if (!pressRef.current) setHovered(null);
            }}
            onPointerUp={(e) => endPress(e)}
            onPointerCancel={(e) => endPress(e, true)}
            onLostPointerCapture={(e) => {
              if (pressRef.current?.id === e.pointerId) endPress(e, true);
            }}
          >
            {foundParts.map((part, i) => {
              const leftPct = pct(part.videoStart);
              const widthPct = pct(part.videoEnd) - leftPct;
              const playing =
                time >= part.videoStart &&
                (part.isLast ? time <= part.videoEnd : time < part.videoEnd);
              const isHeld = popover?.kind === 'found' && popover.index === i;
              const isHovered = hovered?.kind === 'found' && hovered.index === i;
              const showLetter =
                isHeld || railWidth <= 0 || (widthPct / 100) * railWidth >= MIN_LETTER_PX;

              return (
                <button
                  key={part.id}
                  ref={(el) => {
                    partButtonsRef.current[i] = el;
                  }}
                  type="button"
                  className="section-strip-part"
                  tabIndex={i === clampedActiveFoundIdx ? 0 : -1}
                  aria-label={`Loop ${part.title}, ${formatTime(part.videoStart)} to ${formatTime(part.videoEnd)}`}
                  aria-pressed={looping(part.videoStart, part.videoEnd)}
                  onClick={(e) => handleMarkClick(e, 'found', i)}
                  onKeyDown={(e) => handleFoundKeyDown(e, i)}
                  onFocus={() => {
                    setActiveFoundIdx(i);
                    if (!pointerFocusRef.current && !popover) {
                      setFocused({ kind: 'found', index: i });
                    }
                  }}
                  onBlur={() => {
                    setFocused((prev) =>
                      prev?.kind === 'found' && prev.index === i ? null : prev,
                    );
                  }}
                  data-part-index={i}
                  data-one={isSingleLoop ? 'true' : undefined}
                  data-changed={part.changed ? 'true' : undefined}
                  data-playing={playing ? 'true' : undefined}
                  data-hovered={isHovered ? 'true' : undefined}
                  data-held={isHeld ? 'true' : undefined}
                  style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                >
                  <span className="section-strip-part-box">{showLetter ? part.letter : ''}</span>
                </button>
              );
            })}

            {renderFoundTooltip()}

            {foundPopoverData && popover?.kind === 'found' && (
              <SectionPopover
                railRef={railRef}
                popoverRef={popoverRef}
                anchorPct={foundPopoverData.anchorPct}
                title={foundPopoverData.part.title}
                description={foundPopoverData.description}
                looping={foundPopoverData.looping}
                hasPrev={popover.index > 0}
                hasNext={popover.index + 1 < foundParts.length}
                focusMain={popover.focusMain}
                onPrev={() => {
                  const next = Math.max(0, popover.index - 1);
                  setActiveFoundIdx(next);
                  setPopover({ kind: 'found', index: next, focusMain: false });
                }}
                onNext={() => {
                  const next = Math.min(foundParts.length - 1, popover.index + 1);
                  setActiveFoundIdx(next);
                  setPopover({ kind: 'found', index: next, focusMain: false });
                }}
                onToggleLoop={() => {
                  if (foundPopoverData.looping) {
                    onEndChoice?.(false);
                    onLoop?.(foundPopoverData.part.videoStart, foundPopoverData.part.videoEnd, true);
                  } else {
                    triggerFoundLoop(popover.index);
                  }
                }}
              />
            )}
          </div>

          {hasMarks && (
            <div className="section-strip-rail section-strip-marks" aria-hidden="true">
              {foundView.fills.map((fill, i) => {
                const leftPct = pct(fill.start);
                const widthPct = pct(fill.end) - leftPct;
                return (
                  <span
                    key={`fill-${i}`}
                    className="section-strip-fill"
                    style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                  />
                );
              })}
              {foundView.changes.map((t, i) => (
                <span
                  key={`change-${i}`}
                  className="section-strip-change"
                  style={{ left: `${pct(t)}%` }}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {children}

      {ownPacked.lanes.length > 0 && (
        <div className="section-strip-own" role="group" aria-label="My sections">
          {ownPacked.lanes.map((lane, laneIdx) => (
            <div
              key={laneIdx}
              ref={(el) => {
                getOwnRailRef(laneIdx).current = el;
              }}
              className="section-strip-rail section-strip-own-lane"
              onContextMenu={(e) => e.preventDefault()}
              onPointerDown={(e) => startPress(e, 'own', laneIdx)}
              onPointerMove={(e) => movePress(e, 'own', laneIdx)}
              onPointerEnter={(e) => movePress(e, 'own', laneIdx)}
              onPointerLeave={() => {
                if (!pressRef.current) setHovered(null);
              }}
              onPointerUp={(e) => endPress(e)}
              onPointerCancel={(e) => endPress(e, true)}
              onLostPointerCapture={(e) => {
                if (pressRef.current?.id === e.pointerId) endPress(e, true);
              }}
            >
              {lane.map((item) => {
                const leftPct = pct(item.start);
                const widthPct = pct(item.end) - leftPct;
                const isHeld = popover?.kind === 'own' && popover.index === item.flatIndex;
                const isHovered = hovered?.kind === 'own' && hovered.index === item.flatIndex;
                return (
                  <button
                    key={item.id}
                    ref={(el) => {
                      ownButtonsRef.current[item.flatIndex] = el;
                    }}
                    type="button"
                    className="section-strip-own-item"
                    aria-label={duplicateOwnNames.has(item.name)
                      ? `Loop ${item.name}, ${formatTime(item.start)} to ${formatTime(item.end)}`
                      : `Loop ${item.name}`}
                    aria-pressed={looping(item.start, item.end)}
                    onClick={(e) => handleMarkClick(e, 'own', item.flatIndex)}
                    onKeyDown={(e) => handleOwnKeyDown(e, item.flatIndex)}
                    onFocus={() => {
                      if (!pointerFocusRef.current && !popover) {
                        setFocused({ kind: 'own', index: item.flatIndex });
                      }
                    }}
                    onBlur={() => {
                      setFocused((prev) =>
                        prev?.kind === 'own' && prev.index === item.flatIndex ? null : prev,
                      );
                    }}
                    data-own-index={item.flatIndex}
                    data-hovered={isHovered ? 'true' : undefined}
                    data-held={isHeld ? 'true' : undefined}
                    style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                  >
                    <span className="section-strip-own-bar" />
                    <span className="section-strip-own-name">{item.name}</span>
                  </button>
                );
              })}

              {renderOwnLaneOverlay(laneIdx)}
            </div>
          ))}
        </div>
      )}
    </>
  );
}
