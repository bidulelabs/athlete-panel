import {
  criticalPowerBoundsWatts,
  criticalPowerFitFromSeconds,
  criticalPowerFitToSeconds,
  meteredRidesForCurve,
  meteredRidesForFairConfidence,
  workCapacityBoundsJoules,
  type PowerConfidence,
  type PowerPrediction,
  type PowerProfile,
} from '@athlete-panel/contracts';

/** The curve is drawn this far, so the extrapolated part of the model is visible as such. */
export const curveEndSeconds = 86400;

export const confidenceWords: Record<PowerConfidence, string> = {
  low: 'Low',
  fair: 'Fair',
  good: 'Good',
};

export function durationLabel(seconds: number) {
  if (seconds < 60) return `${seconds} s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`;
  const hours = seconds / 3600;
  return `${Number.isInteger(hours) ? hours : hours.toFixed(1)} h`;
}

/** Where a duration sits on the logarithmic axis, as a share of its width. */
export function logPosition(seconds: number, fromSeconds: number, toSeconds: number) {
  if (toSeconds <= fromSeconds) return 0;
  return (
    (Math.log(Math.max(seconds, fromSeconds)) - Math.log(fromSeconds)) /
    (Math.log(toSeconds) - Math.log(fromSeconds))
  );
}

/**
 * One point of the drawn curve, as a reader asks for it: how long, how many watts, and
 * whether that figure was ridden or modelled. The curve exists to be read at a duration, so
 * every drawn point carries its own numbers rather than only its place in the box.
 */
export type CurveReading = {
  seconds: number;
  watts: number;
  basis: 'measured' | 'extrapolated';
  x: number;
  y: number;
};

export type CurveGeometry = {
  fromSeconds: number;
  toSeconds: number;
  topWatts: number;
  measured: { x: number; y: number }[];
  extrapolated: { x: number; y: number }[];
  /** Every drawn point, shortest first, measured before modelled. */
  readings: CurveReading[];
  criticalPowerY: number | null;
  ticks: { x: number; label: string }[];
  wattLines: { y: number; label: string }[];
};

const round = (value: number) => Number(value.toFixed(2));

/** Steps along the logarithmic axis for the part of the curve the model answers. */
const extrapolatedSamples = 24;

/**
 * The curve as plain numbers in a 0–1 box, so the drawing stays a drawing and the shape
 * can be asserted in a test without rendering anything.
 */
export function curveGeometry(profile: PowerProfile, sustainable: (seconds: number) => number) {
  const points = profile.curve;
  if (points.length < 2) return null;
  const fromSeconds = points[0]!.durationSeconds;
  const longest = points.at(-1)!.durationSeconds;
  const toSeconds = Math.max(longest, curveEndSeconds);
  // Past the longest bucket the model answers, and the page draws that part as a dashed
  // line in its own band so it is never read as something the athlete has ridden. It is
  // sampled at even steps along the logarithmic axis, not at a few multiples of the longest
  // effort: a straight segment from an hour to a day would read tens of watts away from the
  // answer the duration panel gives for the same duration, on the same screen.
  const beyond: { seconds: number; watts: number }[] =
    longest < toSeconds ? [{ seconds: longest, watts: points.at(-1)!.watts }] : [];
  for (let step = 1; step <= extrapolatedSamples; step += 1) {
    const seconds = longest * (toSeconds / longest) ** (step / extrapolatedSamples);
    if (seconds > longest && seconds <= toSeconds)
      beyond.push({ seconds, watts: sustainable(seconds) });
  }
  // The scale has to hold everything the page draws, not only what was ridden. A model
  // seeded from a typed FTP can stand well above every measured bucket — 260 W of FTP over
  // 150 W rides — and a scale taken from the measurements alone put its reference line, its
  // label and most of the dashed curve outside the drawing altogether.
  const topWatts =
    Math.max(
      ...points.map((point) => point.watts),
      ...beyond.map((point) => point.watts),
      profile.model?.criticalPowerWatts ?? 0,
    ) * 1.08;
  const at = (seconds: number, watts: number) => ({
    x: round(logPosition(seconds, fromSeconds, toSeconds)),
    y: round(1 - watts / topWatts),
  });
  const measured = points.map((point) => at(point.durationSeconds, point.watts));
  const extrapolated = beyond.map((point) => at(point.seconds, point.watts));
  const readings: CurveReading[] = [
    ...points.map((point) => ({
      seconds: point.durationSeconds,
      watts: point.watts,
      basis: 'measured' as const,
      ...at(point.durationSeconds, point.watts),
    })),
    // The first beyond-point repeats the last measured one, so it is left out: a reader
    // moving along the curve would otherwise meet the same duration twice, once labelled
    // measured and once modelled.
    ...beyond.slice(1).map((point) => ({
      seconds: point.seconds,
      watts: point.watts,
      basis: 'extrapolated' as const,
      ...at(point.seconds, point.watts),
    })),
  ];
  const wattStep = topWatts > 800 ? 200 : 100;
  const wattLines: CurveGeometry['wattLines'] = [];
  for (let watts = wattStep; watts < topWatts; watts += wattStep)
    wattLines.push({ y: round(1 - watts / topWatts), label: `${watts} W` });
  return {
    fromSeconds,
    toSeconds,
    topWatts: Math.round(topWatts),
    measured,
    extrapolated,
    readings,
    criticalPowerY: profile.model ? round(1 - profile.model.criticalPowerWatts / topWatts) : null,
    ticks: [60, 300, 1200, 3600, 10800, 21600, 43200, 86400]
      .filter((seconds) => seconds >= fromSeconds && seconds <= toSeconds)
      .map((seconds) => ({
        x: round(logPosition(seconds, fromSeconds, toSeconds)),
        label: durationLabel(seconds),
      })),
    wattLines,
  } satisfies CurveGeometry;
}

