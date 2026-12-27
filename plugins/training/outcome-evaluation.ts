import type {
  BenchmarkAttempt,
  Completion,
  PhaseObjective,
  OutcomeAttempt,
  OutcomeSummary,
  PhaseObjectiveView,
} from '@athlete-panel/contracts';
import { objectiveTarget, outcomeDelta } from './objective-view';

export function eligibleReportedCompletion(
  objective: PhaseObjective,
  completion: Pick<Completion, 'status' | 'performedDate'> | null,
  today: string,
) {
  return (
    completion?.status === 'completed' &&
    completion.performedDate >= objective.reviewFrom &&
    completion.performedDate <= objective.reviewDate &&
    completion.performedDate <= today &&
    (!objective.source || completion.performedDate > objective.source.date)
  );
}

export function benchmarkFollowUps(
  row: PhaseObjectiveView,
  attempts: BenchmarkAttempt[],
): OutcomeAttempt[] {
  const { source, measure } = row.objective;
  if (source?.kind !== 'benchmark' || measure.kind !== 'measurable') return [];
  return attempts
    .filter((a) => a.ref.attemptId !== source.ref.attemptId)
    .map((a) => ({
      ref: a.ref,
      title: source.title,
      date: a.date,
      ownerPath: a.ownerPath,
      coverage: a.coverage,
      value: a.value,
      exclusion:
        a.ref.benchmarkId !== source.ref.benchmarkId ||
        a.ref.protocolVersion !== source.ref.protocolVersion ||
        a.unit !== measure.unit
          ? 'Different protocol or unit'
          : !a.eligible || a.value === null
            ? (a.exclusion ?? 'Missing measurement')
            : (a.ref.activityId && a.ref.activityId === source.ref.activityId) ||
                (a.ref.workoutId && a.ref.workoutId === source.ref.workoutId)
              ? 'Already used as baseline'
              : null,
    }));
}

function distance(
  value: number,
  direction: 'lower' | 'higher' | 'range',
  target: number,
  upper?: number,
) {
  if (direction !== 'lower' && value < target) return target - value;
  if (direction !== 'higher' && value > (upper ?? target)) return value - (upper ?? target);
  return 0;
}

// Stable sort preserves benchmark history's newest attachment first on the same day.
// The result is a distance to the accepted threshold or band, never a best effort.
export function evaluateOutcome(
  row: PhaseObjectiveView,
  today: string,
  candidates: OutcomeAttempt[],
  phaseRevision: number,
) {
  const { objective: o, evidenceStatus } = row;
  const { measure: m, source } = o;
  const limitations: string[] = [];
  const invalid =
    o.status !== 'active' ||
    o.phaseRevision !== phaseRevision ||
    evidenceStatus === 'changed' ||
    evidenceStatus === 'withheld';
  const attempts = candidates
    .filter((a) => a.date <= today)
    .sort((a, b) => b.date.localeCompare(a.date))
    .map((a) => ({
      ...a,
      exclusion:
        a.exclusion ??
        (a.date < o.reviewFrom || a.date > o.reviewDate
          ? 'Outside review window'
          : source && a.date <= source.date
            ? 'Not after baseline'
            : invalid
              ? 'Recheck the objective and its evidence'
              : m.kind === 'measurable' && a.value === null
                ? 'Missing measurement'
                : m.kind === 'qualitative' && !a.assessment
                  ? 'Missing athlete assessment'
                  : null),
    }));
  const eligible = attempts.filter((a) => !a.exclusion);
  const followUp = eligible[0] ?? null;
  const baseline = m.kind === 'measurable' ? m.baseline : null;
  let status: OutcomeSummary['status'] = 'insufficient evidence';
  let actualChange = null,
    remaining = null;
  if (invalid)
    limitations.push(
      evidenceStatus === 'changed'
        ? row.eligibility
        : 'Reassess the objective and its sources before comparing.',
    );
  else if (m.kind === 'qualitative') {
    status = followUp?.assessment ?? status;
    limitations.push(
      followUp ? 'Athlete assessment only.' : 'Only the athlete can answer this check.',
    );
  } else if (baseline === null)
    limitations.push('No accepted baseline. A change cannot be measured.');
  else if (followUp && followUp.value !== null) {
    const gap = (value: number) => distance(value, m.direction, m.target, m.upper);
    const left = gap(followUp.value);
    status = left === 0 ? 'met' : left < gap(baseline) ? 'progressing' : 'not met';
    actualChange = outcomeDelta(followUp.value - baseline, m.unit);
    remaining = outcomeDelta(left, m.unit);
    if (source?.kind !== 'benchmark')
      limitations.push('Athlete-reported result on the same protocol.');
  } else
    limitations.push(
      attempts.some((a) => a.exclusion === 'Skipped')
        ? 'The test was skipped. Completing workouts cannot show whether performance changed.'
        : 'No comparable follow-up. Completing workouts cannot show whether performance changed.',
    );
  if (today < o.reviewDate)
    limitations.push(
      today < o.reviewFrom
        ? 'The review window has not opened.'
        : 'The review window is still open.',
    );
  const rule =
    'Use the latest ' +
    (m.kind === 'qualitative' ? 'athlete assessment' : 'complete test on the accepted protocol') +
    ' from ' +
    o.reviewFrom +
    ' through ' +
    o.reviewDate +
    (source ? ' after the baseline day' : '') +
    (source?.kind === 'benchmark'
      ? '. For ties use the newest attachment.'
      : '. One answer per day.');
  const summary: OutcomeSummary = {
    version: 1,
    title: o.title,
    ownerPath: row.ownerPath,
    status,
    baseline,
    baselinePath: source?.ownerPath ?? null,
    target: objectiveTarget(m),
    unit: m.kind === 'measurable' ? m.unit : null,
    followUp,
    actualChange,
    remaining,
    comparisonPath: null,
    limitations,
    rule,
    eligible: eligible.length,
    excluded: attempts.length - eligible.length,
  };
  return { summary, attempts };
}
