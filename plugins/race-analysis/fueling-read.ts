import {
  comparisonVersion,
  conditionTargetSchema,
  fuelingQuerySchema,
  fuelingReviewSchema,
  historicalScope,
  includesAgentDate,
  planningScope,
  type Activity,
  type FuelingQuery,
  type FuelingSession,
  type FuelingReview,
  type GrantScope,
  type WorkspaceState,
  type Rehearsal,
  type TrainingEvent,
} from '@athlete-panel/contracts';
import { canonical, digest } from '../../packages/host/src/crypto';
import type { Transaction } from '../../packages/host/src/db';
import { AppError, assert } from '../../packages/host/src/errors';
import { isPublicDemo } from '../../packages/host/src/public-demo';
import { readRuntimePluginEnabled } from '../../packages/host/src/plugins';
import { loadWorkspace } from '../../instance/services';
import { fuelingTrainingSelection } from '../training/public/server';
import {
  visibleRaceActivities,
  recordingMetadataById,
  readActivityComparison,
  activityComparisonRevision,
  readConditions,
  projectConditions,
} from '../activity-records/public/server';
import {
  addDays,
  formatDateInTimeZone,
  reviewedRaceSeconds,
  rehearsalFields,
  sharedRehearsals,
  todayInTimeZone,
  workoutInWindow,
} from '../training/public/shared';
import {
  compareFueling,
  intake,
  rehearsalIntake,
  reviewIntake,
  wholeTemperature,
  displayAmount,
} from './fueling';

type Agent = { access: GrantScope; grantId: string } | null;
type Candidate = {
  session: FuelingSession;
  recording?: string | null;
  identity: string;
  linkRevision?: number;
  sourceRevision?: number;
};
const denied = 'Select a shared race and fueling evidence within the approved dates.';
function requireAccess(ok: unknown): asserts ok {
  assert(ok, 'forbidden', denied, 403);
}
export async function assertFuelingAccess(tx: Transaction, access: GrantScope) {
  requireAccess(
    !isPublicDemo() &&
      !planningScope(access)?.logOnly &&
      (await readRuntimePluginEnabled('agent-bridge', tx)) &&
      (await readRuntimePluginEnabled('race-analysis', tx)) &&
      (await readRuntimePluginEnabled('training', tx)),
  );
}

