import {
  durabilityFromSeconds,
  durabilityRideSeconds,
  maxPowerSamples,
  meanMaxDurationsSeconds,
  powerSampleSecondsSteps,
  type MeanMaxTable,
  type PowerStreamInput,
} from '@athlete-panel/contracts';

/** Bumped when this derivation changes, so stored tables can be recognised as stale. */
export const powerCurveModelVersion = 1;

export type NormalizedPowerStream = {
  sampleSeconds: number;
  /** A coasting sample and a recording gap both read as zero watts; the share of gaps is reported. */
  watts: number[];
  /**
   * Whether power was recorded for each sample, parallel to `watts`. The curve wants a gap
   * read as zero — dead time on the bike is dead time either way — but a reader comparing a
   * plan with a ride must tell one from the other: a section the power meter never covered
   * reads blank and stops the work-capacity replay, where a measured zero does not.
   */
  recorded: boolean[];
  /**
   * Distance from the start at each sample, parallel to `watts`, and null for a sample the
   * recording gave no position for. A dropout is not the start line: filling it with zero
   * placed those samples at the course's first metre, which lent their watts and their
   * seconds to the opening section and replayed them out of the order they were ridden in.
   * Null for the whole stream where no sample carries a position at all, which is what lets
   * a reader say the recording cannot be placed on a course rather than place it wrongly.
   */
  distanceMeters: (number | null)[] | null;
  gapShare: number;
};

/** The last value of a window that was actually read, or null when none of it was. */
export const lastKnown = (values: readonly (number | null)[]): number | null => {
  for (let index = values.length - 1; index >= 0; index--) {
    const value = values[index];
    if (value !== null && value !== undefined) return value;
  }
  return null;
};

const average = (values: readonly number[]) =>
  values.reduce((sum, value) => sum + value, 0) / values.length;

/**
 * One second a sample up to twelve hours. A longer recording is averaged into wider
 * buckets until it fits, so a twenty-four hour ride still stores one row. The widths are
 * `powerSampleSecondsSteps`, and the input carries one of them: each step divides the next
 * exactly, which is what keeps the bucket factor a whole number of source samples.
 * [ADR 062](../../docs/decisions/062-recorded-power-streams.md)
 */
export function normalizePowerStream(stream: PowerStreamInput): NormalizedPowerStream {
  const gaps = stream.watts.filter((value) => value === null).length;
  // A width the thinning can actually step through, which the input schema is what guarantees.
  let sampleSeconds: number = stream.sampleSeconds;
  let watts = stream.watts.map((value) => value ?? 0);
  let recorded = stream.watts.map((value) => value !== null);
  // Kept nullable, never zero-filled: see `NormalizedPowerStream.distanceMeters`.
  let distanceMeters: (number | null)[] | null = stream.distanceMeters?.slice() ?? null;
  while (watts.length > maxPowerSamples) {
    const next = powerSampleSecondsSteps.find((step) => step > sampleSeconds);
    const factor = next ? next / sampleSeconds : 2;
    const sourceWatts = watts;
    const sourceRecorded = recorded;
    const sourceDistance = distanceMeters;
    const buckets = Math.ceil(sourceWatts.length / factor);
    watts = Array.from({ length: buckets }, (_, index) =>
      Math.round(average(sourceWatts.slice(index * factor, (index + 1) * factor))),
    );
    // A bucket counts as recorded only where **every** one of its samples was. The watts it
    // carries are the average of a zero-filled window, which is what the mean-maximal
    // derivation wants and exactly what a reader of single samples must not take for a
    // reading: a bucket of 400 W and a gap averages to a measured 200 W, which would turn
    // what a ride spent into recovery. A partly covered bucket is a gap to that reader, and
    // the curve keeps using the same zero-filled watts it always has.
    recorded = Array.from({ length: buckets }, (_, index) =>
      sourceRecorded.slice(index * factor, (index + 1) * factor).every(Boolean),
    );
    // Distance is cumulative, so a bucket keeps the distance reached at its last sample that
    // carries one. A bucket of nothing but dropouts stays null rather than borrowing the
    // position of a sample outside it.
    distanceMeters =
      sourceDistance &&
      Array.from({ length: buckets }, (_, index) =>
        lastKnown(sourceDistance.slice(index * factor, (index + 1) * factor)),
      );
    sampleSeconds = next ?? sampleSeconds * 2;
  }
  if (distanceMeters && distanceMeters.length !== watts.length) distanceMeters = null;
  // A distance array in which nothing was ever read is no distance at all. Kept as an array,
  // it answered "does this recording carry distance?" with yes and then placed every sample
  // at the start line.
  if (distanceMeters?.every((value) => value === null)) distanceMeters = null;
  return {
    sampleSeconds,
    watts,
    recorded,
    distanceMeters,
    gapShare: gaps / Math.max(1, stream.watts.length),
  };
}

