import type { PhaseObjective, PhaseObjectiveView } from '@athlete-panel/contracts';

type Measure = PhaseObjective['measure'];
export function objectiveNumber(value: number, unit: string) {
  return String(value) + (unit === '%' ? '' : ' ') + unit;
}
export function objectiveTarget(m: Measure) {
  if (m.kind === 'qualitative') return m.check;
  return (
    (m.direction === 'range' ? m.target + '–' : m.direction === 'lower' ? '≤' : '≥') +
    objectiveNumber(m.upper ?? m.target, m.unit)
  );
}
export function outcomeDelta(amount: number, unit: string) {
  const value = Number(amount.toFixed(9));
  return {
    value,
    unit: unit === '%' ? (Math.abs(value) === 1 ? 'percentage point' : 'percentage points') : unit,
  };
}
export function objectiveDeltaLabel(delta: PhaseObjectiveView['delta']) {
  if (!delta) return '';
  return (
    (delta.value < 0 ? '−' : delta.value > 0 ? '+' : '') +
    objectiveNumber(Math.abs(delta.value), delta.unit)
  );
}
export function objectiveView(
  objective: PhaseObjective,
  ownerPath: string,
  issue?: 'changed' | 'withheld',
  reason?: string,
): PhaseObjectiveView {
  const m = objective.measure;
  if (issue === 'withheld')
    return {
      objective: {
        ...objective,
        source: null,
        race: null,
        rationale: '',
        method: 'Review method withheld with the source.',
        measure: m.kind === 'measurable' ? { ...m, baseline: null } : m,
      },
      ownerPath,
      evidenceStatus: issue,
      delta: null,
      eligibility: 'Supporting evidence is outside shared access. No comparison is available.',
    };
  const evidenceStatus =
    issue ??
    (m.kind === 'qualitative'
      ? 'qualitative'
      : m.baseline === null
        ? 'awaiting-measurement'
        : objective.source?.kind === 'benchmark'
          ? 'current'
          : 'reported');
  const eligibility =
    objective.status === 'retired'
      ? 'Retired objective. No further check is due.'
      : issue
        ? (reason || 'Evidence changed.') + ' Recheck before comparing.'
        : m.kind === 'qualitative'
          ? 'Use the stated check in the review window. No numeric result.'
          : m.baseline === null
            ? 'Awaiting measurement. Record a baseline using the test protocol.'
            : objective.source?.kind === 'benchmark'
              ? 'Use an eligible completed attempt on the same benchmark protocol version in the review window.'
              : 'Owner-reported baseline. Repeat the stated protocol with the same units in the review window.';
  let delta: PhaseObjectiveView['delta'] = null;
  if (m.kind === 'measurable' && m.baseline !== null) {
    const target =
      m.direction === 'range' ? Math.max(m.target, Math.min(m.baseline, m.upper!)) : m.target;
    delta = outcomeDelta(target - m.baseline, m.unit);
  }
  return { objective, ownerPath, evidenceStatus, eligibility, delta };
}
