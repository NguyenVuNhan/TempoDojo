import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import { placeBubble, type PopoverDescription } from './section-marks';

interface AnchoredBubbleProps {
  railRef: RefObject<HTMLDivElement | null>;
  /** Horizontal centre of the target mark, as a percentage (0–100) of the rail width. */
  anchorPct: number;
  className: string;
  role?: 'dialog' | 'tooltip';
  ariaLabelledBy?: string;
  bubbleRef?: RefObject<HTMLDivElement | null>;
  children: ReactNode;
}

/** Shared placement layer for tooltips and popovers: centred on the mark, pushed inside the screen, pointer over the mark. */
function AnchoredBubble({
  railRef,
  anchorPct,
  className,
  role,
  ariaLabelledBy,
  bubbleRef,
  children,
}: AnchoredBubbleProps) {
  const localRef = useRef<HTMLDivElement>(null);
  const elRef = bubbleRef ?? localRef;
  const [coords, setCoords] = useState<{ left: number; arrowLeft: number } | null>(null);

  useLayoutEffect(() => {
    const measure = () => {
      const rail = railRef.current;
      const el = elRef.current;
      if (!rail || !el) return;
      const railRect = rail.getBoundingClientRect();
      const bubbleWidth = el.offsetWidth || el.getBoundingClientRect().width;
      const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
      if (railRect.width <= 0 || bubbleWidth <= 0 || viewportWidth <= 0) {
        setCoords(null);
        return;
      }
      const gutter = Math.max(18, Math.min(32, viewportWidth * 0.048));
      const anchorX = (anchorPct / 100) * railRect.width;
      const next = placeBubble(anchorX, bubbleWidth, railRect.left, viewportWidth, gutter);
      setCoords((prev) =>
        prev && Math.abs(prev.left - next.left) < 0.5 && Math.abs(prev.arrowLeft - next.arrowLeft) < 0.5
          ? prev
          : next,
      );
    };

    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [railRef, elRef, anchorPct, children]);

  const style: CSSProperties = coords
    ? { left: `${coords.left}px` }
    : { left: `${anchorPct}%`, transform: 'translateX(-50%)' };

  const arrowStyle: CSSProperties = coords ? { left: `${coords.arrowLeft}px` } : { left: '50%' };

  return (
    <div
      ref={elRef}
      role={role}
      aria-labelledby={ariaLabelledBy}
      className={className}
      style={style}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {children}
      <span className="section-bubble-arrow" style={arrowStyle} aria-hidden="true" />
    </div>
  );
}

export interface SectionTooltipProps {
  railRef: RefObject<HTMLDivElement | null>;
  anchorPct: number;
  title: string;
  times?: string;
  hint?: string;
}

export function SectionTooltip({ railRef, anchorPct, title, times, hint }: SectionTooltipProps) {
  return (
    <AnchoredBubble railRef={railRef} anchorPct={anchorPct} role="tooltip" className="section-tooltip">
      <span className="section-tooltip-body">
        <span className="section-tooltip-title">{title}</span>
        {hint && <em className="section-tooltip-hint">{hint}</em>}
      </span>
      {times && <span className="section-tooltip-times">{times}</span>}
    </AnchoredBubble>
  );
}

export interface SectionPopoverProps {
  railRef: RefObject<HTMLDivElement | null>;
  popoverRef: RefObject<HTMLDivElement | null>;
  anchorPct: number;
  title: string;
  description: PopoverDescription;
  looping: boolean;
  hasPrev: boolean;
  hasNext: boolean;
  focusMain: boolean;
  onPrev: () => void;
  onNext: () => void;
  onToggleLoop: () => void;
}

export function SectionPopover({
  railRef,
  popoverRef,
  anchorPct,
  title,
  description,
  looping,
  hasPrev,
  hasNext,
  focusMain,
  onPrev,
  onNext,
  onToggleLoop,
}: SectionPopoverProps) {
  const titleId = useId();
  const mainBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (focusMain) {
      mainBtnRef.current?.focus({ preventScroll: true });
    }
  }, [focusMain]);

  return (
    <AnchoredBubble
      railRef={railRef}
      bubbleRef={popoverRef}
      anchorPct={anchorPct}
      role="dialog"
      ariaLabelledBy={titleId}
      className="section-popover"
    >
      <h3 id={titleId} className="section-popover-title">
        {title}
      </h3>
      <div className="section-popover-span">
        <p className="section-popover-times">{description.times}</p>
        {description.lengthLine && <p className="section-popover-length">{description.lengthLine}</p>}
      </div>
      {description.details.length > 0 && (
        <ul className="section-popover-details">
          {description.details.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
      )}
      <div className="section-popover-actions">
        <button
          type="button"
          className="section-popover-nav"
          aria-label="Previous section"
          disabled={!hasPrev}
          onClick={onPrev}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M15 6l-6 6 6 6" />
          </svg>
        </button>
        <button
          ref={mainBtnRef}
          type="button"
          className="section-popover-loop"
          aria-pressed={looping}
          onClick={onToggleLoop}
        >
          {looping ? 'Stop loop' : 'Loop'}
        </button>
        <button
          type="button"
          className="section-popover-nav"
          aria-label="Next section"
          disabled={!hasNext}
          onClick={onNext}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M9 6l6 6-6 6" />
          </svg>
        </button>
      </div>
    </AnchoredBubble>
  );
}
