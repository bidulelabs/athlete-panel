import {
  eventSchema,
  raceLinkSchema,
  racePlanSchema,
  raceReviewSchema,
  workoutSchema,
} from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
import { trainingRepository } from './repository';

function eligibleRaces(tx: Transaction, from: string | null, to: string) {
  return tx`kind='event' and not deleted and data->>'kind'='race'
    and data->>'date' <= ${to} ${from ? tx`and data->>'date' >= ${from}` : tx``}`;
}

/** Project only identifiers, with stable ordering for races on the same day. */
export async function raceIdsInPeriod(tx: Transaction, from: string | null, to: string) {
  const rows = await tx<{ id: string }[]>`
    select id from training.records
    where ${eligibleRaces(tx, from, to)}
    order by data->>'date' desc, id`;
  return rows.map(({ id }) => id);
}

/** Public read projection; consumers never query Training's tables or duplicate its race records. */
export async function findRaceEvent(id: string, tx?: Transaction) {
  const records = await trainingRepository.select('event', { ids: [id] }, tx);
  const event = records[0] ? eventSchema.parse(records[0]) : null;
  return event?.kind === 'race'
    ? {
        id: event.id,
        title: event.title,
        date: event.date,
        revision: event.revision,
        raceType: event.raceType,
      }
    : null;
}

/**
 * The start time written in the race plan of a race, as a local wall clock time, or null
 * when no plan gives one. A read projection: consumers never query Training's tables.
 */
export async function raceStartTime(eventId: string, tx?: Transaction) {
  const records = await trainingRepository.list('racePlan', tx);
  for (const record of records) {
    const plan = racePlanSchema.parse(record);
    if (plan.eventId === eventId && plan.startTime) return plan.startTime;
  }
  return null;
}

/**
 * The review in force on a race: its own id and the recording it is attached to, or null
 * when the race has no review. A read projection: consumers never query Training's tables.
 *
 * The id is what lets another plugin tell one review from its replacement. Deleting a
 * review and creating another goes through Training's own mutation, which never reaches
 * Race analysis, so a row keyed by race alone would otherwise be handed to the new review
 * as its own history.
 */
export async function raceReviewOf(eventId: string, tx?: Transaction) {
  const records = await trainingRepository.list('raceReview', tx);
  for (const record of records) {
    const review = raceReviewSchema.parse(record);
    if (review.eventId === eventId)
      return {
        id: review.id,
        activity: review.activity && {
          id: review.activity.id,
          startedAt: review.activity.startedAt,
        },
      };
  }
  return null;
}

// A selected planning race never brings along a review, recording or another plan.
export async function racePreparationInPeriod(
  tx: Transaction,
  id: string,
  from: string,
  to: string,
) {
  const [event] = await tx<
    { data: unknown }[]
  >`select data from training.records where id=${id} and ${eligibleRaces(tx, from, to)}`;
  if (!event) return null;
  const [plan] = await tx<
    { data: unknown }[]
  >`select data from training.records where not deleted and kind='racePlan' and data->>'eventId'=${id}`;
  return {
    race: eventSchema.parse(event.data),
    plan: plan ? racePlanSchema.parse(plan.data) : undefined,
  };
}

/** Select and redact identities before matching. Only the owner can check private
 * source fields and cross-period duplicates, including earlier imports. */
export async function raceImportIdentities(
  tx: Transaction,
  dates: string[],
  activityIds: string[],
  scope:
    | 'owner'
    | {
        from: string | null;
        to: string;
        raceIds: 'all' | string[];
        editions: boolean;
      },
) {
  const excluded = ['notes', 'resultDesignation'];
  if (scope !== 'owner') {
    excluded.push('pastRace');
    if (!scope.editions) excluded.push('raceEdition');
  }
  const link = tx`case when l.id is not null then l.data->>'activityId' else r.data->'activity'->>'id' end`;
  const associated = tx`(${link})=any(${activityIds}::text[])`;
  const rows = await tx<{ data: unknown; activity: string | null }[]>`
    select e.data - ${excluded}::text[] as data,
      case when ${associated} then ${link} end as activity
    from training.records e
    left join training.records l on l.kind='raceLink' and not l.deleted and l.data->>'eventId'=e.id
    left join training.records r on r.kind='raceReview' and not r.deleted and r.data->>'eventId'=e.id
    where e.kind='event' and not e.deleted and e.data->>'kind'='race'
      ${
        scope !== 'owner'
          ? tx`and e.data->>'date' <= ${scope.to}
        ${scope.from ? tx`and e.data->>'date' >= ${scope.from}` : tx``}
        ${scope.raceIds !== 'all' ? tx`and e.id=any(${scope.raceIds}::text[])` : tx``}`
          : tx``
      }
      and (e.data->>'date'=any(${dates}::text[]) or ${associated}
        ${scope === 'owner' ? tx`or e.data ? 'pastRace'` : tx``})`;
  return rows.map(({ data, activity }) => ({
    event: eventSchema.parse(data),
    activity: activity ?? undefined,
  }));
}

