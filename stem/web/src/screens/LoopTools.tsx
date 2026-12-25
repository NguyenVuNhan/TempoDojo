import { useId, useRef, useState } from 'react';
import { IconButton } from '../Icon';
import { formatExact, parseTime, type Edge } from '../loop';
import type { Range } from '../types';

function TimeField({
  id,
  value,
  onCommit,
}: {
  id: string;
  value: number | null;
  onCommit: (seconds: number, confirmed: boolean) => void;
}) {
  const formatted = value === null ? '' : formatExact(value);
  const [draft, setDraft] = useState<string | null>(null);
  // Mirror in a ref so a blur immediately after Enter sees the cleared draft.
  const draftRef = useRef<string | null>(null);

  const updateDraft = (next: string | null) => {
    draftRef.current = next;
    setDraft(next);
  };

  const commit = (confirmed: boolean) => {
    const text = draftRef.current;
    if (text === null) return;
    updateDraft(null);
    if (text.trim() === formatted) return;
    const seconds = parseTime(text);
    if (seconds !== null) onCommit(seconds, confirmed);
  };

  return (
    <input
      id={id}
      type="text"
      disabled={value === null}
      value={value === null ? '' : (draft ?? formatted)}
      onChange={(event) => updateDraft(event.target.value)}
      onBlur={() => commit(false)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          commit(true);
          // So that the keys work again.
          event.currentTarget.blur();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          updateDraft(null);
          event.currentTarget.blur();
        }
      }}
    />
  );
}

type LoopToolsProps = {
  loop: Range | null;
  snap: boolean;
  onSnap: () => void;
  canUndo: boolean;
  onUndo: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onZoomLoop: () => void;
  onWholeSong: () => void;
  onStep: (edge: Edge, direction: -1 | 1) => void;
  onHere: (edge: Edge) => void;
  /** `confirmed` when Enter was pressed, not when the field was just left. */
  onType: (field: Edge | 'length', seconds: number, confirmed: boolean) => void;
  message: string | null;
  messageId?: number;
};

/** The phone layout. */
export function LoopTools({
  loop,
  snap,
  onSnap,
  canUndo,
  onUndo,
  onZoomIn,
  onZoomOut,
  onZoomLoop,
  onWholeSong,
  onStep,
  onHere,
  onType,
  message,
  messageId = 0,
}: LoopToolsProps) {
  const startId = useId();
  const endId = useId();
  const lengthId = useId();
  const hasLoop = loop !== null;

  return (
    <div className="loop-tools">
      <div className="loop-tools-row">
        <IconButton
          icon="snap"
          label="Snap to beats"
          className={snap ? 'on' : undefined}
          aria-pressed={snap}
          onClick={onSnap}
        />
        <IconButton icon="undo" label="Undo (Ctrl+Z)" disabled={!canUndo} onClick={onUndo} />
        <IconButton icon="zoomOut" label="Zoom out (-)" onClick={onZoomOut} />
        <IconButton icon="zoomIn" label="Zoom in (=)" onClick={onZoomIn} />
        <IconButton icon="zoomLoop" label="Zoom to loop" disabled={!hasLoop} onClick={onZoomLoop} />
        <IconButton icon="wholeSong" label="Whole song" onClick={onWholeSong} />
      </div>

      <div className="loop-tools-row">
        <div className="loop-field">
          <label htmlFor={startId}>Start</label>
          <TimeField
            id={startId}
            value={loop ? loop.a : null}
            onCommit={(seconds, confirmed) => onType('a', seconds, confirmed)}
          />
          <IconButton
            icon="earlier"
            label="Start earlier"
            disabled={!hasLoop}
            onClick={() => onStep('a', -1)}
          />
          <IconButton
            icon="later"
            label="Start later"
            disabled={!hasLoop}
            onClick={() => onStep('a', 1)}
          />
          <IconButton icon="startHere" label="Start here (I)" onClick={() => onHere('a')} />
        </div>

        <div className="loop-field">
          <label htmlFor={endId}>End</label>
          <TimeField
            id={endId}
            value={loop ? loop.b : null}
            onCommit={(seconds, confirmed) => onType('b', seconds, confirmed)}
          />
          <IconButton
            icon="earlier"
            label="End earlier"
            disabled={!hasLoop}
            onClick={() => onStep('b', -1)}
          />
          <IconButton
            icon="later"
            label="End later"
            disabled={!hasLoop}
            onClick={() => onStep('b', 1)}
          />
          <IconButton icon="endHere" label="End here (O)" onClick={() => onHere('b')} />
        </div>

        <div className="loop-field">
          <label htmlFor={lengthId}>Length</label>
          <TimeField
            id={lengthId}
            value={loop ? loop.b - loop.a : null}
            onCommit={(seconds, confirmed) => onType('length', seconds, confirmed)}
          />
        </div>
      </div>

      <div className="loop-message" role="status">
        {message && <span key={messageId}>{message}</span>}
      </div>
    </div>
  );
}