async function select(
  tx: Transaction,
  state: WorkspaceState,
  agent: Agent,
  q: FuelingQuery,
  activities: boolean,
) {
  const h = agent ? historicalScope(agent.access) : null,
    p = agent ? planningScope(agent.access) : null;
  const races = h?.raceHistory;
  const zone = state.profile?.timezone ?? 'UTC',
    today = todayInTimeZone(zone);
  const event = state.events.find((e) => e.id === q.raceId && e.kind === 'race');
  requireAccess(event);
  const inHistory = (e: TrainingEvent, day = e.date) =>
    day <= today &&
    (!agent ||
      !!(
        h &&
        races?.raceIntake?.read &&
        includesAgentDate(h, day) &&
        includesAgentDate(races, day) &&
        (races.raceIds === 'all' || races.raceIds.includes(e.id))
      ));
  const prepare =
    !agent ||
    !!(p?.raceIds?.includes(q.raceId) && p.includeRehearsals && includesAgentDate(p, event.date));
  requireAccess(prepare || inHistory(event));
  requireAccess(!q.trial || prepare);
  const canWatch = (id: string) =>
    activities &&
    (!agent ||
      !!(
        h?.categories.includes('activities') &&
        (!h.activityComparisons ||
          h.activityComparisons.recordings === 'all' ||
          h.activityComparisons.recordings.some((r) => r.id === id))
      ));
  const dayOf = (stamp: number) => formatDateInTimeZone(new Date(stamp), zone);
  const withinDates = (
    activity: Pick<Activity, 'startedAt' | 'durationSeconds' | 'elapsedSeconds'>,
    allowed: (day: string) => boolean,
  ) => {
    const start = Date.parse(activity.startedAt);
    const end =
      start + 1000 * Math.max(activity.durationSeconds ?? 0, activity.elapsedSeconds ?? 0);
    return allowed(dayOf(start)) && allowed(dayOf(end));
  };
  const candidates: Candidate[] = [];
  function rehearsal(log: Rehearsal) {
    const w = state.workouts.find((w) => w.id === log.workoutId),
      c = w?.completion;
    if (!w || !c || c.status === 'skipped' || c.performedDate > today) return;
    const date = c.performedDate;
    const fields = p && rehearsalFields(p, h, date);
    const training = !agent || fields?.training;
    const feedback = !agent || fields?.feedback;
    const activity = c.activityId ? state.activities.find((a) => a.id === c.activityId) : undefined;
    const watch =
      !c.activityId ||
      !!(
        canWatch(c.activityId) &&
        activity?.localDate === date &&
        (!agent || (h && withinDates(activity, (day) => day <= today && includesAgentDate(h, day))))
      );
    const seconds = training && watch ? c.durationSeconds : null;
    candidates.push({
      identity: c.activityId ? 'activity:' + c.activityId : 'workout:' + w.id,
      recording: watch ? c.activityId : null,
      session: {
        source: 'rehearsal',
        id: log.id,
        revision: log.revision,
        parentId: w.id,
        parentRevision: w.revision,
        title: training ? w.title : 'Fueling rehearsal',
        sport: training ? (w.sport ?? 'unknown') : 'unknown',
        date,
        terrain: training && w.sportSubgroup === 'trail_running' ? 'trail' : null,
        durationSeconds: seconds,
        timeSource: seconds === null ? null : c.activityId ? 'recording' : 'completion',
        ...rehearsalIntake(log, seconds),
        ...(feedback && {
          feedback: {
            stomach: log.stomach,
            limiters: c.feedback?.limiters ?? null,
            effort: c.rpe,
            scale: '1–10' as const,
          },
        }),
        ...(log.lesson && { lesson: log.lesson }),
        ...(log.conditions && { conditionNote: log.conditions }),
        excluded: null,
      },
    });
  }
  if (prepare) {
    const logs = p ? sharedRehearsals(state, p, h) : state.rehearsals;
    for (const log of logs) if (log.eventId === q.raceId) rehearsal(log);
  }
  const history = state.raceReviews.flatMap((review) => {
    if (!prepare && review.eventId !== q.raceId) return [];
    const race = state.events.find((e) => e.id === review.eventId && e.kind === 'race');
    if (
      !race ||
      !inHistory(race) ||
      race.date !== review.raceDate ||
      review.outcome === 'didNotStart'
    )
      return [];
    if (review.finishedAt && !inHistory(race, addDays(race.date, review.finishedAt.dayOffset)))
      return [];
    const link = state.raceLinks.find((l) => l.eventId === race.id);
    const id = link ? link.activityId : review.activity?.id;
    const recording = activities && link?.provider !== 'manual' ? id : null;
    const sampleId = activities && agent ? (link?.sampleId ?? link?.route?.assetId) : undefined;
    return [{ review, race, link, id, recording, sampleId }];
  });
  // Only selected intake rows reach this lookup. Validate known bounds even
  // when the recording itself cannot contribute a duration or be disclosed.
  const watches = new Map(
    (
      await visibleRaceActivities(
        tx,
        history.flatMap((r) => (r.recording ? [r.recording] : [])),
      )
    ).map((a) => [a.id, a]),
  );
  const samples = await recordingMetadataById(
    tx,
    history.flatMap((r) => (r.sampleId ? [r.sampleId] : [])),
  );
  for (const { review, race, link, id, recording, sampleId } of history) {
    const activity = recording ? watches.get(recording) : undefined;
    const bounds = activity ?? (!link ? review.activity : null);
    const sample = sampleId && samples.get(sampleId);
    if (
      agent &&
      ((activity && !inHistory(race, activity.localDate)) ||
        (bounds && !withinDates(bounds, (day) => inHistory(race, day))) ||
        (sample &&
          [sample.first, sample.last].some((t) => t !== null && !inHistory(race, dayOf(t)))))
    )
      continue;
    const watch = activity?.localDate === race.date && canWatch(activity.id) ? activity : undefined;
    // As in Race History, manual race metrics require both categories.
    // The link still identifies duplicate efforts when metrics are private.
    const manual =
      link?.provider === 'manual' &&
      id &&
      canWatch(id) &&
      (!agent || h?.categories.includes('training'))
        ? state.workouts.find(
            (w) =>
              w.id === id &&
              w.completion?.source === 'manual' &&
              (!p?.workoutDates || workoutInWindow(w, state.plans, p.workoutDates)) &&
              w.completion.performedDate === race.date &&
              w.completion.status !== 'skipped',
          )
        : undefined;
    const manualSeconds = manual?.completion?.durationSeconds ?? null;
    const watchSeconds = watch?.elapsedSeconds ?? watch?.durationSeconds ?? null;
    const results = !agent || races?.raceResults?.read;
    const clocks = results ? reviewedRaceSeconds(review) : null;
    const official =
      (!agent || races?.raceResults?.structured) && review.outcome === 'finished'
        ? review.officialSeconds
        : null;
    const seconds = clocks ?? official ?? manualSeconds ?? watchSeconds;
    const values = reviewIntake(review, seconds);
    if (!values.reported && !values.planned && race.id !== q.raceId) continue;
    candidates.push({
      identity: id
        ? (link?.provider === 'manual' ? 'workout:' : 'activity:') + id
        : 'race:' + race.id,
      recording: watch?.id,
      linkRevision: link?.revision,
      sourceRevision: manual?.revision ?? watch?.revision,
      session: {
        source: 'review',
        id: review.id,
        revision: review.revision,
        parentId: race.id,
        parentRevision: race.revision,
        date: race.date,
        title: race.title,
        sport: race.raceType === 'cycling' ? 'cycling' : 'running',
        terrain: race.raceType === 'cycling' ? null : (race.raceType ?? 'trail'),
        durationSeconds: seconds,
        timeSource:
          clocks != null
            ? 'review clocks'
            : official != null
              ? 'official'
              : manualSeconds != null
                ? 'completion'
                : watchSeconds != null
                  ? 'recording'
                  : null,
        ...values,
        ...((!agent || races?.raceFeedback?.read) && {
          feedback: {
            stomach: review.stomach ?? null,
            limiters: review.limiters ?? null,
            effort: review.perceivedEffort ?? null,
            scale: '0–10' as const,
          },
        }),
        excluded: null,
      },
    });
  }
  candidates.sort(
    (a, b) =>
      b.session.date.localeCompare(a.session.date) || a.session.id.localeCompare(b.session.id),
  );
  return { candidates, event, h, prepare };
}

