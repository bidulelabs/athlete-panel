import {
  maxPowerSamples,
  meanMaxTableSchema,
  powerCurveSchema,
  powerSampleSecondsSteps,
  powerStreamInputSchema,
  type PowerCurve,
  type PowerStreamInput,
} from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import { derivePowerCurve, powerCurveModelVersion, normalizePowerStream } from './power-curve';

/**
 * Store one recording's power and derive its mean-maximal table in the same write, so a
 * stored stream never exists without the table every read uses. Replaying an import
 * replaces both. The caller supplies the rider's calendar day for the recording.
 */
export async function savePowerStream(
  tx: Transaction,
  input: PowerStreamInput & { localDate: string },
) {
  const { localDate, ...recording } = input;
  const stream = powerStreamInputSchema.parse(recording);
  const normalized = normalizePowerStream(stream);
  assert(
    normalized.watts.length <= maxPowerSamples,
    'power_stream_too_long',
    'That recording is longer than the stored power stream can hold, even thinned.',
  );
  const curve = derivePowerCurve(stream);
  // Only the indexes with nothing recorded, which is empty for most recordings. A reader
  // comparing a plan with a ride needs the difference between a measured zero and a gap;
  // the curve does not, and still reads `watts` alone.
  const unrecorded = normalized.recorded.flatMap((value, index) => (value ? [] : [index]));
  await tx`insert into activity_records.power_streams(activity_id,started_at,sample_seconds,watts,unrecorded,distance_meters)
    values(${stream.activityId},${stream.startedAt},${normalized.sampleSeconds},${tx.json(normalized.watts)},${tx.json(unrecorded)},${normalized.distanceMeters ? tx.json(normalized.distanceMeters) : null})
    on conflict(activity_id) do update set started_at=excluded.started_at,
      sample_seconds=excluded.sample_seconds,watts=excluded.watts,unrecorded=excluded.unrecorded,
      distance_meters=excluded.distance_meters`;
  await tx`insert into activity_records.power_curves(activity_id,local_date,duration_seconds,sample_seconds,mean_max,late_mean_max,has_distance,model_version)
    values(${stream.activityId},${localDate},${curve.durationSeconds},${curve.sampleSeconds},${tx.json(curve.meanMax)},${curve.lateMeanMax ? tx.json(curve.lateMeanMax) : null},${curve.hasDistance},${powerCurveModelVersion})
    on conflict(activity_id) do update set local_date=excluded.local_date,
      duration_seconds=excluded.duration_seconds,sample_seconds=excluded.sample_seconds,
      mean_max=excluded.mean_max,late_mean_max=excluded.late_mean_max,
      has_distance=excluded.has_distance,model_version=excluded.model_version`;
  return { durationSeconds: curve.durationSeconds, sampleSeconds: curve.sampleSeconds };
}

export async function removePowerRecordings(tx: Transaction, ids: string[]) {
  if (!ids.length) return;
  await tx`delete from activity_records.power_curves where activity_id=any(${ids})`;
  await tx`delete from activity_records.power_streams where activity_id=any(${ids})`;
}

/**
 * Mean-maximal tables of the cycling rides in a date range. Bounded by the range and
 * never joined to the streams themselves, which stay unread at plan time.
 */
export async function readPowerCurves(
  tx: Transaction,
  range: { from: string; to: string },
): Promise<PowerCurve[]> {
  const rows = await tx<
    {
      activity_id: string;
      local_date: string;
      duration_seconds: number;
      sample_seconds: number;
      mean_max: unknown;
      late_mean_max: unknown;
      has_distance: boolean;
    }[]
  >`select c.activity_id,c.local_date::text as local_date,c.duration_seconds,c.sample_seconds,
      c.mean_max,c.late_mean_max,c.has_distance
    from activity_records.power_curves c
    join activity_records.visible_records r on r.kind='activity' and r.id=c.activity_id and not r.deleted
    where c.local_date between ${range.from} and ${range.to}
      and r.data->>'sport'='cycling' and c.model_version=${powerCurveModelVersion}
    order by c.local_date,c.activity_id`;
  return rows.map((row) =>
    powerCurveSchema.parse({
      activityId: row.activity_id,
      localDate: row.local_date,
      durationSeconds: row.duration_seconds,
      sampleSeconds: row.sample_seconds,
      meanMax: meanMaxTableSchema.parse(row.mean_max),
      lateMeanMax: row.late_mean_max === null ? null : meanMaxTableSchema.parse(row.late_mean_max),
      hasDistance: row.has_distance,
    }),
  );
}

