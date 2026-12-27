import { activitySchema, type Activity } from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';

export type StoredImportedActivity = { activity: Activity; deleted: boolean; revision: number };

/** Automatic copy detection must not displace a reviewed ride or an athlete's own observations. */
export async function reviewedRecordingIds(tx: Transaction, ids: string[]) {
  const rows = await tx<{ id: string }[]>`
    select watch_id as id from activity_records.trainer_matches where watch_id=any(${ids})
    union
    select data#>>'{target,id}' from activity_records.records
    where kind='condition' and not deleted and data#>>'{target,kind}'='activity'
      and data#>>'{target,id}'=any(${ids})`;
  return new Set(rows.map(({ id }) => id));
}

/** Includes inactive rows so a source replay can recover the same internal identity. */
export async function importedActivitiesById(
  tx: Transaction,
  provider: Activity['provider'],
  ids: string[],
) {
  if (!ids.length) return new Map<string, StoredImportedActivity>();
  const rows = await tx<{ id: string; data: unknown; deleted: boolean; revision: number }[]>`
    select id,data,deleted,revision from activity_records.records
    where kind='activity' and id=any(${ids}) and data->>'provider'=${provider}`;
  return new Map(
    rows.map(({ id, data, ...row }) => [id, { ...row, activity: activitySchema.parse(data) }]),
  );
}

export async function activeImportedActivitiesByField(
  tx: Transaction,
  provider: Activity['provider'],
  fieldPath: string[],
  value: string,
): Promise<Activity[]> {
  const rows = await tx<{ data: unknown }[]>`
    select data from activity_records.records where kind='activity' and not deleted
    and data->>'provider'=${provider} and data #>> ${fieldPath}::text[] = ${value}`;
  return rows.map(({ data }) => activitySchema.parse(data));
}

export async function saveActivityRoute(tx: Transaction, id: string, gpx: string) {
  await tx`insert into activity_records.routes(activity_id,gpx) values (${id},${gpx})
    on conflict(activity_id) do update set gpx=excluded.gpx
    where activity_records.routes.gpx is distinct from excluded.gpx`;
}

export async function removeActivityRoutes(tx: Transaction, ids: string[]) {
  if (ids.length) await tx`delete from activity_records.routes where activity_id=any(${ids})`;
}

export async function savedActivityRouteIds(tx: Transaction, ids: string[]) {
  if (!ids.length) return new Set<string>();
  const rows = await tx<{ activity_id: string }[]>`
    select activity_id from activity_records.routes where activity_id=any(${ids})`;
  return new Set(rows.map(({ activity_id }) => activity_id));
}

// Garmin's availability hint can disappear on refresh. Only the local GPX
// determines eligibility for reuse in a past effort, for it and for iGPSPORT.
export async function listActivitiesWithRoute(
  tx: Transaction,
  dates: readonly { from: string | null; to: string | null }[],
) {
  const rows = await tx<{ data: unknown }[]>`
    select data from activity_records.records
    where kind='activity' and not deleted
    and (data->'appleHealth'->>'routeAvailable'='true' or
      (data->>'provider' in ('garmin','igpsport') and exists (
        select 1 from activity_records.routes where activity_id=records.id
      )))
    and exists (
      select 1 from unnest(
        ${dates.map(({ from }) => from ?? '0000-01-01')}::text[],
        ${dates.map(({ to }) => to ?? '9999-12-31')}::text[]
      ) as readable(first_date, last_date)
      where data->>'localDate' between readable.first_date and readable.last_date
    )`;
  return rows.map((row) => activitySchema.parse(row.data));
}

export async function readActivityRoute(tx: Transaction, id: string) {
  const [row] = await tx<{ data: unknown; gpx: string | null }[]>`
    select data,(select gpx from activity_records.routes where activity_id=${id}) as gpx
    from activity_records.records where kind='activity' and id=${id} and not deleted`;
  return row ? { activity: activitySchema.parse(row.data), gpx: row.gpx } : null;
}

export async function activitiesOnRaceDates(tx: Transaction, dates: string[], ids: string[]) {
  if (!dates.length && !ids.length) return [];
  const rows = await tx<
    { data: unknown }[]
  >`select data from activity_records.visible_records where kind='activity' and not deleted and (data->>'localDate'=any(${dates}::text[]) or id=any(${ids}::text[])) order by data->>'startedAt',id`;
  return rows.map(({ data }) => activitySchema.parse(data));
}

export async function visibleRaceActivities(tx: Transaction, ids: string[]) {
  if (!ids.length) return [];
  const rows = await tx<{ data: unknown }[]>`select data from activity_records.visible_records
    where kind='activity' and not deleted and id=any(${ids})`;
  return rows.map(({ data }) => activitySchema.parse(data));
}
