import { recordingLaps } from './recording-laps';
import type { Activity, BenchmarkEffort } from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
import { digest, canonical } from '../../packages/host/src/crypto';
import { readPowerStream } from './power-repository';

// Retain the activity track's one-based lap numbering. Never interpolate a
// missing sample, join disjoint laps, or use the downsampled chart for a test.
export async function benchmarkEfforts(tx: Transaction, a: Activity) {
  const stream = await readPowerStream(tx, a.id);
  const efforts: BenchmarkEffort[] = [
    {
      lap: null,
      fromSeconds: 0,
      fromMeters: 0,
      durationSeconds: a.elapsedSeconds ?? null,
      distanceMeters: a.distanceMeters,
      averagePowerWatts:
        a.elapsedSeconds && a.averagePowerBasis === 'elapsed'
          ? (a.averagePowerWatts ?? null)
          : null,
    },
  ];
  // Wider buckets lose both missing watts and the position of a lap boundary.
  // A whole-session device average can still stand on its own, never for a lap.
  if (
    stream?.sampleSeconds === 1 &&
    stream.watts.length === a.elapsedSeconds &&
    Date.parse(stream.startedAt) === Date.parse(a.startedAt) &&
    (a.provider !== 'igpsport' || a.igpsport?.exactSampleGrid)
  ) {
    const { watts, lapIndex, distanceMeters } = stream;
    const [meter] = await tx`select 1 from activity_records.power_curves where activity_id=${a.id}`;
    // A stored zero could be coasting or a normalized dropout. Prefer an
    // explicit device average in that case, never impute a missing lap reading.
    const mean = (values: number[]) =>
      meter && values.length && values.every((w) => Number.isFinite(w) && w > 0)
        ? Number((values.reduce((n, w) => n + w, 0) / values.length).toFixed(3))
        : null;
    const whole = efforts[0]!;
    whole.averagePowerWatts = mean(watts) ?? whole.averagePowerWatts;
    recordingLaps(lapIndex)
      .slice(0, 1000)
      .forEach((group, index) => {
        const start = group[0]!,
          end = group.at(-1)!;
        const d0 = distanceMeters?.[start],
          d1 = distanceMeters?.[end];
        if (end - start + 1 !== group.length) return;
        efforts.push({
          lap: index + 1,
          fromSeconds: start,
          fromMeters: d0 != null && (d0 > 0 || start === 0) ? d0 : null,
          durationSeconds: group.length,
          distanceMeters:
            d0 != null && (d0 > 0 || start === 0) && d1 != null && d1 >= d0 ? d1 - d0 : null,
          averagePowerWatts: mean(watts.slice(start, end + 1)),
        });
      });
  }
  return {
    efforts,
    stamp: digest(
      canonical({
        id: a.id,
        revision: a.revision,
        efforts,
        stream: stream && [
          stream.startedAt,
          stream.sampleSeconds,
          stream.lapIndex,
          stream.watts,
          stream.distanceMeters,
        ],
      }),
    ),
  };
}
