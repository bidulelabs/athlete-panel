import {
  eventSchema,
  raceLinkSchema,
  raceReviewSchema,
  workoutSchema,
} from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
import { trainingRepository } from './repository';

/** Project only identifiers, with stable ordering for races on the same day. */
export async function raceIdsInPeriod(tx: Transaction, from: string | null, to: string) {
  const rows = await tx<{ id: string }[]>`
    select id from training.records
    where kind='event' and not deleted and data->>'kind'='race'
      and data->>'date' <= ${to} ${from ? tx`and data->>'date' >= ${from}` : tx``}
    order by data->>'date' desc, id`;
  return rows.map(({ id }) => id);
}

/** Public read projection; consumers never query Training's tables or duplicate its race records. */
export async function findRaceEvent(id: string, tx?: Transaction) {
  const records = await trainingRepository.select('event', { ids: [id] }, tx);
  const event = records[0] ? eventSchema.parse(records[0]) : null;
  return event?.kind === 'race'
    ? { id: event.id, title: event.title, date: event.date, revision: event.revision }
    : null;
}

/** Read only eligible event IDs and their associated records for history. */
export async function raceHistoryFacts(
  tx: Transaction,
  from: string | null,
  to: string,
  selection: readonly string[] | undefined,
  manual: boolean,
) {
  const wanted = selection && new Set(selection);
  const ids = (await raceIdsInPeriod(tx, from, to)).filter((id) => !wanted || wanted.has(id));
  const events = (await trainingRepository.select('event', { ids }, tx)).map((v) =>
    eventSchema.parse(v),
  );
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
  return { events, reviews, links, workouts };
}
