import {
  climbGradePercent,
  descentGradePercent,
  descentSpeedCapKmh,
  meteredRidesForCurve,
  objectiveIntensity,
  rollingResistanceByTerrain,
  workCapacityFloorShare,
  workCapacityRecoverySeconds,
  type BikeSetup,
  type CriticalPowerModel,
  type CyclingPacingPlan,
  type PacingObjective,
  type PacingSection,
  type PacingSectionKind,
  type PowerProfile,
} from '@athlete-panel/contracts';
import { fadeFactor } from '../activity-records/public/shared';
import type { CourseTrack } from './estimate';

const gravity = 9.80665;
/** Sea-level density at 15 °C and the scale height used to thin it with altitude. */
const seaLevelDensity = 1.225;
const densityScaleHeightMeters = 8435;
/**
 * Climbing holds slightly more than the flat target and a rolling flat slightly less:
 * a product assumption about where watts buy the most time, not a measured value. A
 * descent that is pedalled at all is pedalled at the rolling-flat target; whether it is
 * pedalled is decided by `sectionEffort` from the speeds themselves, not by the grade.
 */
const kindIntensity: Record<PacingSectionKind, number> = {
  climb: 1.06,
  flat: 0.96,
  descent: 0.96,
};
const intensityBounds: { low: number; high: number } = { low: 0.4, high: 1.1 };
const maxSpeed = 40;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

type Physics = { massKg: number; cda: number; drivetrain: number; density: number };

export const airDensityAt = (elevationMeters: number) =>
  seaLevelDensity * Math.exp(-Math.max(0, elevationMeters) / densityScaleHeightMeters);

/** Air density at the average altitude of a course, for a 15 °C standard atmosphere. */
export function courseAirDensity(points: readonly { elevationMeters: number | null }[]) {
  const measured = points.flatMap((point) =>
    point.elevationMeters === null ? [] : [point.elevationMeters],
  );
  return airDensityAt(measured.length ? measured.reduce((a, b) => a + b, 0) / measured.length : 0);
}

export const physicsFor = (setup: BikeSetup, density: number): Physics => ({
  massKg: setup.totalMassKg,
  cda: setup.cdaSquareMeters,
  drivetrain: setup.drivetrainLossPercent / 100,
  density,
});

export function sectionKind(gradePercent: number): PacingSectionKind {
  if (gradePercent >= climbGradePercent) return 'climb';
  return gradePercent <= descentGradePercent ? 'descent' : 'flat';
}

/** Resistance per metre per second of speed: gravity along the slope plus rolling. */
const slopeAndRolling = (physics: Physics, gradePercent: number, rollingResistance: number) => {
  const angle = Math.atan(gradePercent / 100);
  return physics.massKg * gravity * (Math.sin(angle) + rollingResistance * Math.cos(angle));
};

/**
 * Speed a steady power produces on a slope. The cubic has exactly one positive root, so a
 * bracketed bisection is both correct and cheap enough to re-solve on every keystroke.
 */
