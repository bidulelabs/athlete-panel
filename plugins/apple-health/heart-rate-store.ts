import {
  appleRecordingSourceSchema,
  type AppleHeartReview,
  type OperationInput,
} from '@athlete-panel/contracts';
import { z } from 'zod';
import { connection, transaction, type Transaction } from '../../packages/host/src/db';
import { visibleRaceActivities } from '../activity-records/public/server';
import { assert } from '../../packages/host/src/errors';
import { automaticSeries, consistentHeartRate } from './heart-quality';
import { assessHeartReview, type ReviewWindow } from './heart-review';
import { namedSource } from './workout-copies';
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
type HeartRateRange = {
  workout_uuid: string;
  recording_source: string | null;
  started_at: Date;
  ended_at: Date;
};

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
    select workout_uuid, recording_source, started_at, ended_at from changed
    union
    select previous.workout_uuid, previous.recording_source, previous.started_at, previous.ended_at
      from apple_health.workout_windows previous join changed using (workout_uuid)`;
}

export async function removeWorkoutWindows(tx: Transaction, activityIds: string[]) {
  if (!activityIds.length) return [];
  // The foreign key also removes readings retained for these workouts.
  return tx<HeartRateRange[]>`
    delete from apple_health.workout_windows w using apple_health.workouts i
    where w.workout_uuid=i.uuid and i.activity_id=any(${activityIds}::uuid[])
    returning w.workout_uuid, w.recording_source, w.started_at, w.ended_at`;
}

export async function deleteHeartRateSamples(tx: Transaction, uuids: string[]) {
  if (!uuids.length) return [];
  await rememberDeletedSamples(tx, uuids);
  const removed = await tx<{ workout_uuid: string | null }[]>`
    delete from apple_health.heart_rate_samples where uuid=any(${uuids}::uuid[]) returning workout_uuid`;
  return removed.flatMap((row) => row.workout_uuid ?? []);
}

export async function excludeHeartRateSource(tx: Transaction, name: string) {
  await tx`update apple_health.workout_windows set heart_decision='withdrawn',heart_revision=gen_random_uuid(),
    reviewed_writer=null,mean_per_second=false where reviewed_writer=${name}`;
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

export { consistentHeartRate } from './heart-quality';

type Candidate = ReviewWindow;

type WindowChanges = {
  ranges: HeartRateRange[];
  reconsider?: string[];
  recoverPending?: boolean;
};

// Revisit both sides of moves and all overlapping writers, including hidden
// copies. Exact matching has already run, so even one exact reading vetoes us.
async function affectedWindows(
  tx: Transaction,
  pending: string[],
  { ranges, reconsider = [], recoverPending = false }: WindowChanges,
) {
  if (!pending.length && !ranges.length && !reconsider.length && !recoverPending) return [];
  return tx<Candidate[]>`
    with affected as (
      select unnest(${reconsider}::uuid[]) as workout_uuid
      union
      select w.workout_uuid from jsonb_to_recordset(${tx.json(ranges)})
        as r(started_at timestamptz, ended_at timestamptz)
        join apple_health.workout_windows w
          on tstzrange(w.started_at,w.ended_at,'[)') && tstzrange(r.started_at,r.ended_at,'[)')
      union
      select w.workout_uuid from apple_health.heart_rate_samples s
        join apple_health.workout_windows w
          on tstzrange(w.started_at,w.ended_at,'[)') @> s.started_at and s.ended_at <= w.ended_at
        where s.uuid=any(${pending}::uuid[]) or
          (${recoverPending} and s.workout_uuid is null and s.received_at > now()-make_interval(hours => ${unmatchedLifetimeHours}))
    )
    select w.workout_uuid, w.recording_source, w.started_at, w.ended_at, i.activity_id, w.heart_decision, w.heart_revision, w.reviewed_writer, w.mean_per_second, w.sport,
      not i.deleted and i.issues='{}' and i.recording_source=w.recording_source
      and source.excluded is false and w.sport in ('running','cycling','walking','hiking')
      and not exists (
        select from apple_health.workout_windows other
        where other.workout_uuid<>w.workout_uuid
          and tstzrange(other.started_at,other.ended_at,'[)') && tstzrange(w.started_at,w.ended_at,'[)')
      ) and not exists (
        select from apple_health.heart_rate_samples s
        where s.workout_uuid=w.workout_uuid and s.recording_source=w.recording_source
      ) as eligible
    from affected join apple_health.workout_windows w using (workout_uuid)
    join apple_health.workouts i on i.uuid=w.workout_uuid
    left join apple_health.sources source on source.name=w.recording_source`;
}

// Stream one series at a time during history imports. The two aggregates
// consume the same rows, then heartRateIntervals sorts the paired readings.
async function consistentWindows(tx: Transaction, windows: Candidate[]) {
  const eligible = windows.filter(
    (w) => w.eligible && !w.heart_decision && namedSource(w.recording_source),
  );
  const activities = await visibleRaceActivities(
    tx,
    eligible.map((w) => w.activity_id),
  );
  const visible = new Map(activities.map((a) => [a.id, a]));
  const candidates = new Map(
    eligible.filter((w) => visible.has(w.activity_id)).map((w) => [w.workout_uuid, w]),
  );
  const valid = new Map<string, { writer: string; perSecond: boolean; dense: boolean }>();
  if (!candidates.size) return valid;
  const ids = [...candidates.keys()];
  await tx<
    {
      target: string;
      writer: string;
      times: Date[];
      values_bpm: number[];
      registered: boolean;
      whole_seconds: boolean;
      total: number;
    }[]
  >`
    with samples as (
      select s.workout_uuid as target, s.recording_source, s.started_at, s.ended_at, s.bpm
      from apple_health.heart_rate_samples s where s.workout_uuid=any(${ids}::uuid[])
      union all
      select w.workout_uuid, s.recording_source, s.started_at, s.ended_at, s.bpm
      from apple_health.heart_rate_samples s join apple_health.workout_windows w
        on tstzrange(w.started_at,w.ended_at,'[)') @> s.started_at and s.ended_at<=w.ended_at
      where s.workout_uuid is null and s.received_at>now()-make_interval(hours => ${unmatchedLifetimeHours})
        and w.workout_uuid=any(${ids}::uuid[])
    ), counted as (
      -- Count all writers before filtering out sparse ones. Even several
      -- small streams together can rule out an automatic selection.
      select s.*, source.excluded, count(*) over (partition by target) as total
      from samples s left join apple_health.sources source on source.name=s.recording_source
    )
    select target, recording_source as writer, total::int, excluded is false as registered,
      bool_and(started_at=ended_at and started_at=date_trunc('second',started_at)) as whole_seconds,
      array_agg(started_at order by started_at, bpm) as times,
      array_agg(bpm order by started_at, bpm) as values_bpm
    from counted where excluded is not true and total<=100009
    group by target,recording_source,total,excluded
    having count(*) between 10 and 100000 and total-count(*)<10`.forEach(
    ({ target, writer, times, values_bpm, registered, whole_seconds, total }) => {
      const w = candidates.get(target)!;
      const activity = visible.get(w.activity_id)!;
      if (
        activity.provider !== 'apple-health' ||
        activity.appleHealth?.recordingSource !== w.recording_source ||
        !namedSource(writer) ||
        writer === w.recording_source ||
        (w.reviewed_writer && writer !== w.reviewed_writer)
      )
        return;
      const start = w.started_at.getTime();
      const duration = (w.ended_at.getTime() - start) / 1000;
      const readings = times.map((t, i) => ({
        elapsedSeconds: (t.getTime() - start) / 1000,
        bpm: values_bpm[i]!,
      }));
      const summary = activity.averageHeartRateBpm;
      const match = automaticSeries(readings, duration, summary, whole_seconds, total);
      if (match) valid.set(target, { writer, perSecond: match.perSecond, dense: true });
      else if (
        !w.reviewed_writer &&
        registered &&
        times.length === total &&
        consistentHeartRate(readings, duration, summary)
      )
        valid.set(target, { writer, perSecond: false, dense: false });
    },
  );
  return valid;
}

async function reconcileSelections(tx: Transaction, windows: Candidate[]) {
  const valid = await consistentWindows(tx, windows);
  const changes = [];
  for (const w of windows) {
    // A confirmation binds the exact selection. A replay must preserve it
    // without extending it to new readings from the same writer.
    if (w.reviewed_writer && w.heart_decision) {
      const evidence = await assessHeartReview(tx, w);
      if (evidence.key === w.heart_decision && evidence.review.status === 'reviewed')
        valid.set(w.workout_uuid, {
          writer: w.reviewed_writer,
          perSecond: w.mean_per_second,
          dense: false,
        });
      else await clearReview(tx, w.workout_uuid);
      continue;
    }
    const match = valid.get(w.workout_uuid);
    const selected = match?.dense ? match.writer : null;
    const means = match?.perSecond ?? false;
    if (selected !== w.reviewed_writer || means !== w.mean_per_second)
      changes.push({ target: w.workout_uuid, selected, means });
  }
  if (changes.length)
    await tx`update apple_health.workout_windows w
      set reviewed_writer=c.selected,mean_per_second=c.means,heart_revision=gen_random_uuid()
      from jsonb_to_recordset(${tx.json(changes)}) as c(target uuid,selected text,means boolean)
      where w.workout_uuid=c.target and w.heart_decision is null`;
  return Array.from(valid, ([target, { writer }]) => ({ target, writer }));
}

async function matchOtherWriters(tx: Transaction, windows: Candidate[], pending: string[]) {
  if (!windows.length) return { matched: 0, recovered: 0, detached: 0 };
  const valid = await reconcileSelections(tx, windows);
  // A correction can reduce an earlier series to a handful of points. Keep
  // only the selected source even if the workout still has a valid match.
  const detached = await tx`
    update apple_health.heart_rate_samples s set workout_uuid=null
    from apple_health.workout_windows w left join jsonb_to_recordset(${tx.json(valid)})
      as choice(target uuid, writer text) on choice.target=w.workout_uuid
    where w.workout_uuid=any(${windows.map((w) => w.workout_uuid)}::uuid[])
      and s.workout_uuid=w.workout_uuid and s.recording_source is distinct from w.recording_source
      and s.recording_source is distinct from choice.writer`;

  // The domain lock and the transaction's fixed now() keep this set identical
  // to the one assessed above. No valid windows overlap one another.
  const [counts] = valid.length
    ? await tx<{ matched: number; recovered: number }[]>`
    with attached as (
      update apple_health.heart_rate_samples s set workout_uuid=w.workout_uuid
      from apple_health.workout_windows w join jsonb_to_recordset(
        ${tx.json(valid)}
      ) as choice(target uuid, writer text) on choice.target=w.workout_uuid
      where s.recording_source=choice.writer and w.heart_decision is null
        and s.workout_uuid is null and s.received_at>now()-make_interval(hours => ${unmatchedLifetimeHours})
        and tstzrange(w.started_at,w.ended_at,'[)') @> s.started_at and s.ended_at<=w.ended_at
      returning s.uuid
    )
    select (count(*) filter (where uuid=any(${pending}::uuid[])))::int as matched,
      (count(*) filter (where not (uuid=any(${pending}::uuid[]))))::int as recovered
    from attached`
    : [];
  return {
    matched: counts?.matched ?? 0,
    recovered: counts?.recovered ?? 0,
    detached: detached.count,
  };
}

async function clearReview(tx: Transaction, uuid: string) {
  await tx`update apple_health.workout_windows set heart_decision='withdrawn',heart_revision=gen_random_uuid(),
    reviewed_writer=null,mean_per_second=false where workout_uuid=${uuid}`;
}

export async function workoutHeartReview(
  tx: Transaction,
  activityId: string,
  action?: OperationInput<'apple-health', 'decide-heart-review'>,
): Promise<AppleHeartReview> {
  const [record] = await tx<{ uuid: string }[]>`select uuid from apple_health.workouts
    where activity_id=${activityId} and not deleted`;
  const [w] = record
    ? await affectedWindows(tx, [], { ranges: [], reconsider: [record.uuid] })
    : [];
  const evidence = w ? await assessHeartReview(tx, w, action?.stamp) : undefined;
  if (!action) return evidence?.review ?? { status: 'unavailable' };
  const message = 'These readings changed or expired. Refresh the workout and review them again.';
  assert(
    w &&
      evidence &&
      evidence.key &&
      'stamp' in evidence.review &&
      evidence.review.stamp === action.stamp,
    'stale_context',
    message,
    409,
  );
  const review = evidence.review;
  if (action.decision === 'withdraw') {
    assert(
      review.status === 'reviewed' || review.status === 'automatic',
      'stale_context',
      message,
      409,
    );
    await clearReview(tx, w.workout_uuid);
    await tx`update apple_health.heart_rate_samples set workout_uuid=null
      where workout_uuid=${w.workout_uuid} and recording_source=${review.writer}`;
  } else {
    assert(review.status === 'pending', 'stale_context', message, 409);
    // Under the domain lock, write only the reviewed identities, never
    // everything that happened to fall inside the workout.
    const attached =
      await tx`update apple_health.heart_rate_samples set workout_uuid=${w.workout_uuid}
      where uuid=any(${evidence.ids}::uuid[]) and recording_source=${review.writer}
        and workout_uuid is null and received_at>clock_timestamp()-interval '48 hours'`;
    assert(attached.count === review.count, 'stale_context', message, 409);
    await tx`update apple_health.workout_windows set heart_decision=${evidence.key},heart_revision=gen_random_uuid(),
      reviewed_writer=${review.writer},mean_per_second=${review.perSecond} where workout_uuid=${w.workout_uuid}`;
  }
  return workoutHeartReview(tx, activityId);
}

async function matchExactSamples(tx: Transaction, uuids: string[], ranges: HeartRateRange[]) {
  if (!uuids.length && !ranges.length) return;
  const [counts] = await tx<{ matched: number; recovered: number }[]>`
    with affected as (
      select unnest(${uuids}::uuid[]) as uuid
      union
      -- Keep in-window alternate readings attached until the whole series is
      -- reassessed. Once detached, readings older than 48 hours cannot rejoin.
      select s.uuid from apple_health.heart_rate_samples s
      join apple_health.workout_windows w using (workout_uuid)
      where w.workout_uuid=any(${ranges.map((r) => r.workout_uuid)}::uuid[])
        and (s.started_at<w.started_at or s.started_at>=w.ended_at or s.ended_at>w.ended_at)
      union
      select s.uuid from jsonb_to_recordset(${tx.json(ranges)})
        as w(recording_source text, started_at timestamptz, ended_at timestamptz)
      join apple_health.heart_rate_samples s using (recording_source)
      where s.started_at >= w.started_at and s.started_at < w.ended_at and s.ended_at <= w.ended_at
    ), matches as (
      select s.uuid, s.workout_uuid as prior,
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
    ), changed as materialized (
      -- After a sweep, stale empty-table statistics can make PostgreSQL
      -- repeat the entire match query for each sample in a new upload.
      select uuid, workout_uuid from matches where prior is distinct from workout_uuid
    ), updated as (
      update apple_health.heart_rate_samples s set workout_uuid=m.workout_uuid from changed m
      where s.uuid=m.uuid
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
  changes: WindowChanges,
) {
  const { received, pending } = await saveSamples(tx, entries);
  const exact = await matchExactSamples(tx, pending, changes.ranges);
  const windows = await affectedWindows(tx, pending, changes);
  const alternate = await matchOtherWriters(tx, windows, pending);
  const matched = (exact?.matched ?? 0) + alternate.matched;
  return {
    received,
    matched,
    staged: pending.length - matched,
    skipped: received - pending.length,
    reconciled: (exact?.recovered ?? 0) + alternate.recovered,
    crossSource: alternate.matched + alternate.recovered,
    detached: alternate.detached,
  };
}

// Revisit pre-upgrade staging on the first enabled worker pass. Subsequent
// uploads reconcile their own windows, so idle ticks need only check expiry.
let recoverHistory = true;
export async function sweepUnmatchedHeartRate() {
  const [pending] = await connection()`
    select 1 from apple_health.heart_rate_samples
    where workout_uuid is null and received_at <= now()-make_interval(hours => ${unmatchedLifetimeHours}) limit 1`;
  if (!pending && !recoverHistory) return;
  await transaction(async (tx) => {
    await tx`delete from apple_health.heart_rate_samples where uuid in (
      select uuid from apple_health.heart_rate_samples
      where workout_uuid is null and received_at <= now()-make_interval(hours => ${unmatchedLifetimeHours})
      order by received_at limit 5000
    )`;
    const windows = await affectedWindows(tx, [], { ranges: [], recoverPending: true });
    await matchOtherWriters(tx, windows, []);
  });
  recoverHistory = false;
}