function meanMaxFrom(watts: readonly number[], sampleSeconds: number): MeanMaxTable {
  const prefix = [0];
  for (const value of watts) prefix.push(prefix.at(-1)! + value);
  return meanMaxDurationsSeconds.map((durationSeconds) => {
    const window = Math.round(durationSeconds / sampleSeconds);
    if (window < 1 || window > watts.length) return null;
    let best = 0;
    for (let start = 0; start + window <= watts.length; start++)
      best = Math.max(best, prefix[start + window]! - prefix[start]!);
    return Number((best / window).toFixed(1));
  });
}

export type DerivedPowerCurve = {
  durationSeconds: number;
  sampleSeconds: number;
  meanMax: MeanMaxTable;
  lateMeanMax: MeanMaxTable | null;
  hasDistance: boolean;
  gapShare: number;
};

/**
 * The mean-maximal table of one recording, plus the same table restricted to the part
 * after the third hour for a ride long enough to measure fade rather than assume it.
 */
export function derivePowerCurve(stream: PowerStreamInput): DerivedPowerCurve {
  const normalized = normalizePowerStream(stream);
  const durationSeconds = normalized.watts.length * normalized.sampleSeconds;
  const lateFrom = Math.floor(durabilityFromSeconds / normalized.sampleSeconds);
  const late = normalized.watts.slice(lateFrom);
  return {
    durationSeconds,
    sampleSeconds: normalized.sampleSeconds,
    meanMax: meanMaxFrom(normalized.watts, normalized.sampleSeconds),
    lateMeanMax:
      durationSeconds >= durabilityRideSeconds && late.length > 1
        ? meanMaxFrom(late, normalized.sampleSeconds)
        : null,
    hasDistance: normalized.distanceMeters !== null,
    gapShare: normalized.gapShare,
  };
}

/**
 * Power held between two distances of a recording, for comparing a plan with the ride.
 *
 * Samples with no power recorded are left out, not averaged in as zero: a stretch the
 * recording covered but the power meter did not would otherwise read as coasting. Samples
 * with no position are left out too, for the same reason read the other way round: the
 * course cannot say where they were ridden. Null where nothing was recorded between those
 * distances, which is what lets a section read blank rather than as 0 W.
 */
export function heldPowerBetween(
  stream: Pick<NormalizedPowerStream, 'watts' | 'recorded' | 'distanceMeters' | 'sampleSeconds'>,
  fromMeters: number,
  toMeters: number,
): { watts: number; seconds: number } | null {
  if (!stream.distanceMeters) return null;
  const inside = stream.watts.filter((_, index) => {
    const meters = stream.distanceMeters![index];
    // A sample with no position is nowhere on the course, so it belongs to no section.
    if (meters === null || meters === undefined) return false;
    return stream.recorded[index] !== false && meters >= fromMeters && meters < toMeters;
  });
  if (!inside.length) return null;
  return {
    watts: Number(average(inside).toFixed(1)),
    seconds: inside.length * stream.sampleSeconds,
  };
}
