import type { WorkoutStep } from '@athlete-panel/contracts';

type Interval = Exclude<WorkoutStep, { kind: 'repeat' }>;

function powerTarget(target: NonNullable<Interval['target']>, ftp?: number | null) {
  if (target.kind === 'powerWatts') {
    const watts = target.min === target.max ? [target.min] : [target.min, target.max];
    return { watts, percentages: null };
  }
  if (target.kind !== 'powerRampPercentFtp' && target.kind !== 'powerPercentFtp') return null;
  const percentages =
    target.kind === 'powerRampPercentFtp'
      ? [target.startPercent, target.endPercent]
      : [target.percent];
  const watts = ftp ? percentages.map((percent) => (percent * ftp) / 100) : null;
  return { watts, percentages };
}

// An elapsed clock is only defined for a flat sequence of timed power steps.
export function timedPowerPlan(steps: WorkoutStep[], ftp?: number | null) {
  const phases: { kind: Interval['kind']; duration: number }[] = [];
  const rows = [];
  let elapsed = 0;
  for (const step of steps) {
    if (step.kind === 'repeat' || step.endsOnLapButton || !step.durationSeconds || !step.target)
      return null;
    const power = powerTarget(step.target, ftp);
    if (!power) return null;
    const start = elapsed;
    elapsed += step.durationSeconds;
    if (!Number.isInteger(elapsed)) return null;
    rows.push({ step, start, end: elapsed, ...power });
    const last = phases.at(-1);
    if (last?.kind === step.kind) last.duration += step.durationSeconds;
    else phases.push({ kind: step.kind, duration: step.durationSeconds });
  }
  return rows.length ? { rows, phases } : null;
}
