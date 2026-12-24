import {
  descentBandEvidenceMeters,
  descentBandFloorPercent,
  descentBandPercent,
  descentGradePercent,
  descentSampleMeters,
  descentSpeedCapKmh,
  descentSpeedPercentile,
  type DescentProfile,
} from '@athlete-panel/contracts';
import { groundDistance } from './geometry';

type Sample = { gradePercent: number; speedKmh: number; meters: number };

/**
 * Speed samples from one recorded ride, over windows of about `descentSampleMeters`.
 *
 * The window is what makes this readable at all. Between two GPS fixes a few metres apart,
 * an elevation error of a metre reads as a 20% gradient and the speed is whatever the clock
 * rounded to, so point-to-point samples are mostly noise. Over 100 m both settle.
 */
export function descentSamples(
  points: readonly {
    latitude: number;
    longitude: number;
    elevation: number | null;
    time: number | null;
  }[],
): Sample[] {
  const samples: Sample[] = [];
  let meters = 0;
  let seconds = 0;
  let rise = 0;
  for (let index = 1; index < points.length; index++) {
    const before = points[index - 1]!;
    const after = points[index]!;
    if (before.time === null || after.time === null) continue;
    if (before.elevation === null || after.elevation === null) continue;
    const step = groundDistance(before, after);
    const elapsed = (after.time - before.time) / 1000;
    // A pause, a lost fix or a tunnel: a gap carries no speed, and the window it would land
    // in is dropped rather than credited with distance covered while the clock ran on.
    if (step <= 0 || elapsed <= 0 || elapsed > 30 || step / elapsed > 36) {
      meters = 0;
      seconds = 0;
      rise = 0;
      continue;
    }
    meters += step;
    seconds += elapsed;
    rise += after.elevation - before.elevation;
    if (meters < descentSampleMeters) continue;
    samples.push({
      gradePercent: (100 * rise) / meters,
      speedKmh: (meters / seconds) * 3.6,
      meters,
    });
    meters = 0;
    seconds = 0;
    rise = 0;
  }
  return samples;
}

/** The band a gradient falls in, as the band's upper edge: −6.4% belongs to the −6% band. */
const bandOf = (gradePercent: number) =>
  Math.ceil(gradePercent / descentBandPercent) * descentBandPercent;

/** A weighted percentile, so a long descent counts for more than a short one. */
function weightedPercentile(samples: readonly Sample[], share: number) {
  const sorted = [...samples].sort((left, right) => left.speedKmh - right.speedKmh);
  const total = sorted.reduce((sum, sample) => sum + sample.meters, 0);
  let seen = 0;
  for (const sample of sorted) {
    seen += sample.meters;
    if (seen >= total * share) return sample.speedKmh;
  }
  return sorted.at(-1)?.speedKmh ?? 0;
}

/**
 * The speed the rider descends at, per gradient band, from their own recorded rides.
 *
 * A high percentile rather than a maximum or a mean: the maximum is one lucky straight or
 * one bad GPS fix, and the mean is dragged down by every village, junction and hairpin on
 * the descent. The 85th percentile of the metres descended is what the rider holds where
 * the road allows it, which is what a plan needs.
 *
 * Nothing here extrapolates. A band with less than `descentBandEvidenceMeters` behind it is
 * left out and the plan falls back to its stated assumption for that gradient.
 */
export function descentProfileFrom(samples: readonly Sample[], ridesMeasured: number) {
  const byBand = new Map<number, Sample[]>();
  for (const sample of samples) {
    if (sample.gradePercent > descentGradePercent) continue;
    if (sample.gradePercent < descentBandFloorPercent) continue;
    const band = bandOf(sample.gradePercent);
    byBand.set(band, [...(byBand.get(band) ?? []), sample]);
  }
  const bands = [...byBand]
    .map(([gradePercent, inBand]) => ({
      gradePercent,
      speedKmh: Number(weightedPercentile(inBand, descentSpeedPercentile).toFixed(1)),
      meters: Math.round(inBand.reduce((sum, sample) => sum + sample.meters, 0)),
    }))
    .filter((band) => band.meters >= descentBandEvidenceMeters && band.speedKmh > 0)
    .sort((left, right) => right.gradePercent - left.gradePercent);
  return { bands, ridesMeasured };
}

/**
 * The speed to plan a descent of this gradient at.
 *
 * Between measured bands the figure is interpolated, because a rider who descends −4% at
 * 52 km/h and −8% at 61 km/h plainly does not jump at −6%. Past the steepest band measured
 * the last figure is held rather than extended: a rider braking at 61 km/h on −8% is at
 * their own limit, not at gravity's, and steeper ground does not raise that limit. Where no
 * band carries enough evidence the stated assumption stands.
 */
export function descentCeilingKmh(profile: DescentProfile, gradePercent: number): number {
  const bands = profile.bands;
  if (!bands.length) return descentSpeedCapKmh;
  const steepest = bands.at(-1)!;
  const gentlest = bands[0]!;
  if (gradePercent <= steepest.gradePercent) return steepest.speedKmh;
  if (gradePercent >= gentlest.gradePercent) return gentlest.speedKmh;
  for (let index = 1; index < bands.length; index++) {
    const steeper = bands[index]!;
    const gentler = bands[index - 1]!;
    if (gradePercent < steeper.gradePercent) continue;
    const span = gentler.gradePercent - steeper.gradePercent;
    const share = span > 0 ? (gentler.gradePercent - gradePercent) / span : 0;
    return gentler.speedKmh + share * (steeper.speedKmh - gentler.speedKmh);
  }
  return steepest.speedKmh;
}
