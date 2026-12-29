import {
  includesAgentDate,
  isRest,
  outcomeQuerySchema,
  trainingOutcomeSchema,
  type ActivityComparison,
  type BenchmarkAttemptRef,
  type HistoryScope,
  type ObjectiveReport,
  type OutcomeAttempt,
  type OutcomeQuery,
  type PhaseObjectiveView,
  type TrainingOutcome,
  type WorkspaceState,
} from '@athlete-panel/contracts';
import { readSnapshot, type Transaction } from '../../packages/host/src/db';
import { assert, AppError } from '../../packages/host/src/errors';
import { canonical, digest } from '../../packages/host/src/crypto';
import { loadWorkspace } from '../../instance/services';
import { ownerActivityComparison } from '../../instance/benchmark-recording';
import { readObjectives, objectiveBenchmarks, type ObjectiveAccess } from './objective-read';
import { benchmarkFollowUps, evaluateOutcome } from './outcome-evaluation';
import { effectiveDate } from './dates';

type Scope = ObjectiveAccess & {
  history: HistoryScope;
  compare: (refs: BenchmarkAttemptRef[]) => Promise<ActivityComparison>;
};
const permitted = (h: HistoryScope | undefined, date: string) => !h || includesAgentDate(h, date);

function reportedAttempts(state: WorkspaceState, row: PhaseObjectiveView, h?: HistoryScope) {
  const { objective: o } = row;
  const attempts: OutcomeAttempt[] = [];
  for (const r of state.objectiveReports) {
    if (
      r.objectiveId !== o.id ||
      r.objectiveRevision !== o.revision ||
      r.phaseId !== o.phaseId ||
      !permitted(h, r.date)
    )
      continue;
    const v = r.observation;
    if (h && o.measure.kind === 'qualitative' && !h.includeFollowUp) continue;
    let report: ObjectiveReport = r;
    let title = o.title,
      ownerPath = row.ownerPath,
      exclusion: string | null = null;
    if (v.kind === 'measurement') {
      const w = state.workouts.find((w) => w.id === v.workoutId);
      const c = w?.completion;
      if (h && (!w || !c || !permitted(h, c.performedDate))) continue;
      if (c?.activityId) {
        const a = state.activities.find((a) => a.id === c.activityId);
        if (h && (!a || !h.categories.includes('activities') || !permitted(h, a.localDate)))
          continue;
        if (a?.trainerPartial) exclusion = 'Partial recording';
      }
      if (
        !w ||
        !c ||
        w.revision !== v.workoutRevision ||
        c.status !== 'completed' ||
        c.performedDate !== r.date
      )
        exclusion = 'Workout changed or missing. Confirm the test again.';
      if (w) {
        title = w.title;
        ownerPath = '/calendar?date=' + r.date + '&workout=' + w.id;
      }
      if (h && (!h.includeFollowUp || !h.conditions))
        report = { ...r, observation: { ...v, conditions: 'unknown' } };
    } else if (v.kind === 'excluded') exclusion = v.reason;
    attempts.push({
      report,
      date: r.date,
      title,
      ownerPath,
      value: v.kind === 'measurement' ? v.value : null,
      ...(v.kind === 'assessment' && { assessment: v.assessment }),
      coverage: 'Athlete report · revision ' + r.revision,
      exclusion,
    });
  }
  return attempts;
}

function supportingFacts(
  state: WorkspaceState,
  row: PhaseObjectiveView,
  today: string,
  h?: HistoryScope,
) {
  const { startDate, reviewDate } = row.objective;
  const from = h?.from && h.from > startDate ? h.from : startDate;
  const to = [reviewDate, today, h?.to ?? today].sort()[0]!;
  const attendance = { from, to, planned: 0, completed: 0, partial: 0, skipped: 0, missing: 0 };
  let experience: TrainingOutcome['experience'] = null;
  const revisions: [string, number][] = [];
  for (const w of state.workouts) {
    const date = effectiveDate(w, state.plans),
      c = w.completion;
    if (
      !date ||
      isRest(w) ||
      date < from ||
      date > to ||
      (c && (!permitted(h, c.performedDate) || c.performedDate > today))
    )
      continue;
    if (c?.activityId) {
      const a = state.activities.find((a) => a.id === c.activityId);
      if (h && (!a || !h.categories.includes('activities') || !permitted(h, a.localDate))) continue;
      if (a) revisions.push([a.id, a.revision]);
    }
    attendance.planned++;
    attendance[c?.status ?? 'missing']++;
    revisions.push([w.id, w.revision]);
    if (h && !h.includeFollowUp) continue;
    const feedback = c?.feedback;
    const note = !h || h.includeNotes ? feedback?.limiterNote : null;
    if (
      c &&
      c.status !== 'skipped' &&
      (note || feedback?.limiters) &&
      c.performedDate >= from &&
      c.performedDate <= to &&
      (!experience || c.performedDate > experience.date)
    )
      experience = {
        source: 'workout',
        id: w.id,
        revision: w.revision,
        date: c.performedDate,
        ownerPath: '/calendar?date=' + c.performedDate + '&workout=' + w.id,
        note: note ?? null,
        limiters: feedback?.limiters ?? null,
      };
  }
  return { attendance: from <= to ? attendance : null, experience, revisions: revisions.sort() };
}