// Permission checks need identities only, even when the linked race lies outside history.
export async function activityRaceReferences(tx: Transaction, ids: string[]) {
  const link = tx`case when l.id is not null then l.data->>'activityId' else r.data#>>'{activity,id}' end`;
  return tx<{ id: string; date: string; activity: string; revision: number }[]>`
 select e.id,e.data->>'date' as date,${link} as activity,coalesce(l.revision,r.revision) as revision
 from training.records e
 left join training.records l on l.kind='raceLink' and not l.deleted and l.data->>'eventId'=e.id
 left join training.records r on r.kind='raceReview' and not r.deleted and r.data->>'eventId'=e.id
 where e.kind='event' and not e.deleted and e.data->>'kind'='race' and (${link})=any(${ids}::text[]) order by e.id`;
}

/** Read only eligible event IDs and their associated records for history. */
export async function raceHistoryFacts(
  tx: Transaction,
  from: string | null,
  to: string,
  selection: readonly string[] | undefined,
  manual: boolean,
  includePlans = false,
  includeLinkedReports = false,
) {
  // Apply every restriction to the event version being read, including an empty selection.
  const rows = await tx<{ data: unknown }[]>`
    select data from training.records where ${eligibleRaces(tx, from, to)}
    ${selection ? tx`and id=any(${[...selection]}::text[])` : tx``}`;
  const events = rows.map(({ data }) => eventSchema.parse(data));
  const ids = events.map((event) => event.id);
  const records = ids.length
    ? await tx<{ kind: string; data: unknown }[]>`
    select kind,data from training.records where not deleted and kind in ('raceReview','raceLink')
    and data->>'eventId'=any(${ids}::text[])`
    : [];
  const reviews = records
    .filter((r) => r.kind === 'raceReview')
    .map((r) => raceReviewSchema.parse(r.data));
  const links = records
    .filter((r) => r.kind === 'raceLink')
    .map((r) => raceLinkSchema.parse(r.data));
  const workoutIds = manual
    ? links.flatMap((l) => (l.provider === 'manual' && l.activityId ? [l.activityId] : []))
    : [];
  const workouts = (await trainingRepository.select('workout', { ids: workoutIds }, tx)).map((w) =>
    workoutSchema.parse(w),
  );
  if (includeLinkedReports) {
    const linked = new Set(links.map((l) => l.eventId));
    const activityIds = [
      ...links.flatMap((l) => (l.provider !== 'manual' && l.activityId ? [l.activityId] : [])),
      ...reviews.flatMap((r) => (!linked.has(r.eventId) && r.activity ? [r.activity.id] : [])),
    ];
    if (activityIds.length) {
      const completed = await tx<
        { data: unknown }[]
      >`select data from training.records where kind='workout'
        and not deleted and data#>>'{completion,activityId}'=any(${activityIds}::text[])
        and data#>>'{completion,performedDate}' <= ${to} ${from ? tx`and data#>>'{completion,performedDate}' >= ${from}` : tx``}`;
      workouts.push(...completed.map((w) => workoutSchema.parse(w.data)));
    }
  }
  const planRevisions = includePlans
    ? new Map(
        (
          await tx<{ event: string; revision: number }[]>`
    select data->>'eventId' as event,(data->>'revision')::int as revision from training.records
    where not deleted and kind='racePlan' and data->>'eventId'=any(${ids}::text[])`
        ).map((p) => [p.event, p.revision]),
      )
    : undefined;
  return { events, reviews, links, workouts, ...(planRevisions && { planRevisions }) };
}
