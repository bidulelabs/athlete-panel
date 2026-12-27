import { type HistorySelection, historicalRecord } from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
export async function activityIdsInRange(tx: Transaction, range: { from: string; to: string }) {
  const rows = await tx<{ id: string }[]>`
    select id from activity_records.visible_records where kind='activity' and not deleted
    and data->>'localDate' between ${range.from} and ${range.to}`;
  return rows.map(({ id }) => id);
}
/** What one provider has imported so far, for its own status page. */
export async function importedRecordCounts(tx: Transaction, provider: string) {
  const rows = await tx<{ activities: number; healthDays: number }[]>`
    select count(*) filter (where kind='activity')::int as activities,
      count(distinct data->>'localDate') filter (where kind='health')::int as "healthDays"
    from activity_records.records where not deleted and data->>'provider'=${provider}`;
  return rows[0]!;
}
export async function recordsHistoryVersion(tx: Transaction): Promise<string> {
  const rows =
    await tx`select revision::text from activity_records.history_version where singleton=true`;
  return rows[0]!.revision;
}
export async function readRecordsHistory(tx: Transaction, q: HistorySelection) {
  const kind = q.category === 'health' ? 'health' : 'activity';
  const rows = await tx<{ id: string; date: string; data: Record<string, unknown> }[]>`
    select id,data->>'localDate' as date,
    jsonb_build_object('revision',revision,
      'source',coalesce(data#>>'{provenance,sourceAccountId}','unknown'),
      'sourceStream',data#>'{provenance,source}',
      'externalId',case when kind='activity' and data->>'provider'='apple-health'
        then id::text else data->>'externalId' end) ||
    ${
      kind === 'activity'
        ? tx`jsonb_build_object('title',data->'title','sport',data->'sport',
      'subgroup',data->'sportSubgroup','sportResolution',data->'sportResolution',
      'durationSeconds',data->'durationSeconds','distanceMeters',data->'distanceMeters',
      'elevationMeters',data->'elevationMeters','averageHeartRateBpm',data->'averageHeartRateBpm',
      'startedAt',data->'startedAt','dateSource',data->'dateSource')`
        : tx`jsonb_build_object(
      'metric',data->'metric','value',data->'value','measuredAt',data->'measuredAt',
      'restingHeartRateMayBeMinimum',data#>'{provenance,restingHeartRateMayBeMinimum}')`
    } ${
      q.multisport && kind === 'activity'
        ? tx`|| jsonb_build_object(
        'provider',data->'provider','elevationLossMeters',data->'elevationLossMeters',
        'zoneSource',case when data->>'provider'='garmin' and jsonb_path_exists(data,'$.heartRateZoneSeconds[*] ? (@ != null)') then 'garmin' end,
        'combinedWith',case when data->>'provider'='trainer' then (
          select jsonb_agg(jsonb_build_object('provider',w.data->'provider',
            'id',w.id,'revision',w.revision,'date',w.data->>'localDate') order by w.id)
          from activity_records.trainer_matches m join activity_records.records w
            on w.kind='activity' and w.id=m.watch_id and not w.deleted
          where m.trainer_id=v.id and m.combined and w.data->>'localDate' between ${q.from} and ${q.to}
        ) end)
        -- The visible projection fills missing Trainer metrics from combined watches.
        -- Retain only the ride's own metrics if a donor falls outside this window.
        || coalesce((select t.metrics from activity_records.trainer_rides t
          where t.activity_id=v.id and exists(
            select 1 from activity_records.trainer_matches m join activity_records.records w
              on w.kind='activity' and w.id=m.watch_id and not w.deleted
            where m.trainer_id=v.id and m.combined
              and w.data->>'localDate' not between ${q.from} and ${q.to}
          )), '{}'::jsonb)`
        : tx``
    } as data
    from activity_records.visible_records v where kind=${kind} and deleted=false
      and data->>'localDate'>=${q.from} and data->>'localDate'<=${q.to}
      ${q.after ? tx`and (data->>'localDate',id)>(${q.after.date},${q.after.id})` : tx``}
      ${q.sport ? tx`and data->>'sport'=${q.sport}` : tx``}
      ${q.subgroup ? tx`and data->>'sportSubgroup'=${q.subgroup}` : tx``}
      ${q.metric ? tx`and data->>'metric'=${q.metric}` : tx``}
      ${q.recordId ? tx`and id=${q.recordId}` : tx``}
    order by data->>'localDate',id limit ${q.take}`;
  return rows.map((r) =>
    historicalRecord(
      q.category === 'health' ? 'health' : 'activities',
      r.id,
      r.date,
      Object.fromEntries(
        Object.entries(r.data).filter(
          ([key, value]) =>
            value !== null ||
            [
              'value',
              'durationSeconds',
              'distanceMeters',
              'elevationMeters',
              'averageHeartRateBpm',
              'measuredAt',
            ].includes(key),
        ),
      ),
    ),
  );
}
export async function recordsHistoryAvailability(
  tx: Transaction,
  q: Pick<HistorySelection, 'from' | 'to' | 'category'>,
) {
  const kind = q.category === 'health' ? 'health' : 'activity';
  const rows = await tx<
    { count: number; from: string | null; to: string | null }[]
  >`select count(*)::int as count,min(data->>'localDate') as "from",max(data->>'localDate') as "to" from activity_records.visible_records where kind=${kind} and deleted=false and data->>'localDate'>=${q.from} and data->>'localDate'<=${q.to}`;
  return { category: q.category!, ...rows[0]! };
}
