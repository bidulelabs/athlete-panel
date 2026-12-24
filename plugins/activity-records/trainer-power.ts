import {
  maxRecordedSamples,
  powerSampleSecondsSteps,
  type TrainerRide,
} from '@athlete-panel/contracts';

/**
 * A trainer ride's watt readings as the dense series the power store takes.
 *
 * The recording arrives as `[second, watts]` pairs against the ride clock. Most sit a second
 * apart, but the client doubles its stride once a ride outgrows the JSON transport, so a long
 * one arrives every two or four seconds instead. The store wants one cadence and one value per
 * slot, so the cadence is read back off the readings — the gap they most often sit at — rather
 * than assumed to be a second. Assuming a second for a thinned recording would leave every
 * other slot empty, and an empty slot counts as zero watts in the curve, which would quietly
 * halve what the ride says the rider can hold.
 *
 * A slot with no reading stays `null`. That is a dropout rather than a zero; the curve counts
 * the two alike, the way a power meter reports them, so what matters here is only that no watts
 * are invented for seconds the trainer never spoke about.
 *
 * Null where there is nothing worth storing: a ride with fewer than two readings says nothing
 * about what the rider can hold, and the stream schema will not take it either.
 */
export function densePowerSeries(
  samples: TrainerRide['powerSamples'],
  durationSeconds: number,
): { sampleSeconds: (typeof powerSampleSecondsSteps)[number]; watts: (number | null)[] } | null {
  const readings = samples.filter(([second]) => second >= 0 && second < durationSeconds);
  if (readings.length < 2) return null;
  const from = readings[0]![0];
  const span = readings.at(-1)![0] - from;
  const cadence = commonGap(readings);
  // The widest supported step the readings actually sit at, and never so fine that the series
  // outgrows what the store accepts.
  const sampleSeconds =
    [...powerSampleSecondsSteps]
      .reverse()
      .find((step) => step <= cadence && Math.floor(span / step) + 1 <= maxRecordedSamples) ??
    powerSampleSecondsSteps.find((step) => Math.floor(span / step) + 1 <= maxRecordedSamples) ??
    powerSampleSecondsSteps.at(-1)!;
  const slots = Math.min(maxRecordedSamples, Math.floor(span / sampleSeconds) + 1);
  const watts: (number | null)[] = Array.from({ length: slots }, () => null);
  for (const [second, value] of readings) {
    const slot = Math.round((second - from) / sampleSeconds);
    if (slot >= 0 && slot < slots) watts[slot] = value;
  }
  return watts.filter((value) => value !== null).length < 2 ? null : { sampleSeconds, watts };
}

/**
 * The gap the readings most often sit at, which is the recording's own cadence. The smallest
 * gap wins a tie, so one dropout in a second-by-second ride does not widen the whole series.
 */
function commonGap(readings: TrainerRide['powerSamples']) {
  const counts = new Map<number, number>();
  for (let i = 1; i < readings.length; i++) {
    const gap = readings[i]![0] - readings[i - 1]![0];
    if (gap > 0) counts.set(gap, (counts.get(gap) ?? 0) + 1);
  }
  let best = 1;
  let seen = 0;
  for (const [gap, count] of [...counts].sort((a, b) => a[0] - b[0]))
    if (count > seen) {
      best = gap;
      seen = count;
    }
  return best;
}
