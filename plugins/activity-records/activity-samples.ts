import {
  activitySamplesQuerySchema,
  activitySamplesResultSchema,
  samplePageSize,
  type ActivitySamplesQuery,
  type GrantScope,
  type HeartReading,
  type ActivityGpsPoint,
} from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
import { digest } from '../../packages/host/src/crypto';
import { assert } from '../../packages/host/src/errors';
import { appleActivityReadings } from '../../instance/activity-sources';
import { sampleSelection } from './activity-comparison';
import { readComparisonGrid } from './power-repository';
import { readComparisonTrack } from './track-points';
import { meanHeartReadings, sampleSummary } from './sample-intervals';

export async function readActivitySamples(
  tx: Transaction,
  access: GrantScope,
  grantId: string,
  body: unknown,
) {
  const q = activitySamplesQuerySchema.parse(body);
  const { recording, assertDates } = await sampleSelection(tx, access, q);
  const { option, start } = recording;
  const { id, revision, provider, date, sport, durationSeconds } = option;
  const elapsedSeconds = option.elapsedSeconds ?? null;
  const window = q.window;
  assert(
    !window || elapsedSeconds === null || window.to <= elapsedSeconds,
    'invalid_window',
    'Choose elapsed seconds within this recording.',
    400,
  );
  const offset = q.after?.offset ?? 0;
  const end = offset + samplePageSize;
  const inside = ({ elapsedSeconds: t }: { elapsedSeconds: number | null }) =>
    !window || (t !== null && t >= window.from && t <= window.to);
  const hr = q.streams.includes('heartRate') ? await readHeart(tx, recording) : undefined;
  const heart = hr?.readings;
  const points = q.streams.includes('gps') ? await readGps(tx, id, start) : undefined;
  checkTimes(start, assertDates, heart, points);
  const secondMeans =
    hr && 'perSecond' in hr && hr.perSecond ? meanHeartReadings(hr.readings) : undefined;
  const selected = hr && { ...hr, readings: hr.readings.filter(inside) };
  const gps = points?.filter(inside);
  // Heart-only uploads can change Apple's readings without changing the workout revision.
  const stamp = digest(
    JSON.stringify([grantId, id, revision, q.streams, window, heart, !!secondMeans]),
  );
  const next = nextPage(q, stamp, end, Math.max(selected?.readings.length ?? 0, gps?.length ?? 0));
  return activitySamplesResultSchema.parse({
    id,
    revision,
    stamp,
    provider,
    date,
    sport,
    startedAt: new Date(start).toISOString(),
    durationSeconds,
    elapsedSeconds,
    ...(selected && {
      heartRate: {
        source: selected.source,
        sampleSeconds: selected.sampleSeconds,
        total: selected.readings.length,
        readings: selected.readings.slice(offset, end),
        ...(secondMeans && {
          aggregation: 'mean-per-second',
          // Page both series independently, like the GPS and HR streams.
          secondMeans: secondMeans.filter(inside).slice(offset, end),
        }),
      },
    }),
    ...(gps && {
      gps: {
        source: points?.length ? 'gpx' : null,
        total: gps.length,
        points: gps.slice(offset, end),
      },
    }),
    ...(window && { summary: sampleSummary(window, heart, points, secondMeans) }),
    next,
  });
}

type Recording = Awaited<ReturnType<typeof sampleSelection>>['recording'];
async function readHeart(
  tx: Transaction,
  { option: { id, provider }, start, exactGrid }: Recording,
) {
  if (provider === 'apple-health') {
    const rows = await appleActivityReadings(tx, id);
    return {
      perSecond: rows[0]?.mean_per_second,
      source: rows.length ? 'apple-health' : null,
      sampleSeconds: null,
      readings: rows.map(({ started_at, bpm }) => ({
        elapsedSeconds: (started_at.getTime() - start) / 1000,
        bpm,
      })),
    };
  }
  const grid = exactGrid ? await readComparisonGrid(tx, id, ['heartRate']) : null;
  if (!grid?.heartRateBpm) return { source: null, sampleSeconds: null, readings: [] };
  const delta = (new Date(grid.startedAt).getTime() - start) / 1000;
  const readings = grid.heartRateBpm.map((bpm, i) => ({
    elapsedSeconds: delta + i * grid.sampleSeconds,
    bpm,
  }));
  return { source: 'recording-grid', sampleSeconds: grid.sampleSeconds, readings };
}

async function readGps(tx: Transaction, id: string, start: number): Promise<ActivityGpsPoint[]> {
  const [route] = await tx<
    { gpx: string }[]
  >`select gpx from activity_records.routes where activity_id=${id}`;
  return route
    ? readComparisonTrack(route.gpx).map(
        ({ time, latitude, longitude, elevationMeters, newSegment }) => ({
          elapsedSeconds: time === null ? null : (time - start) / 1000,
          latitude,
          longitude,
          elevationMeters,
          newSegment,
        }),
      )
    : [];
}

function checkTimes(
  start: number,
  assertDates: (first: number, last: number) => void,
  heart?: HeartReading[],
  points?: ActivityGpsPoint[],
) {
  // Imported track clocks may extend past the summary. Check the entire
  // requested series, even when the caller asks for a smaller window.
  let first = start,
    last = start;
  for (const series of [heart, points]) {
    if (!series) continue;
    for (const { elapsedSeconds: t } of series)
      if (t !== null) {
        first = Math.min(first, start + t * 1000);
        last = Math.max(last, start + t * 1000);
      }
  }
  assertDates(first, last);
}

function nextPage(q: ActivitySamplesQuery, stamp: string, end: number, total: number) {
  const offset = q.after?.offset ?? 0;
  assert(
    !q.after || (q.after.stamp === stamp && offset % samplePageSize === 0 && offset < total),
    'stale_context',
    'Refresh this recording and restart the sample read.',
    409,
  );
  return end < total ? { offset: end, stamp } : null;
}
