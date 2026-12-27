import {
  HISTORY_PAGE_BYTES,
  historicalScope,
  planningScope,
  weeklyReviewQuerySchema,
  weeklyReviewSchema,
  type GrantScope,
  type HistoryRecordOf,
  type HistoryScope,
  type WeeklyReview,
  type WeeklyReviewQuery,
} from '@athlete-panel/contracts';
import { historicalRecords } from '../../instance/history-services';
import { loadProfile } from '../../instance/services';
import { canonical, digest } from '../../packages/host/src/crypto';
import type { Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import { readRuntimePluginEnabled } from '../../packages/host/src/plugins';
import { resolveWeekStartsOn, startOfWeek } from '../../packages/ui/src/calendar-dates';
import { addDays, todayInTimeZone } from '../training/public/shared';
import {
  prescribedRest,
  readTrainingHistory,
  reviewTrainingWeek,
  reviewWindow,
  weeklyPhases,
  weeklyObjective,
  weeklyPrescriptions,
} from '../training/public/server';
import { sanitizeHistoryRecord } from './history-policy';
import { scopedGrantRead } from './race-access';
import { sharedDecisionDigest } from './coaching-memory';
import { assertObjectiveAccess, readSharedObjectives } from './objectives';
import { checkWeeklyOutcome, requireOutcomes } from './outcomes';
import { unexpired } from './revisions';

async function requireSources(tx: Transaction, access: GrantScope) {
  const h = historicalScope(access);
  assert(
    h &&
      (h.categories.includes('training') || h.categories.includes('activities')) &&
      (await readRuntimePluginEnabled('agent-bridge', tx)) &&
      (await readRuntimePluginEnabled('training', tx)) &&
      (!h.categories.includes('activities') ||
        (await readRuntimePluginEnabled('activity-records', tx))),
    'forbidden',
    'Share training or activity history to review a week.',
    403,
  );
  return h;
}

const selection = (
  category: 'workouts' | 'activities' | 'events',
  range: { from: string; to: string },
) => ({
  category,
  from: range.from,
  to: range.to,
  section: 'core' as const,
  facts: true,
  take: 1001,
});
function checkSize(rows: unknown[]) {
  assert(rows.length <= 1000, 'response_too_large', 'Use paged history for this week.', 413);
}
async function reviewedRows(tx: Transaction, h: HistoryScope, range: { from: string; to: string }) {
  const workouts: HistoryRecordOf<'workouts'>[] = [];
  const activities: HistoryRecordOf<'activities'>[] = [];
  for (const category of ['workouts', 'activities'] as const) {
    if (!h.categories.includes(category === 'workouts' ? 'training' : 'activities')) continue;
    const rows = await historicalRecords(tx, selection(category, range), h);
    checkSize(rows);
    for (const raw of rows) {
      const row = sanitizeHistoryRecord(raw, h);
      if (row.category === 'workouts') workouts.push(row);
      if (row.category === 'activities') activities.push(row);
    }
  }
  return { workouts, activities };
}

async function upcoming(tx: Transaction, range: NonNullable<ReturnType<typeof reviewWindow>>) {
  // Planning grants include scheduled events and prescriptions. Never project completions,
  // injury reports, goals from the profile, race plans, or private text through this read.
  const scope = { categories: [], includeNotes: false };
  const workouts = await readTrainingHistory(tx, selection('workouts', range), scope);
  const events = await readTrainingHistory(tx, selection('events', range), scope);
  checkSize(workouts);
  checkSize(events);
  const scheduled = workouts.filter((r) => r.category === 'workouts');
  return {
    rest: prescribedRest(scheduled, range),
    ...range,
    phases: await weeklyPhases(tx, range),
    sessions: weeklyPrescriptions(scheduled, range).map(
      ({ performedDate: _performedDate, status, ...w }) => ({
        ...w,
        status: status === 'pending' ? 'pending' : 'locked',
      }),
    ),
    events: events.flatMap((r) =>
      r.category === 'events'
        ? [
            {
              id: r.id,
              revision: r.data.revision ?? null,
              date: r.date,
              title: r.data.title ?? null,
              kind: r.data.kind ?? null,
            },
          ]
        : [],
    ),
  };
}

// A connection can recover its own pending targets, never another connection's inbox or text.
export async function overlappingWorkouts(tx: Transaction, grantId: string, ids: string[]) {
  if (!ids.length) return [];
  const rows = await tx<{ proposalId: string; workoutId: string }[]>`
    select distinct p.id as "proposalId", change->>'id' as "workoutId"
    from host.proposals p cross join lateral jsonb_array_elements(p.changes) change
    where p.grant_id=${grantId} and p.status='pending' and ${unexpired(tx, false, true)}
      and change->>'entity'='workout' and change->>'id'=any(${ids}::text[])
    order by 1,2 limit 1001`;
  checkSize(rows);
  return rows.map((r) => ({ ...r, ownerPath: '/agent?proposal=' + r.proposalId }));
}

async function reviewDates(tx: Transaction, query: WeeklyReviewQuery, history: HistoryScope) {
  const profile = await loadProfile(tx);
  const today = todayInTimeZone(profile?.timezone);
  const preference = profile?.weekStartsOnPreference;
  const weekStartsOn =
    preference && preference !== 'auto' ? resolveWeekStartsOn(preference) : history.weekStartsOn;
  const current = startOfWeek(today, weekStartsOn);
  const start =
    query.week === 'last'
      ? addDays(current, -7)
      : query.week === 'current'
        ? current
        : startOfWeek(query.week, weekStartsOn);
  const h = { ...history, to: history.to > today ? today : history.to };
  const range = reviewWindow(start, h);
  assert(range, 'out_of_scope', 'Choose a week overlapping approved history through today.', 403);
  return { profile, today, weekStartsOn, current, h, range };
}
async function planningDates(
  tx: Transaction,
  query: WeeklyReviewQuery,
  planning: ReturnType<typeof planningScope>,
  current: string,
  weekStartsOn: 0 | 1,
  today: string,
) {
  if (!query.planningWeek || !planning) return undefined;
  const target =
    query.planningWeek === 'current'
      ? current
      : query.planningWeek === 'next'
        ? addDays(current, 7)
        : startOfWeek(query.planningWeek, weekStartsOn);
  const window = reviewWindow(target, planning);
  assert(
    window && window.to >= today,
    'out_of_scope',
    'Choose an upcoming week within the planning dates.',
    403,
  );
  return upcoming(tx, window);
}

export async function readWeeklyReview(
  tx: Transaction,
  access: GrantScope,
  grantId: string,
  query: WeeklyReviewQuery,
) {
  const history = await requireSources(tx, access);
  const planning = planningScope(access);
  if (query.planningWeek)
    assert(planning && !planning.logOnly, 'forbidden', 'This week requires planning access.', 403);
  const { profile, today, weekStartsOn, current, h, range } = await reviewDates(tx, query, history);
  const plan = await planningDates(tx, query, planning, current, weekStartsOn, today);
  const objective = query.objective
    ? weeklyObjective(
        await readSharedObjectives(tx, access, grantId, { phaseId: query.objective.phaseId }),
        query.objective,
        plan ? [range, plan] : [range],
      )
    : undefined;
  const { workouts, activities } = await reviewedRows(tx, h, range);
  const facts = reviewTrainingWeek(range, today, h, workouts, activities);
  if (objective) facts.basis.objective = objective;
  if (query.outcomeEvidence)
    facts.basis.outcome = await checkWeeklyOutcome(
      tx,
      access,
      grantId,
      query.outcomeEvidence,
      objective,
    );
  if (
    facts.basis.training &&
    facts.basis.activities &&
    (await readRuntimePluginEnabled('charts', tx))
  )
    facts.basis.chartsPath = '/charts';
  const review: WeeklyReview = { weekStartsOn, ...facts };
  if (plan && query.planningWeek) {
    const { rest: _rest, ...shared } = plan;
    review.planning = { ...shared, overlaps: [] };
    // Bind only dated inputs with their revisions. Collection counters also change
    // for private conditions and uncited objectives outside this review.
    // Pending proposals are checked separately so submitting cannot invalidate itself.
    review.weeklyEvidence = {
      query: { ...query, planningWeek: query.planningWeek },
      digest: digest(
        canonical({
          grantId,
          access,
          query,
          weekStartsOn,
          today,
          timezone: profile?.timezone,
          range,
          decisions: planning?.includeCoachingHistory ? await sharedDecisionDigest(tx) : undefined,
          workouts,
          activities,
          plan,
        }),
      ),
    };
  }
  return weeklyReviewSchema.parse(review);
}

export function weeklyReviewForToken(token: string, body: unknown) {
  const query = weeklyReviewQuerySchema.parse(body);
  return scopedGrantRead(
    token,
    async (tx, access, id) => {
      const review = await readWeeklyReview(tx, access, id, query);
      if (review.planning)
        review.planning.overlaps = await overlappingWorkouts(
          tx,
          id,
          review.planning.sessions.filter((s) => s.status === 'pending').map((s) => s.id),
        );
      assert(
        Buffer.byteLength(JSON.stringify(review)) <= HISTORY_PAGE_BYTES,
        'response_too_large',
        'Use paged history for this week.',
        413,
      );
      return review;
    },
    async (tx, access) => {
      await requireSources(tx, access);
      if (query.outcomeEvidence) await requireOutcomes(tx, access);
      else if (query.objective) await assertObjectiveAccess(tx, access);
    },
  );
}
