import {
  criticalPowerBoundsWatts,
  criticalPowerFitFromSeconds,
  criticalPowerFitToSeconds,
  maxPredictionRange,
  meteredRidesForCurve,
  meteredRidesForFairConfidence,
  workCapacityBoundsJoules,
  type PowerConfidence,
  type PowerCurvePoint,
  type PowerPrediction,
  type PowerProfile,
} from '@athlete-panel/contracts';

/** The durations the page offers. Presets, so measured and extrapolated stay legible. */
export const predictionDurationsSeconds = [300, 1200, 3600, 10800, 21600, 43200, 86400] as const;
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

export type CurveGeometry = {
  fromSeconds: number;
  toSeconds: number;
  topWatts: number;
  measured: { x: number; y: number }[];
  extrapolated: { x: number; y: number }[];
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
 * What the fit stands on, in the athlete's own terms. Read beside the figures.
 *
 * A model whose `source` is `profile-ftp` was not fitted at all: the fit was refused and the
 * typed FTP stood in for critical power. Saying "fitted on your efforts from 2 to 20 minutes"
 * over those two numbers would be the one claim this page exists to avoid.
 */
export const modelFacts = (profile: PowerProfile) => [
  profile.model?.source === 'profile-ftp'
    ? {
        term: 'Where these come from',
        value:
          'the FTP in your profile, not a fit: your own efforts in the window were refused, and the work capacity under it is assumed',
      }
    : {
        term: 'Fitted on',
        value: `your efforts from ${criticalPowerFitFromSeconds / 60} to ${criticalPowerFitToSeconds / 60} minutes`,
      },
  {
    term: 'Bounds',
    value: `critical power ${criticalPowerBoundsWatts.min}–${criticalPowerBoundsWatts.max} W, work capacity ${workCapacityBoundsJoules.min / 1000}–${workCapacityBoundsJoules.max / 1000} kJ`,
  },
  {
    term: 'Measured up to',
    value: profile.longestMeasuredSeconds
      ? `${durationLabel(profile.longestMeasuredSeconds)}, the longest effort in the table`
      : 'nothing yet',
  },
  {
    term: 'Fade past the first hour',
    value: profile.model
      ? `${(profile.model.fadePerHour * 100).toFixed(1)}% an hour, ${profile.model.fadeSource}`
      : 'unknown',
  },
];

/** The row of a prediction in the values table, measured or extrapolated and labelled. */
export const predictionRow = (prediction: PowerPrediction) => ({
  key: String(prediction.durationSeconds),
  cells: [
    durationLabel(prediction.durationSeconds),
    `${Math.round(prediction.watts)} W`,
    `${Math.round(prediction.lowWatts)}–${Math.round(prediction.highWatts)} W`,
    prediction.basis === 'measured' ? 'Measured' : 'Extrapolated',
  ],
});

export const widestRangeShare = maxPredictionRange;

/** The best effort the table holds at a duration, when it holds one at all. */
export const measuredPoint = (curve: readonly PowerCurvePoint[], seconds: number) =>
  curve.find((point) => point.durationSeconds === seconds) ?? null;
