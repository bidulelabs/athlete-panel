import {
  includesAgentDate,
  objectivePageSchema,
  objectiveQuerySchema,
  objectiveSourceSchema,
  type ObjectiveSource,
  type ObjectiveQuery,
  type ObjectiveCommand,
  type PhaseObjective,
  type PlanningScope,
  type HistoryScope,
  type WorkspaceState,
  type ObjectivePreview,
} from '@athlete-panel/contracts';
import { readSnapshot, type Transaction } from '../../packages/host/src/db';
import { canonical, digest } from '../../packages/host/src/crypto';
import { assert } from '../../packages/host/src/errors';
import { loadWorkspace } from '../../instance/services';
import { benchmarkEfforts } from '../../instance/benchmark-recording';
import { benchmarkState, benchmarkVisible, readBenchmarks } from './benchmark-read';
import { addDays, todayInTimeZone } from './dates';
import { planPhases } from './plan-phases';
import { applyCommands } from './engine';
import { objectiveView } from './objective-view';

export type ObjectiveAccess = {
  grantId: string;
  planning: PlanningScope;
  history: HistoryScope | null;
  planIds: string[];
  historicalPlans?: string[];
  authorizeRecordings?: (ids: string[], power: boolean) => Promise<string[]>;
};
type Candidate = NonNullable<ObjectiveQuery['candidate']>;
type Race = PhaseObjective['race'];
const inWindow = (p: PlanningScope, o: Pick<PhaseObjective, 'startDate' | 'reviewDate'>) =>
  includesAgentDate(p, o.startDate) && includesAgentDate(p, o.reviewDate);
const raceVisible = (p: PlanningScope, r: NonNullable<Race>) =>
  includesAgentDate(p, r.date) && !!p.raceIds?.includes(r.eventId);
function sourceVisible(h: HistoryScope | null, s: ObjectiveSource) {
  if (!h?.categories.includes('training') || !includesAgentDate(h, s.date)) return false;
  const activity = s.kind === 'benchmark' ? s.ref.activityId : s.activityId;
  if (activity && !h.categories.includes('activities')) return false;
  if (s.kind === 'workout') return !s.feedback || !!h.includeFollowUp;
  const b = h.benchmarks;
  return (
    !!b?.results &&
    (!b.sports || b.sports.includes(s.sport)) &&
    (!activity || !b.activityIds || b.activityIds.includes(activity)) &&
    (s.protocol.metric === 'firstSet'
      ? h.includePerformedExercises
      : h.categories.includes('activities'))
  );
}
export async function objectiveBenchmarks(
  tx: Transaction,
  state: WorkspaceState,
  benchmarkId: string,
  access?: ObjectiveAccess,
) {
  const b = state.benchmarks.find((b) => b.id === benchmarkId);
  let h = access?.history;
  const p = b?.protocols.at(-1);
  if (b && p && p.metric !== 'firstSet' && h?.benchmarks && access?.authorizeRecordings) {
    const selected = h.benchmarks.activityIds;
    const ids = b.links.flatMap(({ source: s }) => {
      const id =
        s.activityId ?? state.workouts.find((w) => w.id === s.workoutId)?.completion?.activityId;
      return id && (!selected || selected.includes(id)) ? [id] : [];
    });
    const activityIds = await access.authorizeRecordings(ids, p.metric === 'averagePower');
    h = { ...h, benchmarks: { ...h.benchmarks, activityIds } };
  }
  const q = { benchmarkId };
  return readBenchmarks(tx, await benchmarkState(tx, q), q, h ? { history: h } : undefined);
}
function candidateKey(s: ObjectiveSource): Candidate {
  return s.kind === 'benchmark'
    ? { benchmarkId: s.ref.benchmarkId, attemptId: s.ref.attemptId }
    : { workoutId: s.workoutId, feedback: s.feedback };
}

