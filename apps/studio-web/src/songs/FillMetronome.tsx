import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';

export interface FillMetronomeData {
  on: boolean;
  bpm: number | null;
  /** 0–100; remembered click volume. */
  volume: number;
  onToggle: () => void;
  onPreviewVolume: (value: number) => void;
  onCommitVolume: (value: number) => void;
}

export interface FillMetronomeProps extends FillMetronomeData {
  turned?: boolean;
  dimmed?: boolean;
  onHoldChange?: (held: boolean) => void;
}

const STEP = 5;
const KEY_COMMIT_MS = 600;
const DOCKED_GAP = 8;
const DOCKED_MIN_WITH_BPM = 160;
const DOCKED_MIN_NO_BPM = 120;
const clamp = (value: number) => Math.min(100, Math.max(0, Math.round(value)));

/** Slim top-center fullscreen metronome group: [Icon] [BPM] [Volume]. */
export function FillMetronome({
  on,
  bpm,
  volume,
  turned = false,
  dimmed = false,
  onToggle,
  onPreviewVolume,
  onCommitVolume,
  onHoldChange,
}: FillMetronomeProps) {
  const [draft, setDraft] = useState<number | null>(null);
  const [crowded, setCrowded] = useState(false);
  const groupRef = useRef<HTMLDivElement>(null);
  const pointerRef = useRef<number | null>(null);
  const lastRef = useRef<number | null>(null);
  const pendingKeyRef = useRef<number | null>(null);
  const keyTimerRef = useRef<number | null>(null);
  const crowdedRef = useRef(false);
  const holdRef = useRef(onHoldChange);
  holdRef.current = onHoldChange;
  const commitRef = useRef(onCommitVolume);
  commitRef.current = onCommitVolume;

  const commitActiveDrag = () => {
    if (pointerRef.current === null) return;
    pointerRef.current = null;
    const finalValue = lastRef.current;
    lastRef.current = null;
    holdRef.current?.(false);
    if (finalValue !== null) commitRef.current(finalValue);
  };

  const flushKeyCommit = (resetDraft: boolean) => {
    if (keyTimerRef.current !== null) {
      window.clearTimeout(keyTimerRef.current);
      keyTimerRef.current = null;
    }
    if (pendingKeyRef.current !== null) {
      const value = pendingKeyRef.current;
      pendingKeyRef.current = null;
      commitRef.current(value);
    }
    if (resetDraft && pointerRef.current === null) setDraft(null);
  };

  useEffect(
    () => () => {
      commitActiveDrag();
      flushKeyCommit(false);
    },
    [],
  );

  useLayoutEffect(() => {
    const group = groupRef.current;
    const screen = group?.closest<HTMLElement>('.song-screen');
    if (!group || !screen) return;

    const minNeeded = bpm !== null ? DOCKED_MIN_WITH_BPM : DOCKED_MIN_NO_BPM;
    const measure = () => {
      const docked = screen.getAttribute('data-docked') === 'true';
      let nextCrowded = false;
      if (docked) {
        const scrim = screen.querySelector<HTMLElement>('.fill-scrim');
        const stageWidth = scrim?.offsetWidth ?? 0;
        if (stageWidth > 0) {
          const fillLeft = screen.querySelector<HTMLElement>('.fill-left');
          const settingsBtn = fillLeft?.querySelector<HTMLElement>('.fill-btn--settings');
          const fillRight = screen.querySelector<HTMLElement>('.fill-right');
          const videoBtn = fillRight?.querySelector<HTMLElement>('.song-view');
          const leftClear =
            fillLeft && settingsBtn ? fillLeft.offsetLeft + settingsBtn.offsetLeft + settingsBtn.offsetWidth + DOCKED_GAP : 0;
          const rightEdge =
            fillRight && videoBtn ? fillRight.offsetLeft + videoBtn.offsetLeft - DOCKED_GAP : stageWidth;
          const rightClear = stageWidth - rightEdge;
          const available = stageWidth - 2 * Math.max(leftClear, rightClear);
          nextCrowded = available < minNeeded;
        }
      }
      if (nextCrowded && !crowdedRef.current) {
        commitActiveDrag();
        flushKeyCommit(true);
      }
      crowdedRef.current = nextCrowded;
      setCrowded(nextCrowded);
    };

    measure();
    window.addEventListener('resize', measure);
    const mutation =
      typeof MutationObserver !== 'undefined'
        ? new MutationObserver(measure)
        : null;
    mutation?.observe(screen, { attributes: true, attributeFilter: ['data-docked'] });
    const resize = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (resize) {
      resize.observe(screen);
      const scrim = screen.querySelector('.fill-scrim');
      const settingsBtn = screen.querySelector('.fill-btn--settings');
      const videoBtn = screen.querySelector('.song-view');
      if (scrim) resize.observe(scrim);
      if (settingsBtn) resize.observe(settingsBtn);
      if (videoBtn) resize.observe(videoBtn);
    }

    return () => {
      window.removeEventListener('resize', measure);
      mutation?.disconnect();
      resize?.disconnect();
    };
  }, [bpm]);

  const displayOn = draft !== null ? draft > 0 : on;
  const displayVolume = draft !== null ? draft : on ? clamp(volume) : 0;

  const valueFromPointer = (e: PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const pad = 9;
    const rawFrom = turned ? rect.top : rect.left;
    const rawSize = turned ? rect.height : rect.width;
    const size = rawSize - pad * 2;
    if (size <= 0) return displayVolume;
    const axis = turned ? e.clientY : e.clientX;
    const pct = clamp(((axis - (rawFrom + pad)) / size) * 100);
    return pct <= 2 ? 0 : pct >= 98 ? 100 : pct;
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    pointerRef.current = e.pointerId;
    onHoldChange?.(true);
    const next = valueFromPointer(e);
    lastRef.current = next;
    setDraft(next);
    onPreviewVolume(next);
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (pointerRef.current !== e.pointerId) return;
    e.stopPropagation();
    const next = valueFromPointer(e);
    if (next === lastRef.current) return;
    lastRef.current = next;
    setDraft(next);
    onPreviewVolume(next);
  };

  const finishDrag = (e: PointerEvent<HTMLDivElement>) => {
    if (pointerRef.current !== e.pointerId) return;
    e.stopPropagation();
    pointerRef.current = null;
    const finalValue = lastRef.current;
    lastRef.current = null;
    setDraft(null);
    onHoldChange?.(false);
    if (finalValue !== null) onCommitVolume(finalValue);
  };

  const isVolumeKey = (key: string) =>
    key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowLeft' || key === 'ArrowDown' || key === 'Home' || key === 'End';

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const base = pendingKeyRef.current ?? displayVolume;
    let next: number | null = null;
    switch (e.key) {
      case 'ArrowRight':
      case 'ArrowUp':
        next = clamp(base + STEP);
        break;
      case 'ArrowLeft':
      case 'ArrowDown':
        next = clamp(base - STEP);
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = 100;
        break;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
    pendingKeyRef.current = next;
    setDraft(next);
    onPreviewVolume(next);
    if (keyTimerRef.current !== null) window.clearTimeout(keyTimerRef.current);
    keyTimerRef.current = window.setTimeout(() => flushKeyCommit(true), KEY_COMMIT_MS);
  };

  const onKeyUp = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!isVolumeKey(e.key)) return;
    flushKeyCommit(true);
  };

  const sliderStyle = {
    '--fill': `${displayVolume}%`,
    '--fill-ratio': String(displayVolume / 100),
  } as CSSProperties;

  return (
    <div
      ref={groupRef}
      className="fill-metronome"
      data-dimmed={dimmed ? 'true' : undefined}
      data-crowded={crowded ? 'true' : undefined}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        role="switch"
        className="fill-metro-toggle"
        aria-label="Click"
        aria-checked={displayOn}
        onClick={onToggle}
      >
        <span className="fill-face">
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M6 20L10 4h4l4 16H6z" />
            <path d="M12 16l4-9" />
            <path d="M8 16h8" />
            {!displayOn && <path className="fill-off" d="M3 22L21 2" />}
          </svg>
        </span>
      </button>

      {bpm !== null && (
        <>
          <span className="fill-metro-bpm" aria-hidden="true">
            {bpm}
          </span>
          <span className="fill-access">{`${bpm} BPM`}</span>
        </>
      )}

      <div
        role="slider"
        tabIndex={0}
        className="fill-metro-slider"
        data-muted={!displayOn ? 'true' : undefined}
        style={sliderStyle}
        aria-label="Click volume"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={displayVolume}
        aria-valuetext={displayOn ? `${displayVolume} %` : 'Off'}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onKeyDown={onKeyDown}
        onKeyUp={onKeyUp}
        onBlur={() => flushKeyCommit(true)}
      >
        <span className="fill-metro-track" aria-hidden="true">
          <span className="fill-metro-fill" />
        </span>
        <span className="fill-metro-thumb" aria-hidden="true" />
      </div>
    </div>
  );
}