function recordingSelection(h?: HistoryScope) {
  const recordings = h ? (h.activityComparisons?.recordings ?? []) : 'all';
  return recordings === 'all'
    ? 'all'
    : recordings
        .map(({ id, sensors }) => ({ id, sensors: [...sensors].sort() }))
        .sort((a, b) => a.id.localeCompare(b.id));
}

// The review dates and source selection can match across connections.
// Store only a fingerprint. Source revisions belong to the separate evidence digest.
function outcomeCoverage(
  attendance: TrainingOutcome['attendance'],
  source: PhaseObjectiveView['objective']['source'],
  today: string,
  h?: HistoryScope,
) {
  // Benchmark results include exclusions outside the review window.
  const benchmark = source?.kind === 'benchmark';
  return digest(
    canonical({
      from: attendance?.from,
      to: attendance?.to,
      activities: h?.categories.includes('activities') ?? true,
      benchmarkDates: benchmark && {
        from: h?.from ?? null,
        to: h && h.to < today ? h.to : null,
      },
      recordings: benchmark && source.protocol.metric !== 'firstSet' && recordingSelection(h),
    }),
  );
}

export async function readOutcome(
  tx: Transaction,
  state: WorkspaceState,
  query: OutcomeQuery,
  scope?: Scope,
): Promise<TrainingOutcome> {
  const h = scope?.history;
  const page = await readObjectives(tx, state, { phaseId: query.phaseId }, scope);
  const row = page.objectives.find((r) => r.objective.id === query.objectiveId);
  assert(
    row && row.evidenceStatus !== 'withheld',
    'forbidden',
    'Choose a shared objective with accessible evidence.',
    403,
  );
  const { objective: o } = row;
  assert(
    o.status === 'active' && o.revision === query.objectiveRevision,
    'stale_objective',
    'Refresh the active objective revision.',
    409,
  );
  const { source } = o;
  if (h)
    assert(
      (!h.from || h.from <= o.reviewDate) &&
        h.to >= o.reviewFrom &&
        (source || o.measure.kind === 'qualitative' || permitted(h, o.startDate)),
      'out_of_scope',
      'Share the baseline and review dates in training history.',
      403,
    );
  const benchmark =
    source?.kind === 'benchmark'
      ? await objectiveBenchmarks(tx, state, source.ref.benchmarkId, scope)
      : null;
  const candidates = benchmark
    ? benchmarkFollowUps(row, benchmark.results?.attempts ?? [])
    : reportedAttempts(state, row, h);
  const { summary, attempts } = evaluateOutcome(row, page.today, candidates, page.phaseRevision);
  const { attendance, experience, revisions } = supportingFacts(state, row, page.today, h);
  const { limitations, followUp } = summary;
  if (h && ((h.from && h.from > o.startDate) || h.to < o.reviewDate))
    limitations.push('Only shared dates are included.');
  if (benchmark?.results?.unavailable)
    limitations.push('Some linked attempts are no longer available.');
  if (h && benchmark && (h.benchmarks?.activityIds || h.activityComparisons?.recordings !== 'all'))
    limitations.push('Only authorized attempts are included.');
  const observed = followUp?.report?.observation;
  if (observed?.kind === 'measurement' && observed.conditions === 'different')
    limitations.push('Conditions differed from the baseline test.');
  else if (
    followUp?.value != null &&
    !(observed?.kind === 'measurement' && observed.conditions === 'similar')
  )
    limitations.push('Conditions and effort may differ.');
  let comparisonStamp: string | undefined;
  if (source?.kind === 'benchmark' && source.protocol.metric !== 'firstSet' && followUp?.ref) {
    const refs = [source.ref, followUp.ref];
    try {
      const comparison = scope
        ? await scope.compare(refs)
        : await ownerActivityComparison(tx, { attempts: refs });
      summary.comparisonPath = comparison.ownerPath;
      comparisonStamp = comparison.evidence.protocol?.stamp;
      limitations.push(...comparison.limitations);
    } catch (error) {
      // A confirmed climb within the benchmark tolerance need not match exact interval bounds.
      if (!(error instanceof AppError) || error.code !== 'invalid_interval') throw error;
      limitations.push('Benchmark only. Exact interval bounds do not match.');
    }
  }
  // Owner and agent may see different feedback fields on the same sources.
  const sources = attempts.map(({ report, ref, exclusion }) => ({
    report: report && [report.id, report.revision],
    ref,
    exclusion,
  }));
  const basis = {
    row,
    phaseRevision: page.phaseRevision,
    timezone: page.timezone,
    sources,
    attendance,
    comparisonStamp,
    revisions,
  };
  const basisDigest = digest(canonical(basis));
  const coverageDigest = outcomeCoverage(attendance, source, page.today, h);
  return trainingOutcomeSchema.parse({
    ...summary,
    row,
    attempts,
    experience,
    attendance,
    phaseRevision: page.phaseRevision,
    timezone: page.timezone,
    today: page.today,
    evidence: {
      query,
      basisDigest,
      coverageDigest,
      digest: digest(
        canonical({
          query,
          basisDigest,
          coverageDigest,
          page: page.contextDigest,
          today: page.today,
          summary,
          attempts,
          experience,
        }),
      ),
    },
  });
}
export function ownerOutcome(body: unknown) {
  const query = outcomeQuerySchema.parse(body);
  return readSnapshot(async (tx) =>
    readOutcome(tx, await loadWorkspace(tx, undefined, { records: 'linked' }), query),
  );
}
