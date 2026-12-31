import type { HeartReading } from '@athlete-panel/contracts';
import { heartRateIntervals, meanHeartReadings } from '../activity-records/public/shared';

// Only consider a continuous, dense recording which independently explains the
// workout summary. The chart and agent use the same gap and conflict rules.
function consistentCoverage(
  readings: HeartReading[],
  elapsedSeconds: number,
  summaryBpm: number | null,
) {
  if (!summaryBpm || elapsedSeconds < 300) return 0;
  let covered = 0,
    weighted = 0;
  let first = Infinity,
    last = -Infinity;
  for (const { elapsedSeconds: t } of readings) {
    first = Math.min(first, t);
    last = Math.max(last, t);
  }
  for (const { from, to, bpm } of heartRateIntervals(readings)) {
    covered += to - from;
    weighted += (to - from) * bpm;
  }
  // A conflict or a gap omits at least one interval, even on a long recording
  // with excellent overall coverage. Allow only floating point rounding error.
  return covered >= elapsedSeconds * 0.95 &&
    last - first - covered < 1e-6 &&
    Math.round(weighted / covered) === Math.round(summaryBpm)
    ? covered
    : 0;
}

export function consistentHeartRate(
  readings: HeartReading[],
  elapsedSeconds: number,
  summaryBpm: number | null,
) {
  return consistentCoverage(readings, elapsedSeconds, summaryBpm) > 0;
}

function closePairsAtTwoHertz(readings: HeartReading[], occupied: number, duration: number) {
  if (
    readings.length < duration * 1.8 ||
    readings.length > duration * 2.2 ||
    occupied < duration * 0.95
  )
    return false;
  let closePairs = 0;
  for (let i = 0; i < readings.length;) {
    const first = readings[i]!;
    let j = i + 1;
    while (j < readings.length && readings[j]!.elapsedSeconds === first.elapsedSeconds) j++;
    // The store orders each instant by bpm. Large disagreements or bursts
    // could be different sensors hidden behind the same display name.
    const spread = readings[j - 1]!.bpm! - first.bpm!;
    if (j - i > 4 || spread > 5) return false;
    if (j - i === 2 && spread <= 2) closePairs++;
    i = j;
  }
  return closePairs >= occupied * 0.75;
}

// Some senders quantize multiple sensor samples to a whole second. Normalize
// only after checking cadence and agreement within a single writer. These are
// conservative eligibility limits for a single recording. They cannot identify a device.
export function reviewSeries(
  readings: HeartReading[],
  duration: number,
  summary: number | null,
  wholeSecondPoints: boolean,
) {
  const means = meanHeartReadings(readings);
  const perSecond = means.length < readings.length;
  if (perSecond && (!wholeSecondPoints || !closePairsAtTwoHertz(readings, means.length, duration)))
    return;
  const covered = consistentCoverage(perSecond ? means : readings, duration, summary);
  if (!covered) return;
  return {
    perSecond,
    coverage: perSecond ? Math.min(1, means.length / duration) : Math.min(1, covered / duration),
  };
}

// A heart-only writer or a second incidental writer needs stronger evidence
// than the original single registered source rule. Require individual seconds
// to be observed, even when interpolation would give excellent time coverage.
export function automaticSeries(
  readings: HeartReading[],
  duration: number,
  summary: number | null,
  wholeSecondPoints: boolean,
  total: number,
) {
  if (
    !wholeSecondPoints ||
    total - readings.length >= 10 ||
    readings.length < total * 0.99 ||
    readings.length < duration * 0.95
  )
    return;
  return reviewSeries(readings, duration, summary, wholeSecondPoints);
}
