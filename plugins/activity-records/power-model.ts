import {
  assumedWorkCapacityJoules,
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
 * A ride measures fade only if its late effort is below an earlier one by at least this
 * much. Where the best effort of the whole ride is the late one, the ride holds nothing
 * earlier to compare it against: the rider simply never pushed before the third hour.
 */
const fadeEvidenceShare = 0.01;

/**
 * Fade measured inside the long rides themselves: each ride's best effort after the
 * third hour against its own best over the whole ride, so a short history cannot
 * masquerade as a decline. Falls back to the stated assumption when no ride qualifies.
 *
 * A ride with no earlier effort to compare against is one of those, and it used to be
 * read the other way: a steady five hours at 150 W has its whole-ride best equal to its
 * late best, which arrived here as a decline of 0%/h labelled measured. That erased the
 * assumed 2%/h and the margin that rides on it, on exactly the long races where the
 * decline matters most, and it did so on the strength of a ride that never tested it.
 */
export function fadeLossPerHour(curve: PowerCurve): number | null {
  if (!curve.lateMeanMax) return null;
  for (let index = meanMaxDurationsSeconds.length - 1; index >= 0; index--) {
    const whole = curve.meanMax[index];
    const late = curve.lateMeanMax[index];
    if (!whole || !late || whole <= 0) continue;
    return late > whole * (1 - fadeEvidenceShare) ? null : clamp(1 - late / whole, 0, 0.6) / 3;
  }
  return null;
}

function fadeFrom(
  curves: readonly PowerCurve[],
): Pick<CriticalPowerModel, 'fadePerHour' | 'fadeSource'> {
  const losses = curves.flatMap((curve) => {
    const loss = fadeLossPerHour(curve);
    return loss === null ? [] : [loss];
  });
  return losses.length
    ? { fadePerHour: clamp(median(losses), 0, 0.2), fadeSource: 'measured' }
    : { fadePerHour: assumedFadePerHour, fadeSource: 'assumed' };
}

/**
 * Why no critical-power model was produced. `window` means the rides hold fewer than two
 * efforts in the fit window at all; `not-maximal` means they hold them but the line
 * through them falls outside what a maximal set can look like.
 */
export type CriticalPowerRefusal = 'window' | 'not-maximal';
export type CriticalPowerFit = {
  model: CriticalPowerModel | null;
  refusal: CriticalPowerRefusal | null;
};

/**
 * Critical power and the work capacity above it, from a straight-line fit of work against
 * time over the 2–20 minute window.
 *
 * The fit can only read efforts, never intent: nothing in a recording says an effort was
 * maximal. Steady riding puts its 2–20 minute bests on a line of its own — a slope at the
 * riding power and almost no intercept — which used to be clamped into a model that looked
 * like any other. Three easy hours at 110 W became critical power 110 W with the work
 * capacity sitting on its floor, and a whole race plan followed from it. A fit landing
 * outside the bounds is therefore refused rather than clamped: the bounds are what makes
 * the window's assumption checkable, and a plan is better withheld than invented.
 *
 * The cost is an owner who knows their own numbers but has not ridden a test effort lately.
 * What to offer them — typed efforts, a wider window, or the profile FTP — is
 * [issue 477](https://github.com/bidulelabs/athlete-panel/issues/477).
 */
export function fitCriticalPower(curves: readonly PowerCurve[]): CriticalPowerFit {
  const points = bestEfforts(curves).filter(
    (point) =>
      point.durationSeconds >= criticalPowerFitFromSeconds &&
      point.durationSeconds <= criticalPowerFitToSeconds,
  );
  if (points.length < 2) return { model: null, refusal: 'window' };
  const times = points.map((point) => point.durationSeconds);
  const work = points.map((point) => point.watts * point.durationSeconds);
  const meanTime = times.reduce((a, b) => a + b, 0) / times.length;
  const meanWork = work.reduce((a, b) => a + b, 0) / work.length;
  const variance = times.reduce((sum, time) => sum + (time - meanTime) ** 2, 0);
  if (variance <= 0) return { model: null, refusal: 'window' };
  const covariance = times.reduce(
    (sum, time, index) => sum + (time - meanTime) * (work[index]! - meanWork),
    0,
  );
  const criticalPowerWatts = covariance / variance;
  const workCapacityJoules = meanWork - criticalPowerWatts * meanTime;
  if (
    criticalPowerWatts < criticalPowerBoundsWatts.min ||
    criticalPowerWatts > criticalPowerBoundsWatts.max ||
    workCapacityJoules < workCapacityBoundsJoules.min ||
    workCapacityJoules > workCapacityBoundsJoules.max
  )
    return { model: null, refusal: 'not-maximal' };
  return {
    model: {
      criticalPowerWatts: Number(criticalPowerWatts.toFixed(1)),
      workCapacityJoules: Math.round(workCapacityJoules),
      fittedDurationsSeconds: times,
      source: 'measured',
      ...fadeFrom(curves),
    },
    refusal: null,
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

/**
 * A model from the FTP typed into the athlete profile, for when the fit is refused.
 *
 * Refusing a fit that steady riding produced is right, and it leaves an athlete who has
 * ridden a year of long steady rides with no plan at all — which is the athlete this
 * feature exists for. The FTP they typed is evidence of a kind, so the plan uses it and says
 * so, rather than treating silence as the safer answer. No conversion factor: the literature
 * puts critical power a few percent either side of FTP depending on the protocol behind it,
 * and this FTP arrived by hand from an unknown one, so a factor would add precision the
 * input has not got. The work capacity cannot be derived from it at all and is assumed.
 *
 * Recorded in [ADR 061](../../docs/decisions/061-critical-power-from-profile-ftp.md).
 */
function modelFromFtp(ftpWatts: number, curves: readonly PowerCurve[]): CriticalPowerModel {
  return {
    criticalPowerWatts: ftpWatts,
    workCapacityJoules: assumedWorkCapacityJoules,
    fittedDurationsSeconds: [],
    source: 'profile-ftp',
    ...fadeFrom(curves),
  };
}

export function powerProfileFrom({
  curves,
  rideCount,
  from,
  to,
  ftpWatts = null,
  trainerRecording = false,
}: {
  curves: readonly PowerCurve[];
  rideCount: number;
  from: string;
  to: string;
  /** The FTP in the athlete profile, used only where the fit is refused. */
  ftpWatts?: number | null;
  /**
   * Whether this instance can record power at all: the trainer control is the only source
   * that writes watts, and it is an optional plugin. Advice that names a source the owner
   * does not have is worse than no advice, so the sentence changes rather than the figure.
   */
  trainerRecording?: boolean;
}): PowerProfile {
  const curve = bestEfforts(curves);
  const meteredRideCount = curves.length;
  const durabilityRideCount = curves.filter((item) => item.lateMeanMax !== null).length;
  const fadeRideCount = curves.filter((item) => fadeLossPerHour(item) !== null).length;
  const confidence = powerConfidenceFor(meteredRideCount);
  const fit: CriticalPowerFit =
    meteredRideCount >= meteredRidesForCurve
      ? fitCriticalPower(curves)
      : { model: null, refusal: null };
  // Where the fit is refused for want of a maximal effort — not for want of rides with power
  // at all — a typed FTP stands in for it. `source` is what keeps the two apart downstream.
  const seeded = fit.model === null && fit.refusal !== null && ftpWatts !== null;
  const model = fit.model ?? (seeded ? modelFromFtp(ftpWatts!, curves) : null);
  const reasons: string[] = [];
  if (meteredRideCount === 0)
    reasons.push(
      trainerRecording
        ? 'No ride in this range carries recorded power. A ride recorded here with the trainer control carries its watts, and this page then fills itself in; an imported ride carries none yet, whatever its own file holds.'
        : 'No ride in this range carries recorded power, and nothing in this instance records any: the trainer control is the only source that writes watts, and it is off. An imported ride carries none yet, whatever its own file holds.',
    );
  else if (meteredRideCount < meteredRidesForCurve)
    reasons.push(
      `${meteredRidesForCurve - meteredRideCount} more ride${meteredRidesForCurve - meteredRideCount === 1 ? '' : 's'} with power will produce a curve. ${meteredRideCount} is not enough to say what you can hold.`,
    );
  else if (fit.refusal === 'window')
    reasons.push(
      `These rides carry no effort between 2 and 20 minutes, which is the window the critical-power fit needs. Ride a hard effort in that range${seeded ? ', and the figures below stop leaning on the FTP you typed' : ''}.`,
    );
  else if (fit.refusal === 'not-maximal')
    reasons.push(
      `Your 2 to 20 minute efforts read as steady riding rather than as efforts ridden to the limit, so a critical power fitted on them would say more than they support. Ride one of them hard — 5 to 20 minutes, as hard as you can hold — and ${seeded ? 'these figures come from your own riding instead of the FTP you typed' : 'this page fills itself in'}.`,
    );
  const explanations = [
    'The range around a predicted power is a planning range, not a calibrated confidence interval.',
    `Critical power and the work capacity are fitted over ${criticalPowerFitFromSeconds / 60}–${criticalPowerFitToSeconds / 60} minutes, and the fit assumes your best efforts in that window were ridden to the limit — nothing in a recording can say whether they were. A fit landing outside ${criticalPowerBoundsWatts.min}–${criticalPowerBoundsWatts.max} W of critical power or ${workCapacityBoundsJoules.min / 1000}–${workCapacityBoundsJoules.max / 1000} kJ of work capacity is refused rather than pulled back to the bound, because that is the shape steady riding produces. The window and the bounds are product assumptions, not established values.`,
    seeded
      ? `Critical power is not FTP, and these two are not measured. The fit was refused, so the critical power here is the ${ftpWatts} W you typed into your profile and the work capacity is an assumed ${assumedWorkCapacityJoules / 1000} kJ — a population figure for a trained cyclist, because an FTP is one number and this model needs two. Nothing here writes to your profile.`
      : 'Critical power is not FTP. Where a fit can be made it is made from your own efforts, and nothing on this page writes to the FTP in your profile.',
    'A coasting sample and a recording gap both count as zero watts, the way a power meter reports them.',
  ];
  if (model?.fadeSource === 'measured')
    explanations.push(
      `Fade is measured inside your own long rides: ${(model.fadePerHour * 100).toFixed(1)}% of critical power an hour past the first hour, from ${fadeRideCount} of the ${durabilityRideCount} ride${durabilityRideCount === 1 ? '' : 's'} here that pass four hours. The others hold no effort before their third hour to compare the late one against, so they measure nothing.`,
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
