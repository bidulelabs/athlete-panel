import {
  criticalPowerBoundsWatts,
  criticalPowerFitFromSeconds,
  criticalPowerFitToSeconds,
  maxPredictionRange,
  meanMaxDurationsSeconds,
  meteredRidesForCurve,
  meteredRidesForFairConfidence,
  meteredRidesForGoodConfidence,
  minPredictionRange,
  workCapacityBoundsJoules,
  type CriticalPowerModel,
  type PowerConfidence,
  type PowerCurve,
  type PowerCurvePoint,
  type PowerPrediction,
  type PowerProfile,
} from '@athlete-panel/contracts';

/** Fade applied when no ride is long enough to measure it. A product assumption. */
export const assumedFadePerHour = 0.02;
/** Fade is only credited past this much riding, and never reduces power below this share. */
export const fadeFromSeconds = 3600;
export const fadeFloorShare = 0.5;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const median = (values: readonly number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
};

export function powerConfidenceFor(meteredRideCount: number): PowerConfidence {
  if (meteredRideCount >= meteredRidesForGoodConfidence) return 'good';
  return meteredRideCount >= meteredRidesForFairConfidence ? 'fair' : 'low';
}

/** The best effort at each duration across the rides, and the ride it came from. */
export function bestEfforts(curves: readonly PowerCurve[]): PowerCurvePoint[] {
  return meanMaxDurationsSeconds.flatMap((durationSeconds, index) => {
    let best: PowerCurvePoint | null = null;
    for (const curve of curves) {
      const watts = curve.meanMax[index];
      if (watts === null || watts === undefined || watts <= 0) continue;
      if (!best || watts > best.watts)
        best = { durationSeconds, watts, activityId: curve.activityId, localDate: curve.localDate };
    }
    return best ? [best] : [];
  });
}

/**
 * Fade measured inside the long rides themselves: each ride's best effort after the
 * third hour against its own best over the whole ride, so a short history cannot
 * masquerade as a decline. Falls back to the stated assumption when no ride qualifies.
 */
function fadeFrom(
  curves: readonly PowerCurve[],
): Pick<CriticalPowerModel, 'fadePerHour' | 'fadeSource'> {
  const losses = curves.flatMap((curve) => {
    if (!curve.lateMeanMax) return [];
    for (let index = meanMaxDurationsSeconds.length - 1; index >= 0; index--) {
      const whole = curve.meanMax[index];
      const late = curve.lateMeanMax[index];
      if (whole && late && whole > 0) return [clamp(1 - late / whole, 0, 0.6) / 3];
    }
    return [];
  });
  return losses.length
    ? { fadePerHour: clamp(median(losses), 0, 0.2), fadeSource: 'measured' }
    : { fadePerHour: assumedFadePerHour, fadeSource: 'assumed' };
}

/**
 * Critical power and the work capacity above it, from a bounded straight-line fit of
 * work against time over the 2–20 minute window. The window and the bounds are product
 * assumptions and are named wherever the figures are shown.
 */
export function fitCriticalPower(curves: readonly PowerCurve[]): CriticalPowerModel | null {
  const points = bestEfforts(curves).filter(
    (point) =>
      point.durationSeconds >= criticalPowerFitFromSeconds &&
      point.durationSeconds <= criticalPowerFitToSeconds,
  );
  if (points.length < 2) return null;
  const times = points.map((point) => point.durationSeconds);
  const work = points.map((point) => point.watts * point.durationSeconds);
  const meanTime = times.reduce((a, b) => a + b, 0) / times.length;
  const meanWork = work.reduce((a, b) => a + b, 0) / work.length;
  const variance = times.reduce((sum, time) => sum + (time - meanTime) ** 2, 0);
  if (variance <= 0) return null;
  const covariance = times.reduce(
    (sum, time, index) => sum + (time - meanTime) * (work[index]! - meanWork),
    0,
  );
  const criticalPowerWatts = clamp(
    covariance / variance,
    criticalPowerBoundsWatts.min,
    criticalPowerBoundsWatts.max,
  );
  const workCapacityJoules = clamp(
    meanWork - criticalPowerWatts * meanTime,
    workCapacityBoundsJoules.min,
    workCapacityBoundsJoules.max,
  );
  return {
    criticalPowerWatts: Number(criticalPowerWatts.toFixed(1)),
    workCapacityJoules: Math.round(workCapacityJoules),
    fittedDurationsSeconds: times,
    ...fadeFrom(curves),
  };
}

/** Share of critical power still available after riding for this long. */
export function fadeFactor(model: Pick<CriticalPowerModel, 'fadePerHour'>, seconds: number) {
  const hoursPastFirst = Math.max(0, (seconds - fadeFromSeconds) / 3600);
  return Math.max(fadeFloorShare, 1 - model.fadePerHour * hoursPastFirst);
}

/** Power the model says can be held for this long, fade included. */
export function sustainableWatts(model: CriticalPowerModel, seconds: number) {
  return (
    (model.criticalPowerWatts + model.workCapacityJoules / seconds) * fadeFactor(model, seconds)
  );
}

const confidenceWidening: Record<PowerConfidence, number> = { low: 0.06, fair: 0.03, good: 0 };