// Optional context uses the exact scoped readers used by the standalone APIs.
// Unavailable observations never suppress independently authorized intake.
async function optional<T>(read: () => Promise<T>) {
  try {
    return await read();
  } catch (error) {
    if (error instanceof AppError && [400, 403, 404, 409, 422].includes(error.status)) return;
    throw error;
  }
}
async function performance(tx: Transaction, agent: Agent, items: Candidate[]) {
  const sources: { id: string; revision: string; from: number }[] = [];
  let length = 1000000,
    sport = '';
  for (const { recording: id, session: s } of items) {
    if (
      !id ||
      !s.durationSeconds ||
      s.durationSeconds < 30 ||
      s.sport === 'unknown' ||
      sources.some((v) => v.id === id)
    )
      continue;
    const revision = await optional(() =>
      activityComparisonRevision(tx, agent?.access ?? null, id),
    );
    if (!revision) continue;
    sport = s.sport;
    length = Math.min(length, s.durationSeconds);
    sources.push({ id, revision, from: 0 });
    if (sources.length === 2) break;
  }
  if (sources.length !== 2) return;
  return optional(() =>
    readActivityComparison(
      tx,
      {
        version: comparisonVersion,
        sources,
        baselineId: sources[1]!.id,
        sport,
        metric: 'distance',
        direction: 'higher',
        method: 'equal time',
        length,
        sensors: [],
      },
      agent,
    ),
  );
}