// Resolve under the same snapshot at selection, proposal, review and application.
// A request can name an attempt, but cannot supply its measurement or protocol.
async function resolve(
  tx: Transaction,
  state: WorkspaceState,
  q: Candidate,
  access?: ObjectiveAccess,
): Promise<ObjectiveSource | { excluded: string; revision: string } | undefined> {
  const h = access?.history;
  const today = todayInTimeZone(state.profile?.timezone);
  if (access && !h?.categories.includes('training')) return;
  if ('benchmarkId' in q) {
    const b = state.benchmarks.find((b) => b.id === q.benchmarkId);
    if (!b || (access && !h?.benchmarks?.results) || !benchmarkVisible(b, h ?? undefined)) return;
    const page = await objectiveBenchmarks(tx, state, b.id, access);
    const a = page.results?.attempts.find((a) => a.ref.attemptId === q.attemptId);
    if (!a || a.date > today) return;
    if (!a.eligible || a.value === null) {
      // An old attempt stays excluded across later protocol replacements. Bind
      // the review to the current definition as well as the original recording.
      const version = b.protocols.length;
      return {
        excluded:
          a.ref.protocolVersion !== version
            ? `Protocol changed from v${a.ref.protocolVersion} to v${version}`
            : (a.exclusion ?? 'Missing measurement'),
        revision: digest(canonical({ attempt: a.ref, protocol: b.protocols.at(-1) })),
      };
    }
    return objectiveSourceSchema.parse({
      kind: 'benchmark',
      ref: a.ref,
      title: b.name,
      date: a.date,
      sport: b.sport,
      protocol: b.protocols[a.ref.protocolVersion - 1],
      value: a.value,
      coverage: a.coverage,
      ownerPath: a.ownerPath,
    });
  }
  const w = state.workouts.find((w) => w.id === q.workoutId);
  const c = w?.completion;
  if (
    !w ||
    !c ||
    c.performedDate > today ||
    (h && (!includesAgentDate(h, c.performedDate) || (q.feedback && !h.includeFollowUp)))
  )
    return;
  const a = c.activityId ? state.activities.find((a) => a.id === c.activityId) : undefined;
  if (
    c.activityId &&
    (!a ||
      a.localDate > today ||
      (h && (!h.categories.includes('activities') || !includesAgentDate(h, a.localDate))))
  )
    return;
  // Exclusion affects eligibility, not the revisions an owner has reviewed.
  const stamp = a ? (await benchmarkEfforts(tx, a))?.stamp : undefined;
  const sourceRevision = digest(canonical({ workout: w.revision, activity: a?.revision, stamp }));
  if (c.status !== 'completed' || a?.trainerPartial || (q.feedback && !c.feedback))
    return {
      excluded:
        c.status === 'skipped'
          ? 'Skipped workout'
          : q.feedback && !c.feedback
            ? 'Feedback removed'
            : 'Partial workout',
      revision: sourceRevision,
    };
  return objectiveSourceSchema.parse({
    kind: 'workout',
    workoutId: w.id,
    revision: w.revision,
    title: w.title,
    date: c.performedDate,
    activityId: a?.id,
    feedback: q.feedback,
    sourceRevision,
    ownerPath: '/calendar?date=' + c.performedDate + '&workout=' + w.id,
  });
}
function raceNow(state: WorkspaceState, r: NonNullable<Race>) {
  const e = state.events.find((e) => e.id === r.eventId && e.kind === 'race');
  return e ? { eventId: e.id, revision: e.revision, date: e.date, title: e.title } : null;
}
async function inspect(
  tx: Transaction,
  state: WorkspaceState,
  o: PhaseObjective,
  path: string,
  access?: ObjectiveAccess,
) {
  const { source, race } = o;
  if (
    access &&
    ((source && !sourceVisible(access.history, source)) ||
      (race && !raceVisible(access.planning, race)))
  )
    return { view: objectiveView(o, path, 'withheld') };
  const current = source ? await resolve(tx, state, candidateKey(source), access) : null;
  const event = race ? raceNow(state, race) : null;
  if (
    access &&
    ((source && !current) || (race && (!event || !raceVisible(access.planning, event))))
  )
    return { view: objectiveView(o, path, 'withheld') };
  const sourceChanged = canonical(current) !== canonical(source);
  const raceChanged = canonical(event) !== canonical(race);
  const reasons = [
    sourceChanged &&
      (current && 'excluded' in current
        ? 'Source excluded · ' + current.excluded + '.'
        : 'The supporting measurement changed or is unavailable.'),
    raceChanged && 'The linked race changed or is unavailable.',
  ].filter(Boolean);
  return {
    view: objectiveView(o, path, reasons.length ? 'changed' : undefined, reasons.join(' ')),
    current,
    event,
  };
}
async function resolveObjectivePage(
  tx: Transaction,
  state: WorkspaceState,
  q: ObjectiveQuery,
  access?: ObjectiveAccess,
) {
  const phase = state.periods.find((p) => p.id === q.phaseId);
  const plans = state.plans.filter((p) => planPhases(p, state.plans, phase ? [phase] : []).length);
  const h = access?.history;
  const historical =
    phase && h && phase.startDate <= h.to && (!h.from || phase.endDate >= h.from)
      ? plans.find((p) => access?.historicalPlans?.includes(p.id))
      : undefined;
  const planned = plans.find((p) => !access || access.planIds.includes(p.id));
  const plan = planned ?? historical;
  assert(
    phase &&
      (!access ||
        historical ||
        (planned &&
          phase.endDate >= access.planning.from &&
          (!access.planning.to || phase.startDate <= access.planning.to))),
    'forbidden',
    'Choose a phase in a shared scheduled plan.',
    403,
  );
  const ownerPath =
    '/plans?' + (plan ? 'focus=' + plan.id + '&' : '') + 'tab=phases&phase=' + phase.id;
  const selected = state.objectives
    .filter(
      (o) =>
        o.phaseId === phase.id &&
        (!access ||
          (planned && inWindow(access.planning, o)) ||
          (historical &&
            h &&
            includesAgentDate(h, o.startDate) &&
            (includesAgentDate(h, o.reviewDate) ||
              (access.planning.from <= addDays(h.to, 1) &&
                includesAgentDate(access.planning, o.reviewDate))))),
    )
    .sort((a, b) => a.id.localeCompare(b.id));
  const rows = [];
  for (const o of selected) rows.push(await inspect(tx, state, o, ownerPath, access));
  const selection = q.candidate ? await resolve(tx, state, q.candidate, access) : undefined;
  const candidate = selection && 'kind' in selection ? selection : undefined;
  assert(
    !q.candidate || candidate,
    'forbidden',
    'Choose an eligible shared completed workout or benchmark attempt.',
    403,
  );
  const timezone = state.profile?.timezone ?? 'UTC';
  const page = {
    phaseId: phase.id,
    phaseName: phase.name,
    phaseRevision: phase.revision,
    timezone,
    today: todayInTimeZone(timezone),
    objectives: rows.map((r) => r.view),
  };
  const result = objectivePageSchema.parse({
    ...page,
    candidate,
    contextDigest: digest(
      canonical({
        phaseId: phase.id,
        phaseRevision: phase.revision,
        timezone,
        rows,
        plan: plan && [plan.id, plan.revision],
        grant: access && [access.grantId, access.planning, access.history],
      }),
    ),
  });
  return { page: result, planned };
}