function measuredAt(curve: readonly PowerCurvePoint[], seconds: number) {
  const exact = curve.find((point) => point.durationSeconds === seconds);
  if (exact) return exact.watts;
  const before = [...curve].reverse().find((point) => point.durationSeconds < seconds);
  const after = curve.find((point) => point.durationSeconds > seconds);
  if (!before || !after) return null;
  // Straight line in log duration, the axis the curve is read on.
  const share =
    (Math.log(seconds) - Math.log(before.durationSeconds)) /
    (Math.log(after.durationSeconds) - Math.log(before.durationSeconds));
  return before.watts + share * (after.watts - before.watts);
}

/**
 * The power that can be held for a chosen duration. A duration the athlete has actually
 * ridden is answered from the table and labelled measured; past the longest bucket the
 * answer comes from the model, is labelled extrapolated and carries a wider range.
 */
export function predictPower(profile: PowerProfile, seconds: number): PowerPrediction | null {
  if (!profile.model) return null;
  const measured = measuredAt(profile.curve, seconds);
  const widening = confidenceWidening[profile.confidence];
  if (measured !== null) {
    const range = clamp(0.06 + widening, minPredictionRange, maxPredictionRange);
    return {
      durationSeconds: seconds,
      watts: Number(measured.toFixed(1)),
      lowWatts: Number((measured * (1 - range)).toFixed(1)),
      highWatts: Number((measured * (1 + range)).toFixed(1)),
      basis: 'measured',
      note: 'Read from rides you have actually ridden for this long. It is the best you have held, so it is a floor on what you can do, not a ceiling.',
    };
  }
  const watts = sustainableWatts(profile.model, seconds);
  const beyond = Math.max(1, seconds / Math.max(1, profile.longestMeasuredSeconds));
  const range = clamp(
    0.12 + 0.1 * Math.log2(beyond) + widening,
    minPredictionRange,
    maxPredictionRange,
  );
  return {
    durationSeconds: seconds,
    watts: Number(watts.toFixed(1)),
    lowWatts: Number((watts * (1 - range)).toFixed(1)),
    highWatts: Number((watts * (1 + range)).toFixed(1)),
    basis: 'extrapolated',
    note: `No ride in this range reaches ${Math.round(seconds / 60)} minutes, so this comes from the critical-power model with its fade applied. The range is wider because the duration is beyond what you have ridden.`,
  };
}

export function powerProfileFrom({
  curves,
  rideCount,
  from,
  to,
}: {
  curves: readonly PowerCurve[];
  rideCount: number;
  from: string;
  to: string;
}): PowerProfile {
  const curve = bestEfforts(curves);
  const meteredRideCount = curves.length;
  const durabilityRideCount = curves.filter((item) => item.lateMeanMax !== null).length;
  const confidence = powerConfidenceFor(meteredRideCount);
  const model = meteredRideCount >= meteredRidesForCurve ? fitCriticalPower(curves) : null;
  const reasons: string[] = [];
  if (meteredRideCount === 0)
    reasons.push(
      'No ride in this range carries recorded power. Connect a bike computer or import FIT files, then this page fills itself in.',
    );
  else if (meteredRideCount < meteredRidesForCurve)
    reasons.push(
      `${meteredRidesForCurve - meteredRideCount} more ride${meteredRidesForCurve - meteredRideCount === 1 ? '' : 's'} with power will produce a curve. ${meteredRideCount} is not enough to say what you can hold.`,
    );
  else if (!model)
    reasons.push(
      'These rides carry no effort between 2 and 20 minutes, which is the window the critical-power fit needs. Ride a hard effort in that range.',
    );
  const explanations = [
    'The range around a predicted power is a planning range, not a calibrated confidence interval.',
    `Critical power and the work capacity are fitted over ${criticalPowerFitFromSeconds / 60}–${criticalPowerFitToSeconds / 60} minutes, with critical power kept between ${criticalPowerBoundsWatts.min} and ${criticalPowerBoundsWatts.max} W and the work capacity between ${workCapacityBoundsJoules.min / 1000} and ${workCapacityBoundsJoules.max / 1000} kJ. The window and the bounds are product assumptions, not established values.`,
    'Critical power is not FTP. Nothing on this page reads or writes the FTP in your profile.',
    'A coasting sample and a recording gap both count as zero watts, the way a power meter reports them.',
  ];
  if (model?.fadeSource === 'measured')
    explanations.push(
      `Fade is measured inside your own long rides: ${(model.fadePerHour * 100).toFixed(1)}% of critical power an hour past the first hour, from ${durabilityRideCount} ride${durabilityRideCount === 1 ? '' : 's'} over four hours.`,
    );
  else if (model)
    explanations.push(
      `No ride here passes four hours, so fade past the first hour is assumed at ${(assumedFadePerHour * 100).toFixed(1)}% of critical power an hour rather than measured.`,
    );
  if (confidence === 'low' && meteredRideCount >= meteredRidesForCurve)
    explanations.push(
      `A curve from ${meteredRideCount} rides with power is a starting point. It settles as the history grows past ${meteredRidesForFairConfidence}.`,
    );
  return {
    from,
    to,
    rideCount,
    meteredRideCount,
    durabilityRideCount,
    confidence,
    longestMeasuredSeconds: curve.at(-1)?.durationSeconds ?? 0,
    curve,
    model,
    reasons,
    explanations,
  };
}
