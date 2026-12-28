import { appleRecordingSourceSchema } from '@athlete-panel/contracts';
import { z } from 'zod';
import { connection, transaction, type Transaction } from '../../packages/host/src/db';
import type { normalizeWorkout } from './normalize';
import { appleTimestamp, workoutUuid } from './protocol';
import { previouslyDeleted, rememberDeletedSamples } from './repository';

const heartRateType = 'HKQuantityTypeIdentifierHeartRate';
const sampleSchema = z.object({
  uuid: workoutUuid,
  tipo: z.literal(heartRateType),
  unita: z.literal('count/min'),
  valore: z.number().positive(),
  inizio: appleTimestamp,
  fine: appleTimestamp,
  fonte: appleRecordingSourceSchema,
});

type WorkoutWindow = NonNullable<ReturnType<typeof normalizeWorkout>>['window'];
export type HeartRateRange = { recording_source: string; started_at: Date; ended_at: Date };

export async function saveWorkoutWindows(tx: Transaction, windows: WorkoutWindow[]) {
  if (!windows.length) return [];
  // Return both sides of each change so an older match can be reconsidered when a window moves.
  return tx<HeartRateRange[]>`
    with changed as (
      insert into apple_health.workout_windows as previous
        (workout_uuid, recording_source, started_at, ended_at, sport)
      select * from jsonb_to_recordset(${tx.json(windows)})
        as incoming(workout_uuid uuid, recording_source text, started_at timestamptz,
          ended_at timestamptz, sport text)
      on conflict (workout_uuid) do update set recording_source=excluded.recording_source,
        started_at=excluded.started_at, ended_at=excluded.ended_at, sport=excluded.sport
      where (previous.recording_source, previous.started_at, previous.ended_at, previous.sport)
        is distinct from (excluded.recording_source, excluded.started_at, excluded.ended_at, excluded.sport)
      returning workout_uuid, recording_source, started_at, ended_at
    )
    select recording_source, started_at, ended_at from changed where recording_source is not null
    union
    select previous.recording_source, previous.started_at, previous.ended_at
      from apple_health.workout_windows previous join changed using (workout_uuid)
      where previous.recording_source is not null`;
}

export async function removeWorkoutWindows(tx: Transaction, activityIds: string[]) {
  if (!activityIds.length) return [];
  // The foreign key also removes readings retained for these workouts.
  return tx<HeartRateRange[]>`
    with removed as (
      delete from apple_health.workout_windows w using apple_health.workouts i
        where w.workout_uuid=i.uuid and i.activity_id=any(${activityIds}::uuid[])
        returning w.recording_source, w.started_at, w.ended_at
    )
    select * from removed where recording_source is not null`;
}

export async function deleteHeartRateSamples(tx: Transaction, uuids: string[]) {
  if (!uuids.length) return;
  await rememberDeletedSamples(tx, uuids);
  await tx`delete from apple_health.heart_rate_samples where uuid=any(${uuids}::uuid[])`;
}

export async function excludeHeartRateSource(tx: Transaction, name: string) {
  await tx`delete from apple_health.heart_rate_samples where recording_source=${name}`;
}

async function saveSamples(tx: Transaction, entries: unknown[]) {
  const samples = new Map<
    string,
    { uuid: string; recording_source: string; started_at: string; ended_at: string; bpm: number }
  >();
  let received = 0;
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object' || !('tipo' in entry) || entry.tipo !== heartRateType)
      continue;
    received++;
    const { data: sample } = sampleSchema.safeParse(entry);
    if (!sample || samples.has(sample.uuid)) continue;
    const start = new Date(sample.inizio);
    const end = new Date(sample.fine);
    if (end < start) continue;
    samples.set(sample.uuid, {
      uuid: sample.uuid,
      recording_source: sample.fonte,
      started_at: start.toISOString(),
      ended_at: end.toISOString(),
      bpm: sample.valore,
    });
  }
  const deleted = await previouslyDeleted(tx, [...samples.keys()]);
  for (const uuid of deleted) samples.delete(uuid);
  if (!samples.size) return { received, pending: [] };
  const pending = await tx<{ uuid: string }[]>`
    insert into apple_health.heart_rate_samples as stored (uuid, recording_source, started_at, ended_at, bpm)
      select sample.* from jsonb_to_recordset(${tx.json([...samples.values()])})
        as sample(uuid uuid, recording_source text, started_at timestamptz,
          ended_at timestamptz, bpm double precision)
        where not exists (select from apple_health.sources where name=sample.recording_source and excluded)
      on conflict (uuid) do update set received_at=excluded.received_at
        where stored.workout_uuid is null returning uuid`;
  return { received, pending: pending.map((row) => row.uuid) };
}

const unmatchedLifetimeHours = 48;

async function matchSamples(tx: Transaction, uuids: string[], ranges: HeartRateRange[]) {
  if (!uuids.length && !ranges.length) return;
  const [counts] = await tx<{ matched: number; recovered: number }[]>`
    with affected as (
      select unnest(${uuids}::uuid[]) as uuid
      union
      select s.uuid from jsonb_to_recordset(${tx.json(ranges)})
        as w(recording_source text, started_at timestamptz, ended_at timestamptz)
      join apple_health.heart_rate_samples s using (recording_source)
      where s.started_at >= w.started_at and s.started_at < w.ended_at and s.ended_at <= w.ended_at
    ), matches as (
      select s.uuid,
        case when count(w.workout_uuid)=1 and min(w.sport) in ('running','cycling','hiking','walking')
          then (array_agg(w.workout_uuid))[1] end as workout_uuid
      from affected join apple_health.heart_rate_samples s using (uuid)
      left join lateral (
        select w.workout_uuid, w.sport from apple_health.workout_windows w
        where w.recording_source=s.recording_source
          and tstzrange(w.started_at, w.ended_at, '[)') @> s.started_at and s.ended_at <= w.ended_at
        limit 2
      ) w on true
      where s.workout_uuid is not null or s.received_at > now()-make_interval(hours => ${unmatchedLifetimeHours})
      group by s.uuid
    ), updated as (
      update apple_health.heart_rate_samples s set workout_uuid=m.workout_uuid from matches m
      where s.uuid=m.uuid and s.workout_uuid is distinct from m.workout_uuid
      returning s.uuid, s.workout_uuid
    )
    select (count(*) filter (where uuid=any(${uuids}::uuid[])))::int as matched,
      (count(*) filter (where not (uuid=any(${uuids}::uuid[]))))::int as recovered
    from updated where workout_uuid is not null`;
  return counts;
}

export async function importHeartRateSamples(
  tx: Transaction,
  entries: unknown[],
  ranges: HeartRateRange[],
) {
  const { received, pending } = await saveSamples(tx, entries);
  const counts = await matchSamples(tx, pending, ranges);
  const matched = counts?.matched ?? 0;
  return {
    received,
    matched,
    staged: pending.length - matched,
    skipped: received - pending.length,
    reconciled: counts?.recovered ?? 0,
  };
}

export async function sweepUnmatchedHeartRate() {
  const [pending] = await connection()`
    select 1 from apple_health.heart_rate_samples
    where workout_uuid is null and received_at <= now()-make_interval(hours => ${unmatchedLifetimeHours}) limit 1`;
  if (!pending) return;
  await transaction(async (tx) => {
    await tx`delete from apple_health.heart_rate_samples where uuid in (
      select uuid from apple_health.heart_rate_samples
      where workout_uuid is null and received_at <= now()-make_interval(hours => ${unmatchedLifetimeHours})
      order by received_at limit 5000
    )`;
  });
}