export function speedForPower(
  physics: Physics,
  gradePercent: number,
  rollingResistance: number,
  riderWatts: number,
) {
  const wheelWatts = riderWatts * (1 - physics.drivetrain);
  const linear = slopeAndRolling(physics, gradePercent, rollingResistance);
  const cubic = 0.5 * physics.density * physics.cda;
  if (wheelWatts <= 0) return linear >= 0 ? 0 : Math.sqrt(-linear / cubic);
  const at = (speed: number) => linear * speed + cubic * speed ** 3 - wheelWatts;
  let low = 0;
  let high = 1;
  while (at(high) < 0 && high < maxSpeed) high *= 2;
  high = Math.min(high, maxSpeed);
  for (let step = 0; step < 60; step++) {
    const middle = (low + high) / 2;
    if (at(middle) < 0) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

type SectionShape = {
  id: string;
  index: number;
  fromMeters: number;
  toMeters: number;
  ascentMeters: number | null;
  descentMeters: number | null;
  terrain: number;
  gradePercent: number;
  kind: PacingSectionKind;
  lengthMeters: number;
};

export function pacingSectionShapes(
  track: CourseTrack,
  terrain: number,
  sectionTerrain: Record<string, number>,
): SectionShape[] {
  return track.sections.map((section, index) => {
    const lengthMeters = Math.max(1, section.toMeters - section.fromMeters);
    const rise = (section.ascentMeters ?? 0) - (section.descentMeters ?? 0);
    const gradePercent = (100 * rise) / lengthMeters;
    return {
      id: section.id,
      index,
      fromMeters: section.fromMeters,
      toMeters: section.toMeters,
      ascentMeters: section.ascentMeters,
      descentMeters: section.descentMeters,
      terrain: sectionTerrain[section.id] ?? terrain,
      gradePercent,
      kind: sectionKind(gradePercent),
      lengthMeters,
    };
  });
}

/**
 * The watts held on one section and the speed they produce.
 *
 * Deciding to coast from the gradient alone put a step at the descent threshold: a −1.9%
 * section was pedalled and a −2.0% section was coasted, so a tenth of a point of gradient
 * moved the planned speed by more than 10 km/h and a gentle false flat came out slower
 * than level ground. What separates the two is not whether pedalling is faster — adding
 * watts always is — but whether there is any point pedalling: once gravity alone carries
 * the rider at the speed this plan descends at, the rider is braking, not pedalling. So a
 * descent is coasted from that speed upwards and pedalled below it, which meets the flat
 * solve at the threshold and leaves no step.
 *
 * `descentSpeedCapKmh` standing in for one rider's descending speed is the assumption
 * underneath this, and the weakest part of it: it is a constant where the rest of the
 * model is measured.
 */
export function sectionEffort(
  physics: Physics,
  shape: Pick<SectionShape, 'gradePercent' | 'terrain' | 'kind'>,
  pedalWatts: number,
): { watts: number; speed: number } {
  const rollingResistance = rollingResistanceByTerrain[shape.terrain - 1]!;
  const pedal = (watts: number, ceiling: number) =>
    Math.min(speedForPower(physics, shape.gradePercent, rollingResistance, watts), ceiling);
  if (shape.kind !== 'descent') return { watts: pedalWatts, speed: pedal(pedalWatts, maxSpeed) };
  const cap = descentSpeedCapKmh / 3.6;
  const coasted = speedForPower(physics, shape.gradePercent, rollingResistance, 0);
  return coasted >= cap
    ? { watts: 0, speed: cap }
    : { watts: pedalWatts, speed: pedal(pedalWatts, cap) };
}

type Ride = {
  sections: (Omit<PacingSection, 'lowSeconds' | 'highSeconds' | 'targetWatts'> & {
    watts: number;
  })[];
  seconds: number;
  lowestWorkCapacityJoules: number;
};

/** One pass over the course at a given intensity, carrying time and work capacity forward. */
function rideCourse(
  shapes: readonly SectionShape[],
  physics: Physics,
  model: CriticalPowerModel,
  intensity: number,
): Ride {
  let seconds = 0;
  let workCapacityLeft = model.workCapacityJoules;
  let lowestOverall = workCapacityLeft;
  const sections = shapes.map((shape) => {
    const criticalNow = model.criticalPowerWatts * fadeFactor(model, seconds);
    const { watts, speed } = sectionEffort(
      physics,
      shape,
      intensity * kindIntensity[shape.kind] * criticalNow,
    );
    const sectionSeconds = shape.lengthMeters / Math.max(0.5, speed);
    const before = workCapacityLeft;
    if (watts > criticalNow) workCapacityLeft = before - (watts - criticalNow) * sectionSeconds;
    else
      workCapacityLeft =
        model.workCapacityJoules -
        (model.workCapacityJoules - before) *
          Math.exp(-sectionSeconds / workCapacityRecoverySeconds);
    const lowest = Math.min(before, workCapacityLeft);
    lowestOverall = Math.min(lowestOverall, lowest);
    seconds += sectionSeconds;
    return {
      id: shape.id,
      index: shape.index,
      fromMeters: shape.fromMeters,
      toMeters: shape.toMeters,
      ascentMeters: shape.ascentMeters,
      descentMeters: shape.descentMeters,
      gradePercent: Number(shape.gradePercent.toFixed(2)),
      terrain: shape.terrain,
      kind: shape.kind,
      watts,
      speedKmh: Number((speed * 3.6).toFixed(2)),
      seconds: sectionSeconds,
      arrivalSeconds: seconds,
      workCapacityLeftJoules: Math.round(workCapacityLeft),
      lowestWorkCapacityJoules: Math.round(lowest),
    };
  });
  return { sections, seconds, lowestWorkCapacityJoules: Math.round(lowestOverall) };
}

const floorJoules = (model: CriticalPowerModel) =>
  model.workCapacityJoules * workCapacityFloorShare;

/** The highest intensity whose work capacity never drops below the stated floor. */
function withinWorkCapacity(
  shapes: readonly SectionShape[],
  physics: Physics,
  model: CriticalPowerModel,
  wanted: number,
) {
  if (rideCourse(shapes, physics, model, wanted).lowestWorkCapacityJoules >= floorJoules(model))
    return wanted;
  let low = intensityBounds.low;
  let high = wanted;
  for (let step = 0; step < 24; step++) {
    const middle = (low + high) / 2;
    if (rideCourse(shapes, physics, model, middle).lowestWorkCapacityJoules >= floorJoules(model))
      low = middle;
    else high = middle;
  }
  return low;
}

function intensityForTime(
  shapes: readonly SectionShape[],
  physics: Physics,
  model: CriticalPowerModel,
  targetSeconds: number,
) {
  let low = intensityBounds.low;
  let high = intensityBounds.high;
  for (let step = 0; step < 32; step++) {
    const middle = (low + high) / 2;
    if (rideCourse(shapes, physics, model, middle).seconds > targetSeconds) low = middle;
    else high = middle;
  }
  return high;
}

export type PacingEvidence = {
  profile: PowerProfile;
  holdOut: CyclingPacingPlan['holdOut'];
};

export function pacingReasons(track: CourseTrack | null, profile: PowerProfile): string[] {
  const reasons: string[] = [];
  if (!track) reasons.push('Upload a GPX course to plan this race in watts.');
  else {
    if (track.elevationCoverage < 1)
      reasons.push('A complete elevation profile is needed before a power plan can be produced.');
    if (track.hasGaps)
      reasons.push('Use a continuous track without large GPS jumps before planning the power.');
  }
  if (!profile.model)
    reasons.push(
      profile.meteredRideCount < meteredRidesForCurve
        ? `Record ${meteredRidesForCurve - profile.meteredRideCount} more ride${meteredRidesForCurve - profile.meteredRideCount === 1 ? '' : 's'} with power. A plan in watts needs your own recorded power, never a generic table.`
        : 'Your rides carry no effort between 2 and 20 minutes, so critical power cannot be fitted yet.',
    );
  return reasons;
}

type Narrative = {
  model: CriticalPowerModel;
  evidence: PacingEvidence;
  setup: BikeSetup;
  density: number;
  objective: PacingObjective;
  arriveBySeconds: number | null;
  seconds: number;
};

/** How far the planned finish reaches past the longest effort actually recorded. */
const beyondLongestRide = (evidence: PacingEvidence, seconds: number) =>
  evidence.profile.longestMeasuredSeconds > 0
    ? seconds / evidence.profile.longestMeasuredSeconds
    : Infinity;

/** Everything the plan assumes, in the order the athlete needs to read it. */
function planExplanations({
  model,
  evidence,
  setup,
  density,
  objective,
  arriveBySeconds,
  seconds,
}: Narrative) {
  const explanations = [
    `Targets come from your own recorded power: critical power ${Math.round(model.criticalPowerWatts)} W and a work capacity of ${(model.workCapacityJoules / 1000).toFixed(1)} kJ, fitted on ${evidence.profile.meteredRideCount} rides with a power meter. This is a planning range, not a calibrated confidence interval or a guaranteed finish.`,
    `Terrain level 1–5 is read as a rolling-resistance class (${rollingResistanceByTerrain.map((value) => value.toFixed(4)).join(', ')}). It is a product reinterpretation of an editable difficulty field, not a measured surface classification.`,
    `Air density ${density.toFixed(3)} kg/m³ is derived from the average altitude of the course at 15 °C. Weather is not applied.`,
    `A section is a descent below ${descentGradePercent}% and a climb above ${climbGradePercent}%. A descent is coasted — no power target, no cornering guidance — once gravity alone reaches the ${descentSpeedCapKmh} km/h this plan descends at; a gentler one keeps a target like a rolling flat. That ${descentSpeedCapKmh} km/h is a single assumed figure standing in for your own descending, and it is the one number here that is not measured from your rides.`,
    `Climbs are planned at ${Math.round((kindIntensity.climb - 1) * 100)}% above the flat target and rolling flats ${Math.round((1 - kindIntensity.flat) * 100)}% below it. That split, the objective shares and the ${workCapacityRecoverySeconds}-second recovery of the work capacity are product assumptions.`,
    `The plan refuses an intensity that would spend more than ${Math.round((1 - workCapacityFloorShare) * 100)}% of the work capacity before the finish. The reserve is what keeps the early hours honest.`,
    `Total mass ${setup.totalMassKg} kg, CdA ${setup.cdaSquareMeters} m² and ${setup.drivetrainLossPercent}% drivetrain loss are your entries for this race, not measurements.`,
  ];
  if (model.fadeSource === 'assumed')
    explanations.push(
      'No ride of yours passes four hours, so the decline in sustainable power is assumed rather than measured. Expect the later sections to be the least reliable part of this plan.',
    );
  if (objective === 'arrive-by' && arriveBySeconds !== null && seconds > arriveBySeconds * 1.01)
    explanations.push(
      'Arriving by that time would spend more of the work capacity than the plan allows. This is the fastest ride it will stand behind.',
    );
  if (beyondLongestRide(evidence, seconds) > 1.25)
    explanations.push(
      'This course is longer than anything you have ridden with power, so the range is wider and the later sections are extrapolation.',
    );
  explanations.push(
    evidence.holdOut.ridesReplayed > 0
      ? `Checked against ${evidence.holdOut.ridesReplayed} of your own rides replayed with their route and power, each predicted without being fitted to its own result. Median error ${((evidence.holdOut.medianErrorShare ?? 0) * 100).toFixed(0)}%.`
      : 'No past ride carries both a route and recorded power yet, so this plan has not been checked against a ride you have actually done.',
  );
  return explanations;
}

/** The planning range: a 15% floor widened by what the checks and the evidence allow. */
function planMargin({
  model,
  evidence,
  seconds,
}: Pick<Narrative, 'model' | 'evidence' | 'seconds'>) {
  const confidencePenalty =
    evidence.profile.confidence === 'low' ? 0.1 : evidence.profile.confidence === 'fair' ? 0.05 : 0;
  return clamp(
    0.15 +
      (evidence.holdOut.medianErrorShare ?? 0) +
      confidencePenalty +
      (beyondLongestRide(evidence, seconds) > 1.25 ? 0.1 : 0) +
      (model.fadeSource === 'assumed' ? 0.05 : 0),
    0.15,
    0.5,
  );
}

export function planCourse({
  track,
  terrain,
  sectionTerrain,
  setup,
  objective,
  arriveBySeconds,
  evidence,
}: {
  track: CourseTrack | null;
  terrain: number;
  sectionTerrain: Record<string, number>;
  setup: BikeSetup;
  objective: PacingObjective;
  arriveBySeconds: number | null;
  evidence: PacingEvidence;
}): { plan: CyclingPacingPlan | null; reasons: string[] } {
  const reasons = pacingReasons(track, evidence.profile);
  const model = evidence.profile.model;
  if (reasons.length || !track || !model) return { plan: null, reasons };
  const shapes = pacingSectionShapes(track, terrain, sectionTerrain);
  if (!shapes.length) return { plan: null, reasons: ['This course has no sections to plan.'] };
  const density = courseAirDensity(track.points);
  const physics = physicsFor(setup, density);
  const wanted =
    objective === 'arrive-by' && arriveBySeconds !== null
      ? intensityForTime(shapes, physics, model, arriveBySeconds)
      : objectiveIntensity[objective === 'arrive-by' ? 'recommended' : objective];
  const intensity = withinWorkCapacity(
    shapes,
    physics,
    model,
    clamp(wanted, intensityBounds.low, intensityBounds.high),
  );
  const ride = rideCourse(shapes, physics, model, intensity);
  const explanations = planExplanations({
    model,
    evidence,
    setup,
    density,
    objective,
    arriveBySeconds,
    seconds: ride.seconds,
  });
  const margin = planMargin({ model, evidence, seconds: ride.seconds });
  const movingSeconds = ride.sections.reduce((sum, section) => sum + section.seconds, 0);
  const averageWatts =
    ride.sections.reduce((sum, section) => sum + section.watts * section.seconds, 0) /
    movingSeconds;
  const normalizedWatts =
    (ride.sections.reduce((sum, section) => sum + section.watts ** 4 * section.seconds, 0) /
      movingSeconds) **
    0.25;
  const sections: PacingSection[] = ride.sections.map(({ watts, ...section }) => ({
    ...section,
    // Null where the section is actually coasted, which is not every descent: a gentle
    // one is quicker pedalled, and then it carries a target like a rolling flat.
    targetWatts:
      watts > 0
        ? { low: Math.round(watts * (1 - margin / 2)), high: Math.round(watts * (1 + margin / 2)) }
        : null,
    seconds: Math.round(section.seconds),
    arrivalSeconds: Math.round(section.arrivalSeconds),
    lowSeconds: Math.round(section.seconds * (1 - margin)),
    highSeconds: Math.round(section.seconds * (1 + margin)),
  }));
  return {
    plan: {
      objective,
      arriveBySeconds,
      intensityShare: Number(intensity.toFixed(4)),
      seconds: Math.round(ride.seconds),
      lowSeconds: Math.round(ride.seconds * (1 - margin)),
      highSeconds: Math.round(ride.seconds * (1 + margin)),
      averageWatts: Math.round(averageWatts),
      normalizedWatts: Math.round(normalizedWatts),
      lowestWorkCapacityJoules: ride.lowestWorkCapacityJoules,
      sections,
      model,
      confidence: evidence.profile.confidence,
      meteredRideCount: evidence.profile.meteredRideCount,
      holdOut: evidence.holdOut,
      airDensityKgPerM3: Number(density.toFixed(3)),
      explanations,
    },
    reasons: [],
  };
}
