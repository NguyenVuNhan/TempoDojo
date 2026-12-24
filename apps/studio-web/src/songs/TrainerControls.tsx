import type { LoopTrainer } from '@tempodojo/core-songlab';
import { NumberField } from '@tempodojo/ui-kit';
import './sections.css';

export const DEFAULT_TRAINER: LoopTrainer = {
  startPercent: 60,
  targetPercent: 100,
  stepPercent: 5,
  everyPasses: 2,
};

/** For players that only offer some speeds. */
export const DEFAULT_RATE_TRAINER: LoopTrainer = { startPercent: 50, targetPercent: 100, stepPercent: 25, everyPasses: 2 };

export interface TrainerControlsProps {
  /** The only speeds there are, in percent and in order: the trainer then goes from one to the next. */
  rates?: number[];
  trainer: LoopTrainer | null;
  onChange: (t: LoopTrainer | null) => void;
}

function RateSelect({ rates, value, onChange }: { rates: number[]; value: number; onChange: (rate: number) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(Number(e.target.value))}>
      {rates.map((rate) => (
        <option key={rate} value={rate}>
          {rate} %
        </option>
      ))}
    </select>
  );
}

/** Toggle and 2×2 numeric controls for the progressive-tempo loop trainer. */
export function TrainerControls({ trainer, onChange, rates }: TrainerControlsProps) {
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
        if (rates) {
          const [low, high] = [trainer.startPercent, trainer.targetPercent].sort((x, y) => x - y);
          const steps = rates.filter((r) => r >= low && r <= high);
          return `${(down ? steps.reverse() : steps).join(' → ')} %, ${freq}.`;
        }
        return `Starts at ${trainer.startPercent} %, ${sign}${trainer.stepPercent} % ${freq}, ${dir} ${trainer.targetPercent} %.`;
      })()
    : null;

  return (
    <div className="trainer-controls">
      <label className="check">
        <input
          type="checkbox"
          checked={trainer !== null}
          onChange={(e) => onChange(e.target.checked ? (rates ? DEFAULT_RATE_TRAINER : DEFAULT_TRAINER) : null)}
        />
        <span>Loop trainer</span>
      </label>

      {trainer !== null && (
        <>
          <div className="num-row">
            <label className="num">
              <span>Start %</span>
              {rates ? (
                <RateSelect rates={rates} value={trainer.startPercent} onChange={(startPercent) => set({ startPercent })} />
              ) : (
                <NumberField min={25} max={200} value={trainer.startPercent} onCommit={(startPercent) => set({ startPercent })} />
              )}
            </label>
            <label className="num">
              <span>Target %</span>
              {rates ? (
                <RateSelect rates={rates} value={trainer.targetPercent} onChange={(targetPercent) => set({ targetPercent })} />
              ) : (
                <NumberField min={25} max={200} value={trainer.targetPercent} onCommit={(targetPercent) => set({ targetPercent })} />
              )}
            </label>
            {!rates && (
              <label className="num">
                <span>Step %</span>
                <NumberField min={1} max={50} value={trainer.stepPercent} onCommit={(stepPercent) => set({ stepPercent })} />
              </label>
            )}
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