/** How many cycling rides the range holds at all, so a curve can say what it is built on. */
export async function countCyclingRides(tx: Transaction, range: { from: string; to: string }) {
  const [row] = await tx<{ count: number }[]>`
    select count(*)::int as count from activity_records.visible_records
    where kind='activity' and not deleted and data->>'sport'='cycling'
      and data->>'localDate' between ${range.from} and ${range.to}`;
  return row?.count ?? 0;
}

/** The stored samples of one recording. Read only to compare a plan with the ride. */
/**
 * One stored recording, with its samples as they were written: watts, whether each one was
 * recorded at all, and the distance reached at each. `watts` of an unrecorded sample is the
 * zero the curve wants; `recorded` is what tells a reader that the zero means nothing. A
 * sample the recording gave no position for keeps a null distance, never a zero, so it is
 * not read as the course's first metre.
 */
export async function readPowerStream(tx: Transaction, activityId: string) {
  const [row] = await tx<
    {
      started_at: string;
      sample_seconds: number;
      watts: unknown;
      unrecorded: unknown;
      distance_meters: unknown;
    }[]
  >`select started_at,sample_seconds,watts,unrecorded,distance_meters
    from activity_records.power_streams where activity_id=${activityId}`;
  if (!row) return null;
  const watts = row.watts as number[];
  const gaps = new Set((row.unrecorded as number[] | null) ?? []);
  return {
    startedAt: row.started_at,
    // A width this store only ever writes from `powerSampleSecondsSteps`, which is what lets
    // a read feed the same normalization the write went through.
    sampleSeconds: storedSampleSeconds(row.sample_seconds),
    watts,
    recorded: watts.map((_, index) => !gaps.has(index)),
    distanceMeters: (row.distance_meters as (number | null)[] | null) ?? null,
  };
}

/** The stored width as one of the supported steps, or the nearest one at or above it. */
const storedSampleSeconds = (value: number): (typeof powerSampleSecondsSteps)[number] =>
  powerSampleSecondsSteps.find((step) => step === value) ??
  powerSampleSecondsSteps.find((step) => step > value) ??
  powerSampleSecondsSteps.at(-1)!;

export async function activityIdsWithPower(tx: Transaction, ids: string[]) {
  if (!ids.length) return new Set<string>();
  const rows = await tx<{ activity_id: string }[]>`
    select activity_id from activity_records.power_curves where activity_id=any(${ids})`;
  return new Set(rows.map(({ activity_id }) => activity_id));
}

/**
 * Recent cycling rides that carry a saved route, whether or not power was recorded. How
 * fast the athlete descends is read from the route and its timestamps alone, so a ride from
 * before they owned a power meter still says something about their descending.
 */
export async function listCyclingRidesWithRoute(tx: Transaction, take: number) {
  const rows = await tx<{ id: string }[]>`
    select r.id from activity_records.visible_records r
    join activity_records.routes t on t.activity_id=r.id
    where r.kind='activity' and not r.deleted and r.data->>'sport'='cycling'
    order by r.data->>'localDate' desc, r.id desc limit ${take}`;
  return rows.map(({ id }) => ({ id }));
}

/**
 * Recent cycling rides that carry both a saved route and recorded power: the only rides a
 * pacing plan can be checked against. Bounded, newest first.
 */
export async function listCyclingRidesWithRouteAndPower(tx: Transaction, take: number) {
  const rows = await tx<{ id: string; data: unknown }[]>`
    select r.id,r.data from activity_records.visible_records r
    join activity_records.power_curves c on c.activity_id=r.id
    join activity_records.routes t on t.activity_id=r.id
    where r.kind='activity' and not r.deleted and r.data->>'sport'='cycling'
    order by r.data->>'localDate' desc, r.id desc limit ${take}`;
  return rows.map(({ id, data }) => ({ id, activity: data as Record<string, unknown> }));
}