export async function readObjectives(
  tx: Transaction,
  state: WorkspaceState,
  q: ObjectiveQuery,
  access?: ObjectiveAccess,
) {
  return (await resolveObjectivePage(tx, state, q, access)).page;
}

export async function checkObjective(
  tx: Transaction,
  state: WorkspaceState,
  c: ObjectiveCommand,
  access?: ObjectiveAccess,
) {
  const { page, planned } = await resolveObjectivePage(tx, state, { phaseId: c.phaseId }, access);
  const before = page.objectives.find((r) => r.objective.id === c.id) ?? null;
  assert(
    c.contextDigest === page.contextDigest,
    'stale_objective',
    'The phase, objective or evidence changed. Refresh before saving.',
    409,
  );
  assert(
    c.action === 'objective.create' || (before && before.evidenceStatus !== 'withheld'),
    'forbidden',
    'Choose an objective with shared evidence.',
    403,
  );
  // A historical plan or objective may be visible only to explain an outcome.
  // Never move it into scope by revising its dates, or retire it through that read.
  if (access)
    assert(
      planned &&
        (c.action === 'objective.create' ||
          (before && inWindow(access.planning, before.objective))),
      'out_of_scope',
      'Choose a shared scheduled plan and an objective within the planning period.',
      403,
    );
  if (c.action !== 'objective.retire') {
    const { source, race } = c.values;
    if (access)
      assert(
        inWindow(access.planning, c.values) &&
          (!race || raceVisible(access.planning, race)) &&
          (!source || sourceVisible(access.history, source)),
        'out_of_scope',
        'Choose shared evidence and dates within the planning period.',
        403,
      );
    if (source)
      assert(
        canonical(source) === canonical(await resolve(tx, state, candidateKey(source), access)),
        'stale_objective',
        'Refresh and explicitly select the current evidence or remove the link.',
        409,
      );
    if (race)
      assert(
        canonical(race) === canonical(raceNow(state, race)),
        'stale_objective',
        'Refresh and confirm the race date.',
        409,
      );
  }
  const result = applyCommands(state, [c], { actor: 'owner' });
  assert(
    result.changes.length === 1 && result.changes[0]?.entity === 'objective',
    'invalid_objective',
    'Choose one objective change.',
    400,
  );
  const after = (
    await readObjectives(tx, result.state, { phaseId: c.phaseId }, access)
  ).objectives.find((r) => r.objective.id === c.id);
  assert(
    after && after.evidenceStatus !== 'withheld',
    'forbidden',
    'Review the shared objective and its sources.',
    403,
  );
  const objectivePreview: ObjectivePreview = { phaseName: page.phaseName, before, after };
  return { ...result, objectivePreview };
}
export function ownerObjectives(body: unknown) {
  const q = objectiveQuerySchema.parse(body);
  return readSnapshot(async (tx) =>
    readObjectives(tx, await loadWorkspace(tx, undefined, { records: 'linked' }), q),
  );
}
