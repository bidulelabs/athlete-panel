import {
  durabilityFromSeconds,
  durabilityRideSeconds,
  maxPowerSamples,
  meanMaxDurationsSeconds,
  powerSampleSecondsSteps,
  type MeanMaxTable,
  type PowerStreamSubmission,
} from '@athlete-panel/contracts';

/** Bumped when this derivation changes, so stored tables can be recognised as stale. */
export const powerCurveModelVersion = 1;

export type NormalizedPowerStream = {
  sampleSeconds: number;
  /** A coasting sample and a recording gap both read as zero watts; the share of gaps is reported. */
  watts: number[];
  distanceMeters: number[] | null;
  /**
   * The series recorded beside the watts, each one value per stored sample, or null where the
   * recording carried none. Unlike the watts, these keep their dropouts: a null stays null so a
   * reader can draw a break in the line instead of a value nobody measured.
   * [ADR 064](../../docs/decisions/064-recorded-activity-streams.md)
   */
  heartRateBpm: (number | null)[] | null;
  cadenceRpm: (number | null)[] | null;
  speedMps: (number | null)[] | null;
  lapIndex: (number | null)[] | null;
  elevationMeters: (number | null)[] | null;
  gapShare: number;
};

const average = (values: readonly number[]) =>
  values.reduce((sum, value) => sum + value, 0) / values.length;

/**
 * One bucket of a series that keeps its dropouts: the mean of what was actually measured,
 * and null when the whole bucket was a gap. Averaging a null as nought would invent a reading
 * for seconds no sensor spoke about, which is the one thing these series must not do.
 */
function bucketMean(values: readonly (number | null)[], decimals: number): number | null {
  const measured = values.filter((value): value is number => value !== null);
  if (!measured.length) return null;
  const mean = average(measured);
  return decimals ? Number(mean.toFixed(decimals)) : Math.round(mean);
}

/** Thin a series that keeps its dropouts into `buckets` buckets of `factor` samples. */
function thinSeries(
  values: readonly (number | null)[],
  buckets: number,
  factor: number,
  decimals: number,
): (number | null)[] {
  return Array.from({ length: buckets }, (_, index) =>
    bucketMean(values.slice(index * factor, (index + 1) * factor), decimals),
  );
}

/**
 * One second a sample up to twelve hours. A longer recording is averaged into wider
 * buckets until it fits, so a twenty-four hour ride still stores one row.
 * [ADR 062](../../docs/decisions/062-recorded-power-streams.md)
 */
export function normalizePowerStream(stream: PowerStreamSubmission): NormalizedPowerStream {
  const gaps = stream.watts.filter((value) => value === null).length;
  let state: ThinningState = {
    sampleSeconds: stream.sampleSeconds,
    watts: stream.watts.map((value) => value ?? 0),
    distanceMeters: stream.distanceMeters?.map((value) => value ?? 0) ?? null,
    heartRateBpm: stream.heartRateBpm ? [...stream.heartRateBpm] : null,
    cadenceRpm: stream.cadenceRpm ? [...stream.cadenceRpm] : null,
    speedMps: stream.speedMps ? [...stream.speedMps] : null,
    lapIndex: stream.lapIndex ? [...stream.lapIndex] : null,
    elevationMeters: stream.elevationMeters ? [...stream.elevationMeters] : null,
  };
  while (state.watts.length > maxPowerSamples) state = thinOnce(state);
  const aligned = <T>(series: T[] | null) =>
    series && series.length === state.watts.length ? series : null;
  return {
    sampleSeconds: state.sampleSeconds,
    watts: state.watts,
    distanceMeters: aligned(state.distanceMeters),
    heartRateBpm: aligned(state.heartRateBpm),
    cadenceRpm: aligned(state.cadenceRpm),
    speedMps: aligned(state.speedMps),
    lapIndex: aligned(state.lapIndex),
    elevationMeters: aligned(state.elevationMeters),
    gapShare: gaps / Math.max(1, stream.watts.length),
  };
}

type ThinningState = {
  sampleSeconds: number;
  watts: number[];
  distanceMeters: number[] | null;
  heartRateBpm: (number | null)[] | null;
  cadenceRpm: (number | null)[] | null;
  speedMps: (number | null)[] | null;
  lapIndex: (number | null)[] | null;
  elevationMeters: (number | null)[] | null;
};

/** One widening of the sample step, carrying every series of the recording with it. */
function thinOnce(state: ThinningState): ThinningState {
  const next = powerSampleSecondsSteps.find((step) => step > state.sampleSeconds);
  const factor = next ? next / state.sampleSeconds : 2;
  const buckets = Math.ceil(state.watts.length / factor);
  const distance = state.distanceMeters;
  return {
    sampleSeconds: next ?? state.sampleSeconds * 2,
    watts: Array.from({ length: buckets }, (_, index) =>
      Math.round(average(state.watts.slice(index * factor, (index + 1) * factor))),
    ),
    // Distance is cumulative, so a bucket keeps the distance reached at its last sample.
    distanceMeters:
      distance &&
      Array.from(
        { length: buckets },
        (_, index) => distance[Math.min((index + 1) * factor, distance.length) - 1]!,
      ),
    heartRateBpm: state.heartRateBpm && thinSeries(state.heartRateBpm, buckets, factor, 0),
    cadenceRpm: state.cadenceRpm && thinSeries(state.cadenceRpm, buckets, factor, 0),
    speedMps: state.speedMps && thinSeries(state.speedMps, buckets, factor, 2),
    elevationMeters: state.elevationMeters && thinSeries(state.elevationMeters, buckets, factor, 1),
    // A lap is a label, not a quantity: averaging two of them names a lap that never ran. A
    // bucket straddling a lap boundary is attributed to the lap it started in.
    lapIndex:
      state.lapIndex &&
      Array.from(
        { length: buckets },
        (_, index) =>
          state.lapIndex!.slice(index * factor, (index + 1) * factor).find((v) => v !== null) ??
          null,
      ),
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
export function derivePowerCurve(stream: PowerStreamSubmission): DerivedPowerCurve {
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

/** Power held between two distances of a recording, for comparing a plan with the ride. */
export function heldPowerBetween(
  stream: Pick<NormalizedPowerStream, 'watts' | 'distanceMeters' | 'sampleSeconds'>,
  fromMeters: number,
  toMeters: number,
): { watts: number; seconds: number } | null {
  if (!stream.distanceMeters) return null;
  const inside = stream.watts.filter((_, index) => {
    const meters = stream.distanceMeters![index]!;
    return meters >= fromMeters && meters < toMeters;
  });
  if (!inside.length) return null;
  return {
    watts: Number(average(inside).toFixed(1)),
    seconds: inside.length * stream.sampleSeconds,
  };
}