/** One line saying what the curve is built on, before any watt is read. */
export function builtOnHeadline(profile: PowerProfile) {
  if (profile.meteredRideCount === 0) return 'No ride in this period carries recorded power.';
  const rides = `${profile.meteredRideCount} ride${profile.meteredRideCount === 1 ? '' : 's'} with a power meter`;
  if (profile.meteredRideCount < meteredRidesForCurve)
    return `${rides}: not enough to draw a curve.`;
  return profile.meteredRideCount < meteredRidesForFairConfidence
    ? `${rides}. A curve this young is a starting point, not a verdict.`
    : `${rides}, out of ${profile.rideCount} cycling ride${profile.rideCount === 1 ? '' : 's'} in this period.`;
}

/**
 * What each of the two figures means, in plain words, beside the figure itself. Neither term
 * explains itself, and an athlete reading "work capacity above it" for the first time has no
 * way in. The sentences stay short enough to be read where they stand.
 */
export const modelTerms = (model: NonNullable<PowerProfile['model']>) => ({
  criticalPower: {
    label: 'Critical power',
    value: `${Math.round(model.criticalPowerWatts)} W`,
    meaning:
      'The power your long efforts settle at: below it you could keep going for a very long time, above it a clock starts running. It is not your FTP, and nothing here changes the FTP in your profile.',
  },
  workCapacity: {
    label: 'Work capacity above it',
    value: `${(model.workCapacityJoules / 1000).toFixed(1)} kJ`,
    meaning: `One hard effort's worth of work, spendable above critical power before you have to ease off — about ${Math.round(model.workCapacityJoules / 50)} seconds at 50 W over it, or ${Math.round(model.workCapacityJoules / 100)} at 100 W over it. Riding below critical power fills it back up.`,
  },
});

/**
 * What the fit stands on, as two short sentences read under the figures.
 *
 * A model whose `source` is `profile-ftp` was not fitted at all: the fit was refused and the
 * typed FTP stood in for critical power. Saying "fitted on your efforts from 2 to 20 minutes"
 * over those two numbers would be the one claim this page exists to avoid.
 */
export const modelFacts = (profile: PowerProfile) => [
  profile.model?.source === 'profile-ftp'
    ? 'These come from the FTP in your profile, not a fit: your own efforts in the fitting window were refused, and the work capacity under it is assumed.'
    : `Fitted on your efforts from ${criticalPowerFitFromSeconds / 60} to ${criticalPowerFitToSeconds / 60} minutes, measured up to ${profile.longestMeasuredSeconds ? durationLabel(profile.longestMeasuredSeconds) : 'nothing yet'}, fading ${profile.model ? `${(profile.model.fadePerHour * 100).toFixed(1)}% an hour past the first hour (${profile.model.fadeSource})` : 'by an unknown amount'}.`,
  `Critical power is held between ${criticalPowerBoundsWatts.min} and ${criticalPowerBoundsWatts.max} W and work capacity between ${workCapacityBoundsJoules.min / 1000} and ${workCapacityBoundsJoules.max / 1000} kJ.`,
];

/** The drawn point nearest a place on the axis, which is the one a pointer is asking about. */
export function nearestReading(geometry: CurveGeometry, x: number) {
  let nearest = 0;
  for (const [index, reading] of geometry.readings.entries())
    if (Math.abs(reading.x - x) < Math.abs(geometry.readings[nearest]!.x - x)) nearest = index;
  return nearest;
}

/** The hovered point in words: the duration, the watts, and what the watts rest on. */
export function readingText(reading: CurveReading, prediction: PowerPrediction | null) {
  const held = `${durationLabel(reading.seconds)}: ${Math.round(reading.watts)} W`;
  if (reading.basis === 'measured')
    return `${held}, measured — your best effort over this duration in the period.`;
  const range = prediction
    ? ` Planning range ${Math.round(prediction.lowWatts)}–${Math.round(prediction.highWatts)} W, not a calibrated confidence interval.`
    : '';
  return `${held}, extrapolated by the model past your longest effort.${range}`;
}
