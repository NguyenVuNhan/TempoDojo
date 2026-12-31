import { useState, type ReactNode } from 'react';
import {
  nextSpeed,
  padStep,
  SPEED_MAX,
  SPEED_MIN,
  trainerFor,
  type LoopTrainer,
  type SpeedSteps,
} from '@tempodojo/core-songlab';
import { NumberField } from '@tempodojo/ui-kit';

import { SpeedTrack, type SpeedHandle } from './SpeedTrack';
import './speed-panel.css';

export interface SpeedPanelProps {
  steps: SpeedSteps;
  /** What plays. */
  now: number;
  bpm: number | null;
  ready: boolean;
  /** The fill screen has turned the page a quarter. */
  turned?: boolean;
  /** Called when the panel appears, and again if the player turns out to have other speeds. */
  quick: () => number[];
  /** As stored: a change keeps what was not touched. */
  trainer: LoopTrainer | null;
  running: boolean;
  pass: number;
  hint?: string;
  /** The song loops between A and B, and they are not set yet. */
  noLoop?: boolean;
  onSlide: (percent: number) => void;
  onSpeed: (percent: number) => void;
  onCancel: () => void;
  onTrainer: (t: LoopTrainer | null) => void;
  /** Guitar Pro's tap button, between buttons and trainer. */
  children?: ReactNode;
}

/** What a trainer switched on starts with. */
const DEFAULT_TRAINER: LoopTrainer = { startPercent: 60, targetPercent: 100, stepPercent: 5, everyPasses: 2 };

/** The step of the trainer where the player only has some speeds. */
const STEP_LISTS = { five: [5, 10, 15, 20, 25], listed: [25, 50] };

/** The Speed sheet: the speed now, the track, the four quick speeds and the loop trainer. */
export function SpeedPanel({
  steps,
  now,
  bpm,
  ready,
  turned,
  quick,
  trainer: stored,
  running,
  pass,
  hint,
  noLoop,
  onSlide,
  onSpeed,
  onCancel,
  onTrainer,
  children,
}: SpeedPanelProps) {
  // The four are chosen when the sheet opens and stay in place until it closes, unless the speeds there are change.
  const [chosen, setChosen] = useState(() => ({ steps, four: quick() }));
  if (chosen.steps !== steps) setChosen({ steps, four: quick() });
  /** A bracket under the finger; the trainer hears of it on letting go. */
  const [draft, setDraft] = useState<Partial<{ startPercent: number; targetPercent: number }>>({});

  /** The stored trainer as this player plays it. */
  const trainer = stored && trainerFor(stored, steps);
  const moved = trainer && { ...trainer, ...draft };
  const range = running && moved ? { start: moved.startPercent, target: moved.targetPercent } : null;
  const size = padStep(steps);
  const patch = (which: Exclude<SpeedHandle, 'speed'>, percent: number) => ({
    [`${which}Percent`]: percent,
  });
  const set = (more: Partial<LoopTrainer>) => {
    if (stored) onTrainer({ ...stored, ...more });
  };

  const pad = (dir: 1 | -1) => {
    const off = !ready || (dir > 0 ? now >= SPEED_MAX : now <= SPEED_MIN);
    return (
      <button
        type="button"
        className="speed-pad"
        aria-label={`${dir > 0 ? 'Faster' : 'Slower'} by ${size} %`}
        aria-disabled={off}
        onClick={() => !off && onSpeed(nextSpeed(now, dir, steps))}
      >
        {dir > 0 ? '+' : '\u2212'}
        {size}
      </button>
    );
  };
  const end = (percent: number, label: string) => (
    <div className="speed-end">
      <span>{percent} %</span>
      <small>{label}</small>
    </div>
  );

  const summary = () => {
    if (!trainer) return null;
    if (noLoop) return 'Set A and B on the timeline to start the trainer.';
    if (!running) return 'Turn on Loop to start the trainer.';
    const { startPercent: from, targetPercent: to, stepPercent, everyPasses } = trainer;
    const every = everyPasses === 1 ? 'pass' : `${everyPasses} passes`;
    return `${from <= to ? 'Up' : 'Down'} from ${from} % to ${to} %, ${stepPercent} % every ${every}. Pass ${pass + 1} now.`;
  };

  const stepList = () => {
    if (steps === 'fine' || !trainer) return null;
    const list = STEP_LISTS[steps];
    // A step stored elsewhere is shown as it is.
    return list.includes(trainer.stepPercent) ? list : [...list, trainer.stepPercent].sort((a, b) => a - b);
  };
  const list = stepList();

  return (
    <div className="speed-panel">
      <div className="field">
        <div className="speed-now">
          {range ? end(range.start, 'Start') : pad(-1)}
          <div className="speed-big">
            <output>{now} %</output>
            {bpm !== null && <span>{Math.round((bpm * now) / 100)} BPM</span>}
          </div>
          {range ? end(range.target, 'Target') : pad(1)}
        </div>
        <SpeedTrack
          steps={steps}
          now={now}
          range={range}
          disabled={!ready}
          turned={turned}
          bpm={bpm}
          onSlide={(which, percent) => {
            if (which === 'speed') onSlide(percent);
            else setDraft(patch(which, percent));
          }}
          onDone={(which, percent) => {
            if (which === 'speed') return onSpeed(percent);
            setDraft({});
            set(patch(which, percent));
          }}
          onCancel={() => {
            // A bracket was never given away, so only the speed has to go back.
            if (Object.keys(draft).length) setDraft({});
            else onCancel();
          }}
        />
        <div className="speed-quick" role="group" aria-label="Quick speeds">
          {chosen.four.map((percent) => (
            <button
              key={percent}
              type="button"
              aria-pressed={!running && now === percent}
              aria-disabled={running || !ready}
              onClick={() => !running && ready && onSpeed(percent)}
            >
              {percent} %
            </button>
          ))}
        </div>
        {hint && <p className="speed-hint">{hint}</p>}
      </div>
      {children}
      <div className="field">
        <label className="check">
          <input
            type="checkbox"
            checked={trainer !== null}
            onChange={(e) => onTrainer(e.target.checked ? trainerFor(DEFAULT_TRAINER, steps) : null)}
          />
          <span>Loop trainer</span>
        </label>
        {trainer && (
          <>
            <div className="num-row">
              <label className="num">
                <span>Step %</span>
                {list ? (
                  <select value={trainer.stepPercent} onChange={(e) => set({ stepPercent: Number(e.target.value) })}>
                    {list.map((step) => (
                      <option key={step} value={step}>
                        {step} %
                      </option>
                    ))}
                  </select>
                ) : (
                  <NumberField
                    min={1}
                    max={50}
                    value={trainer.stepPercent}
                    onCommit={(stepPercent) => set({ stepPercent })}
                  />
                )}
              </label>
              <label className="num">
                <span>Every N passes</span>
                <NumberField
                  min={1}
                  max={32}
                  value={trainer.everyPasses}
                  onCommit={(everyPasses) => set({ everyPasses })}
                />
              </label>
            </div>
            <p className="speed-hint">{summary()}</p>
          </>
        )}
      </div>
    </div>
  );
}