function trial(state: WorkspaceState, q: FuelingQuery): FuelingReview['trial'] {
  if (!q.trial) return;
  const t = q.trial,
    product = state.profile?.nutrition?.products.find((item) => item.id === t.productId);
  requireAccess(product);
  const values = intake(
    [
      {
        productName: product.name,
        carbohydrateGrams: product.carbohydrateGrams,
        fluidMillilitres: product.fluidMillilitres,
        sodiumMilligrams: product.sodiumMilligrams,
        plannedServings: null,
        takenServings: t.servings,
      },
    ],
    t.waterMillilitres,
    t.durationSeconds,
  );
  const rate = (v: typeof values.fluid) =>
    v.perHour === null ? 'unknown ' + v.hourlyUnit : displayAmount(v.perHour) + ' ' + v.hourlyUnit;
  return {
    instruction: `Untested trial · ${t.servings} × ${product.name} + ${t.waterMillilitres} ml plain water · ${rate(values.carbohydrate)} · ${rate(values.fluid)}`,
    intake: values,
    status: 'untested',
  };
}

export async function readFueling(tx: Transaction, body: unknown, agent: Agent) {
  const query = fuelingQuerySchema.parse(body);
  if (agent) {
    await assertFuelingAccess(tx, agent.access);
    const p = planningScope(agent.access),
      r = historicalScope(agent.access)?.raceHistory;
    requireAccess(
      (p?.raceIds?.includes(query.raceId) && p.includeRehearsals) ||
        (r?.raceIntake?.read && (r.raceIds === 'all' || r.raceIds.includes(query.raceId))),
    );
  }
  const activities = await readRuntimePluginEnabled('activity-records', tx);
  const privateAnalysis = activities && !isPublicDemo();
  const planning = agent && planningScope(agent.access);
  const state = await loadWorkspace(tx, undefined, {
    trainingSelection:
      agent && planning?.workoutDates
        ? await fuelingTrainingSelection(
            tx,
            historicalScope(agent.access),
            planning.includeRehearsals && planning.raceIds?.includes(query.raceId)
              ? query.raceId
              : undefined,
          )
        : undefined,
    records: 'linked',
    conditionIds: [],
    healthIds: [],
  });
  const { candidates, event, h, prepare } = await select(tx, state, agent, query, activities);
  const base = query.focusId
    ? candidates.find((c) => c.session.id === query.focusId)
    : (candidates.find((c) =>
        prepare ? c.session.source === 'rehearsal' : c.session.parentId === event.id,
      ) ?? candidates[0]);
  requireAccess(!query.focusId || base);
  const selected = candidates.slice(0, 40);
  if (base && !selected.includes(base)) selected[39] = base;

  if (privateAnalysis && (!agent || h?.conditions?.read)) {
    for (const { session: s } of selected) {
      const target = conditionTargetSchema.parse({
        kind: s.source === 'review' ? 'race' : 'workout',
        id: s.parentId,
      });
      const page = await optional(() => readConditions(tx, target, agent));
      if (page && page.date === s.date) {
        s.conditions = projectConditions(page);
        s.temperature = wholeTemperature(s.conditions);
      }
    }
  }
  const compared = compareFueling(
    selected.map((c) => c.session),
    base?.session,
    query.temperature,
    new Map(selected.map((c) => [c.session.id, c.identity])),
  );
  const ordered = base ? [base, ...selected.filter((c) => c !== base)] : selected;
  const eligible = ordered.filter((c) =>
    compared.sessions.some((row) => row.id === c.session.id && !row.excluded),
  );
  const measured =
    privateAnalysis && (!agent || h?.activityComparisons)
      ? await performance(tx, agent, eligible)
      : undefined;
  if (candidates.length > 40)
    compared.limitations.push('Showing the 40 most recent sessions including the selection.');
  const result = {
    raceId: event.id,
    ...compared,
    performance: measured,
    trial: trial(state, query),
  };
  const evidence = digest(
    canonical({
      agent,
      query,
      result,
      race: event.revision,
      links: selected.map((c) => [c.linkRevision, c.sourceRevision]),
      plan: prepare ? state.racePlans.find((p) => p.eventId === event.id)?.revision : undefined,
      profile: query.trial ? state.profile?.revision : undefined,
    }),
  );
  return fuelingReviewSchema.parse({ ...result, fuelingEvidence: { query, digest: evidence } });
}