/** The PC layout: the view on the left, under the names; the loop's times under the tracks. */
export function LoopBar({
  loop,
  snap,
  onSnap,
  canUndo,
  onUndo,
  onZoomIn,
  onZoomOut,
  onZoomLoop,
  onWholeSong,
  onStep,
  onHere,
  onType,
  message,
  messageId = 0,
}: LoopToolsProps) {
  const startId = useId();
  const endId = useId();
  const lengthId = useId();
  const hasLoop = loop !== null;

  const time = (edge: Edge, id: string, name: 'Start' | 'End') => (
    <>
      <label htmlFor={id}>{name}</label>
      <span className="loop-bar-joined">
        <IconButton
          icon="earlier"
          label={`${name} earlier`}
          disabled={!hasLoop}
          onClick={() => onStep(edge, -1)}
        />
        <TimeField
          id={id}
          value={loop ? loop[edge] : null}
          onCommit={(seconds, confirmed) => onType(edge, seconds, confirmed)}
        />
        <IconButton
          icon="later"
          label={`${name} later`}
          disabled={!hasLoop}
          onClick={() => onStep(edge, 1)}
        />
      </span>
    </>
  );
  const here = (edge: Edge, name: string) => (
    <button type="button" aria-label={name} title={name} onClick={() => onHere(edge)}>
      {edge === 'a' ? 'Start here' : 'End here'}
    </button>
  );

  return (
    <div className="loop-bar">
      <div className="loop-bar-view">
        <IconButton
          icon="snap"
          label="Snap to beats"
          className={snap ? 'on' : undefined}
          aria-pressed={snap}
          onClick={onSnap}
        />
        <IconButton icon="undo" label="Undo (Ctrl+Z)" disabled={!canUndo} onClick={onUndo} />
        <span className="loop-bar-joined">
          <IconButton icon="zoomOut" label="Zoom out (-)" onClick={onZoomOut} />
          <IconButton icon="zoomIn" label="Zoom in (=)" onClick={onZoomIn} />
          <button type="button" aria-label="Zoom to loop" title="Zoom to loop" disabled={!hasLoop} onClick={onZoomLoop}>
            Loop
          </button>
          <button type="button" aria-label="Whole song" title="Whole song" onClick={onWholeSong}>
            Song
          </button>
        </span>
      </div>

      <div className="loop-bar-times">
        <div className="loop-bar-time">
          {time('a', startId, 'Start')}
          {here('a', 'Start here (I)')}
        </div>
        <div className="loop-bar-time loop-bar-length">
          <label htmlFor={lengthId}>Length</label>
          <TimeField
            id={lengthId}
            value={loop ? loop.b - loop.a : null}
            onCommit={(seconds, confirmed) => onType('length', seconds, confirmed)}
          />
        </div>
        <div className="loop-bar-time">
          {here('b', 'End here (O)')}
          {time('b', endId, 'End')}
        </div>
      </div>

      <div className="loop-message" role="status">
        {message && <span key={messageId}>{message}</span>}
      </div>
    </div>
  );
}
