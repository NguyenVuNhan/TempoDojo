import type { LoopTrainer } from '@tempodojo/core-songlab';
import { NumberField } from '@tempodojo/ui-kit';
import './sections.css';

export const DEFAULT_TRAINER: LoopTrainer = {
  startPercent: 60,
  targetPercent: 100,
  stepPercent: 5,
  everyPasses: 2,
};

export interface TrainerControlsProps {
  trainer: LoopTrainer | null;
  onChange: (t: LoopTrainer | null) => void;
}

/** Toggle and 2×2 numeric controls for the progressive-tempo loop trainer. */
export function TrainerControls({ trainer, onChange }: TrainerControlsProps) {
  const set = (patch: Partial<LoopTrainer>) => {
    if (trainer) onChange({ ...trainer, ...patch });
  };

  const summary = trainer
    ? (() => {
        const down = trainer.targetPercent < trainer.startPercent;
        const sign = down ? '\u2212' : '+';
        const dir = down ? 'down to' : 'up to';
        const freq =
          trainer.everyPasses === 1
            ? 'every pass'
            : `every ${trainer.everyPasses} passes`;
        return `Starts at ${trainer.startPercent} %, ${sign}${trainer.stepPercent} % ${freq}, ${dir} ${trainer.targetPercent} %.`;
      })()
    : null;

  return (
    <div className="trainer-controls">
      <label className="check">
        <input
          type="checkbox"
          checked={trainer !== null}
          onChange={(e) => onChange(e.target.checked ? DEFAULT_TRAINER : null)}
        />
        <span>Loop trainer</span>
      </label>

      {trainer !== null && (
        <>
          <div className="num-row">
            <label className="num">
              <span>Start %</span>
              <NumberField min={25} max={200} value={trainer.startPercent} onCommit={(startPercent) => set({ startPercent })} />
            </label>
            <label className="num">
              <span>Target %</span>
              <NumberField min={25} max={200} value={trainer.targetPercent} onCommit={(targetPercent) => set({ targetPercent })} />
            </label>
            <label className="num">
              <span>Step %</span>
              <NumberField min={1} max={50} value={trainer.stepPercent} onCommit={(stepPercent) => set({ stepPercent })} />
            </label>
            <label className="num">
              <span>Every N passes</span>
              <NumberField min={1} max={32} value={trainer.everyPasses} onCommit={(everyPasses) => set({ everyPasses })} />
            </label>
          </div>
          <p className="trainer-summary">{summary}</p>
        </>
      )}
    </div>
  );
}
