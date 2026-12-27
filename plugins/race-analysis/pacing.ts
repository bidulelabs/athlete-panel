import {
  climbGradePercent,
  descentBandEvidenceMeters,
  descentGradePercent,
  descentSpeedCapKmh,
  gradeBinsPerPercent,
  minPlannedSpeedKmh,
  rollingShare,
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
  type DescentProfile,
  type GradeKind,
  type PacingSectionKind,
  type PowerProfile,
  type SectionWeather,
} from '@athlete-panel/contracts';
import { assumedFadePerHour, fadeFactor, predictPower } from '../activity-records/public/shared';
import { descentCeilingKmh } from './descent-speed';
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
const kindIntensity: Record<GradeKind, number> = { climb: 1.06, flat: 0.96, descent: 0.96 };
const intensityBounds: { low: number; high: number } = { low: 0.4, high: 1.1 };
const maxSpeed = 40;
/** The slowest speed a section is planned and reported at, in metres a second. */
const minPlannedSpeed = minPlannedSpeedKmh / 3.6;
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

export function sectionKind(gradePercent: number): GradeKind {
  if (gradePercent >= climbGradePercent) return 'climb';
  return gradePercent <= descentGradePercent ? 'descent' : 'flat';
}

export type GradeBin = { gradePercent: number; meters: number };

/**
 * How often along the course the fade is re-read, in metres, on a grid measured from the
 * start of the course rather than from the editable section ends.
 *
 * Fade used to be read once per editable section, at the time the rider arrived there. That
 * made the whole of it a function of the layout: a multi-hour course merged into one section
 * arrived at its only reading with nothing elapsed and so rode the entire event at an
 * unfaded critical power, while splitting the same course after the first hour pulled every
 * later target down. The grid is global, so merging two sections that both end on it changes
 * nothing at all, and merging across it moves only the two part-blocks either side.
 *
 * 5 km is about twelve minutes of riding, over which 2%/h of fade moves the target by less
 * than half a percent, and it keeps the bin count — and so the cost of the intensity search —
 * within a small multiple of reading the fade once per section.
 */
export const fadeGridMeters = 5000;

/**
 * The metres of one stretch of course at each gradient, binned at a tenth of a point.
 *
 * Solving a section's speed from its net gradient let the climbing and descending inside it
 * cancel: 20 km carrying 600 m of ascent and 600 m of descent came out as flat ground and
 * finished 24 minutes sooner than the same course split into a climb and a descent. Since
 * sections are merged and split by hand for display, the finish time moved with the layout.
 *
 * Counting the metres themselves removes that. Merging two sections adds their bins, and a
 * sum over the union is the sum over the parts, so the finish time cannot follow the
 * carve-up. The bins are what keeps it affordable: the intensity search rides the whole
 * course dozens of times for one plan, so a 200 km course's 8000 profile points are reduced
 * to the few hundred distinct gradients they actually hold.
 */
export function gradeBins(
  points: readonly { distanceMeters: number; elevationMeters: number | null }[],
  fromMeters: number,
  toMeters: number,
): GradeBin[] {
  const meters = new Map<number, number>();
  for (let index = 1; index < points.length; index++) {
    const before = points[index - 1]!;
    const after = points[index]!;
    const span = after.distanceMeters - before.distanceMeters;
    const overlap =
      Math.min(after.distanceMeters, toMeters) - Math.max(before.distanceMeters, fromMeters);
    if (span <= 0 || overlap <= 0) continue;
    if (before.elevationMeters === null || after.elevationMeters === null) continue;
    const key = Math.round(
      ((100 * (after.elevationMeters - before.elevationMeters)) / span) * gradeBinsPerPercent,
    );
    meters.set(key, (meters.get(key) ?? 0) + overlap);
  }
  return [...meters]
    .map(([key, value]) => ({ gradePercent: key / gradeBinsPerPercent, meters: value }))
    .sort((left, right) => left.gradePercent - right.gradePercent);
}

/** The share of a stretch that climbs and the share that descends. */
function gradeShares(bins: readonly GradeBin[]) {
  const total = bins.reduce((sum, bin) => sum + bin.meters, 0);
  const share = (kind: GradeKind) =>
    total > 0
      ? bins.reduce(
          (sum, bin) => (sectionKind(bin.gradePercent) === kind ? sum + bin.meters : sum),
          0,
        ) / total
      : 0;
  return { climb: share('climb'), descent: share('descent') };
}

/**
 * What to call a section on screen. A net gradient alone cannot say "rolling", and calling
 * ground flat when a fifth of it climbs and a fifth descends is the reading that sent an
 * athlete up a 600 m climb expecting level ground.
 */
export function sectionLabel(bins: readonly GradeBin[], netGradePercent: number) {
  const shares = gradeShares(bins);
  if (shares.climb >= rollingShare && shares.descent >= rollingShare) return 'rolling' as const;
  return sectionKind(netGradePercent);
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
  /** Wind along the direction of travel, m/s; positive is a headwind. */
  headwind = 0,
) {
  const wheelWatts = riderWatts * (1 - physics.drivetrain);
  const linear = slopeAndRolling(physics, gradePercent, rollingResistance);
  const cubic = 0.5 * physics.density * physics.cda;
  // Drag acts on the air speed, which is the ground speed plus the headwind, and it pushes
  // rather than holds back when a tailwind is faster than the rider.
  const drag = (speed: number) => cubic * (speed + headwind) * Math.abs(speed + headwind);
  const at = (speed: number) => linear * speed + drag(speed) * speed - wheelWatts;
  if (wheelWatts <= 0 && linear >= 0 && headwind >= 0) return 0;
  let low = 0;
  let high = 1;
  while (at(high) < 0 && high < maxSpeed) high *= 2;
  high = Math.min(high, maxSpeed);
  if (at(high) < 0) return high;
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
  /** The metres of this section at each gradient. The speed is summed over these. */
  grades: GradeBin[];
  /**
   * The same metres cut on the global fade grid, in course order. The ride integrates these
   * and carries elapsed time across them, so the fade a metre is ridden at depends on where
   * that metre sits in the course and not on where the athlete put the section ends.
   */
  blocks: { lengthMeters: number; grades: GradeBin[] }[];
  lengthMeters: number;
  /** The forecast this section meets, when one has been read for the race. */
  weather: SectionWeather | null;
};

/** One section's metres cut at every multiple of `fadeGridMeters`, in course order. */
function fadeBlocks(
  track: CourseTrack,
  section: { fromMeters: number; toMeters: number },
  fallbackGradePercent: number,
): { lengthMeters: number; grades: GradeBin[] }[] {
  const blocks: { lengthMeters: number; grades: GradeBin[] }[] = [];
  let from = section.fromMeters;
  while (from < section.toMeters) {
    const to = Math.min(section.toMeters, (Math.floor(from / fadeGridMeters) + 1) * fadeGridMeters);
    const lengthMeters = Math.max(1, to - from);
    const measured = gradeBins(track.points, from, to);
    blocks.push({
      lengthMeters,
      grades: measured.length
        ? measured
        : [{ gradePercent: fallbackGradePercent, meters: lengthMeters }],
    });
    from = to;
  }
  return blocks.length
    ? blocks
    : [
        {
          lengthMeters: Math.max(1, section.toMeters - section.fromMeters),
          grades: [
            {
              gradePercent: fallbackGradePercent,
              meters: Math.max(1, section.toMeters - section.fromMeters),
            },
          ],
        },
      ];
}

export function pacingSectionShapes(
  track: CourseTrack,
  terrain: number,
  sectionTerrain: Record<string, number>,
  weather: readonly SectionWeather[] = [],
): SectionShape[] {
  const weatherById = new Map(weather.map((entry) => [entry.sectionId, entry]));
  return track.sections.map((section, index) => {
    const lengthMeters = Math.max(1, section.toMeters - section.fromMeters);
    const rise = (section.ascentMeters ?? 0) - (section.descentMeters ?? 0);
    const gradePercent = (100 * rise) / lengthMeters;
    const measured = gradeBins(track.points, section.fromMeters, section.toMeters);
    // A course whose profile does not cover this section leaves it as one stretch at its own
    // net gradient, which is what the whole plan used to be. It is the weaker reading, and
    // the elevation-coverage gate in `pacingReasons` is what normally keeps it unreachable.
    const grades = measured.length ? measured : [{ gradePercent, meters: lengthMeters }];
    return {
      id: section.id,
      index,
      fromMeters: section.fromMeters,
      toMeters: section.toMeters,
      ascentMeters: section.ascentMeters,
      descentMeters: section.descentMeters,
      terrain: sectionTerrain[section.id] ?? terrain,
      gradePercent,
      kind: sectionLabel(grades, gradePercent),
      grades,
      blocks: fadeBlocks(track, section, gradePercent),
      lengthMeters,
      weather: weatherById.get(section.id) ?? null,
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
 * The speed this plan descends at was a constant, which made every rider descend alike. It
 * now comes from `descentCeilingKmh`: the rider's own recorded descending at this gradient,
 * with the constant left as the fallback where their rides say nothing about it.
 */
export function sectionEffort(
  physics: Physics,
  shape: { gradePercent: number; terrain: number; kind: GradeKind },
  pedalWatts: number,
  descentCeilingMetersPerSecond: number,
  /** Wind along the direction of travel, m/s; positive is a headwind. */
  headwind = 0,
): { watts: number; speed: number } {
  const rollingResistance = rollingResistanceByTerrain[shape.terrain - 1]!;
  const pedal = (watts: number, ceiling: number) =>
    Math.min(
      speedForPower(physics, shape.gradePercent, rollingResistance, watts, headwind),
      ceiling,
    );
  if (shape.kind !== 'descent') return { watts: pedalWatts, speed: pedal(pedalWatts, maxSpeed) };
  const cap = descentCeilingMetersPerSecond;
  const coasted = speedForPower(physics, shape.gradePercent, rollingResistance, 0, headwind);
  return coasted >= cap
    ? { watts: 0, speed: cap }
    : { watts: pedalWatts, speed: pedal(pedalWatts, cap) };
}

type Ride = {
  sections: (Omit<PacingSection, 'lowSeconds' | 'highSeconds' | 'targetWatts'> & {
    /** Mean over the whole section, coasted metres and their zero watts included. */
    watts: number;
    /** Mean over the metres actually pedalled, which is the figure the rider acts on. */
    pedalledWatts: number | null;
  })[];
  seconds: number;
  lowestWorkCapacityJoules: number;
  /** Sections carrying ground the solver stalled on, held to `minPlannedSpeedKmh` instead. */
  stalledSections: number;
};

/**
 * Time and watts over one section, summed across its gradients rather than solved once on
 * its average. Each bin is treated as the ground it is — a climbing bin takes the climbing
 * target, a descending bin is coasted or pedalled on its own merits — so a rise inside a
 * rolling section costs what a rise costs.
 */
export function rideSection(
  shape: Pick<SectionShape, 'grades' | 'terrain' | 'lengthMeters'>,
  physics: Physics,
  wattsFor: (kind: GradeKind) => number,
  descent: DescentProfile,
  /** Wind along the direction of travel, m/s; positive is a headwind. */
  headwind = 0,
) {
  let seconds = 0;
  let joules = 0;
  let pedalledSeconds = 0;
  let pedalledJoules = 0;
  /** Seconds spent on ground the solver could not carry, held to the floor instead. */
  let flooredSeconds = 0;
  for (const bin of shape.grades) {
    const kind = sectionKind(bin.gradePercent);
    const effort = sectionEffort(
      physics,
      { gradePercent: bin.gradePercent, terrain: shape.terrain, kind },
      wattsFor(kind),
      descentCeilingKmh(descent, bin.gradePercent) / 3.6,
      headwind,
    );
    // One named floor, here and on the section below, so the time a section takes and the
    // speed published for it can never disagree. A coasted descent into a headwind strong
    // enough that drag beats gravity has no positive equilibrium speed, and the solver
    // converges on standing still; reporting that as 0.00 km/h is a speed no rider rides
    // and `pacingSectionSchema` refuses, which left the stored plan unreadable afterwards.
    const binSeconds = bin.meters / Math.max(minPlannedSpeed, effort.speed);
    if (effort.speed < minPlannedSpeed) flooredSeconds += binSeconds;
    seconds += binSeconds;
    joules += effort.watts * binSeconds;
    if (effort.watts > 0) {
      pedalledSeconds += binSeconds;
      pedalledJoules += effort.watts * binSeconds;
    }
  }
  return {
    seconds,
    joules,
    flooredSeconds,
    pedalledSeconds,
    pedalledJoules,
    watts: seconds > 0 ? joules / seconds : 0,
    pedalledWatts: pedalledSeconds > 0 ? pedalledJoules / pedalledSeconds : null,
    // Every bin was ridden at `minPlannedSpeed` or faster, so this is bounded below by it.
    // The guard is only for ground with no length at all.
    speed: seconds > 0 ? shape.lengthMeters / seconds : minPlannedSpeed,
  };
}

/**
 * The work capacity left after riding `seconds` at `watts`: spent above critical power,
 * and recovered below it towards full on the stated exponential. One rule, shared by the
 * plan and by the replay of a ride actually done, so the two can never drift apart.
 */
export function workCapacityAfter(
  model: CriticalPowerModel,
  before: number,
  watts: number,
  criticalNow: number,
  seconds: number,
) {
  if (watts > criticalNow) return before - (watts - criticalNow) * seconds;
  return (
    model.workCapacityJoules -
    (model.workCapacityJoules - before) * Math.exp(-seconds / workCapacityRecoverySeconds)
  );
}

/** One pass over the course at a given intensity, carrying time and work capacity forward. */
function rideCourse(
  shapes: readonly SectionShape[],
  physics: Physics,
  model: CriticalPowerModel,
  intensity: number,
  descent: DescentProfile,
): Ride {
  let seconds = 0;
  let workCapacityLeft = model.workCapacityJoules;
  let lowestOverall = workCapacityLeft;
  let stalledSections = 0;
  const sections = shapes.map((shape) => {
    // The fade is re-read once per grid block rather than once per section, so a section
    // that takes hours fades through itself instead of being ridden at the critical power
    // it started on. The work capacity is carried across the same blocks, which is what
    // stops a merged section from recovering as though it were one short effort.
    let sectionSeconds = 0;
    let sectionJoules = 0;
    let pedalledSeconds = 0;
    let pedalledJoules = 0;
    let flooredSeconds = 0;
    let lowest = workCapacityLeft;
    // The forecast applies to the whole section: its own altitude's air density at the
    // forecast temperature, and the wind projected onto its own bearing. A section the
    // forecast does not reach keeps the course average at 15 °C and still air.
    const air = shape.weather ? { ...physics, density: shape.weather.airDensityKgPerM3 } : physics;
    const headwind = shape.weather ? shape.weather.headwindKmh / 3.6 : 0;
    for (const block of shape.blocks) {
      const criticalNow = model.criticalPowerWatts * fadeFactor(model, seconds);
      const ridden = rideSection(
        { grades: block.grades, terrain: shape.terrain, lengthMeters: block.lengthMeters },
        air,
        (kind) => intensity * kindIntensity[kind] * criticalNow,
        descent,
        headwind,
      );
      const before = workCapacityLeft;
      workCapacityLeft = workCapacityAfter(
        model,
        before,
        ridden.watts,
        criticalNow,
        ridden.seconds,
      );
      lowest = Math.min(lowest, before, workCapacityLeft);
      seconds += ridden.seconds;
      sectionSeconds += ridden.seconds;
      sectionJoules += ridden.joules;
      pedalledSeconds += ridden.pedalledSeconds;
      pedalledJoules += ridden.pedalledJoules;
      flooredSeconds += ridden.flooredSeconds;
    }
    const watts = sectionSeconds > 0 ? sectionJoules / sectionSeconds : 0;
    const pedalledWatts = pedalledSeconds > 0 ? pedalledJoules / pedalledSeconds : null;
    // Bounded below by `minPlannedSpeed` for the same reason: every block was ridden at it
    // or faster, so the speed published here and the time above it come from one floor.
    const speed = sectionSeconds > 0 ? shape.lengthMeters / sectionSeconds : minPlannedSpeed;
    // Counted from the blocks the floor actually caught, not from the speed published for the
    // section: a section whose gradients differ averages out just above the floor even where
    // some of its ground was held to it, and the athlete still needs telling.
    if (flooredSeconds > 0) stalledSections += 1;
    lowestOverall = Math.min(lowestOverall, lowest);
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
      pedalledWatts,
      speedKmh: Number((speed * 3.6).toFixed(2)),
      seconds: sectionSeconds,
      arrivalSeconds: seconds,
      workCapacityLeftJoules: Math.round(workCapacityLeft),
      lowestWorkCapacityJoules: Math.round(lowest),
    };
  });
  return {
    sections,
    seconds,
    lowestWorkCapacityJoules: Math.round(lowestOverall),
    stalledSections,
  };
}

const floorJoules = (model: CriticalPowerModel) =>
  model.workCapacityJoules * workCapacityFloorShare;

/** The highest intensity whose work capacity never drops below the stated floor. */
function withinWorkCapacity(
  shapes: readonly SectionShape[],
  physics: Physics,
  model: CriticalPowerModel,
  wanted: number,
  descent: DescentProfile,
) {
  const holds = (intensity: number) =>
    rideCourse(shapes, physics, model, intensity, descent).lowestWorkCapacityJoules >=
    floorJoules(model);
  if (holds(wanted)) return wanted;
  let low = intensityBounds.low;
  let high = wanted;
  for (let step = 0; step < 24; step++) {
    const middle = (low + high) / 2;
    if (holds(middle)) low = middle;
    else high = middle;
  }
  return low;
}

function intensityForTime(
  shapes: readonly SectionShape[],
  physics: Physics,
  model: CriticalPowerModel,
  targetSeconds: number,
  descent: DescentProfile,
) {
  let low = intensityBounds.low;
  let high = intensityBounds.high;
  for (let step = 0; step < 32; step++) {
    const middle = (low + high) / 2;
    if (rideCourse(shapes, physics, model, middle, descent).seconds > targetSeconds) low = middle;
    else high = middle;
  }
  return high;
}

export type PacingEvidence = {
  profile: PowerProfile;
  holdOut: CyclingPacingPlan['holdOut'];
  /** How fast this rider descends, measured from their own rides where there is enough. */
  descent: DescentProfile;
};

/**
 * Where the descending speed came from, said plainly. How fast someone descends is a matter
 * of nerve as much as gravity, so a plan that assumed it is saying something about a rider
 * it has never seen, and should admit as much.
 */
function descentExplanation(descent: DescentProfile) {
  if (!descent.bands.length)
    return `Descending speed is assumed at ${descentSpeedCapKmh} km/h, because your rides carry less than ${descentBandEvidenceMeters / 1000} km of descending at any one gradient. This is the one figure here not measured from your own riding: if you brake earlier or later than that, every descent on this plan is wrong by the difference. It is measured instead as soon as enough descending is recorded.`;
  const measured = descent.bands
    .map((band) => `${band.gradePercent}% at ${band.speedKmh} km/h`)
    .join(', ');
  return `Descending speed comes from ${descent.ridesMeasured} of your own rides, as the speed you hold on four fifths of the metres you descend at each gradient: ${measured}. Gradients between those are read across them; steeper than the steepest measured, the same speed is kept rather than extended, since what limits a descent past that point is you and not gravity. Gradients with less than ${descentBandEvidenceMeters / 1000} km behind them fall back to ${descentSpeedCapKmh} km/h.`;
}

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
  /** The per-section forecast the targets were solved with, when one applied. */
  weather?: readonly SectionWeather[];
  objective: PacingObjective;
  arriveBySeconds: number | null;
  seconds: number;
  /** Sections the headwind stalled, planned at the floor speed instead. */
  stalledSections?: number;
  /** How many sections the plan has, so partial forecast coverage can be named. */
  sectionCount: number;
};

/**
 * What air density the plan on screen actually used. With a forecast it is not the standard
 * one: every section is solved at the forecast temperature for its own altitude, so saying
 * weather is not applied would describe a plan the athlete is not looking at.
 */
function densityWords(density: number, weather: Narrative['weather'], sectionCount: number) {
  if (!weather?.length)
    return `Air density ${density.toFixed(3)} kg/m³ is derived from the average altitude of the course at 15 °C. Weather is not applied.`;
  const values = weather.map((section) => section.airDensityKgPerM3);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const range =
    low.toFixed(3) === high.toFixed(3)
      ? `${low.toFixed(3)} kg/m³`
      : `${low.toFixed(3)}–${high.toFixed(3)} kg/m³`;
  // A forecast reaches a limited number of hours, so a long race can be covered in part. The
  // sentence used to read as though every section carried the forecast density; the sections
  // past the forecast are still planned on the course average, and that has to be said here.
  const partial =
    weather.length < sectionCount
      ? ` That is ${weather.length} of ${sectionCount} sections: the rest are past the forecast and keep the ${density.toFixed(3)} kg/m³ course average at 15 °C.`
      : '';
  return `Air density ${range} comes from the forecast temperature at each section's own altitude, not from the course average at 15 °C.${partial} The hour each section meets is the hour the same plan in still air says you are on it. Without the forecast the plan would use ${density.toFixed(3)} kg/m³ throughout.`;
}

/** How far the planned finish reaches past the longest effort actually recorded. */
/** Time-weighted mean power over the whole ride, coasting and its zero watts included. */
function rideAverageWatts(ride: Ride) {
  const seconds = ride.sections.reduce((sum, section) => sum + section.seconds, 0);
  return seconds > 0
    ? ride.sections.reduce((sum, section) => sum + section.watts * section.seconds, 0) / seconds
    : 0;
}

/**
 * The most the plan may ask for over a ride of this length: the best the athlete has
 * actually averaged for that long, where they have ridden that long at all.
 *
 * The objective shares are a share of critical power and know nothing about how long the
 * race is, so a 250 km day opened at the same fraction as a 60 km one — 182 W on the flat
 * off a 215 W critical power for 7h52, which nobody finishes. Only the fade pulled it down,
 * and a fade of 2% an hour starting after the first cannot carry an eight-hour event.
 *
 * `predictPower` already answers a duration from the athlete's own table and says whether
 * the answer was read or extrapolated. Only a read answer is used here: then the athlete has
 * genuinely ridden this long and the figure means something. Where they have not, there is
 * no cap and the explanation says the target rests on the assumed fade instead — inventing a
 * second duration curve on top of the fade would be two assumptions where there was one.
 *
 * It can be conservative: a rider whose only eight-hour ride was an easy tour is held to that
 * tour's average. That is the right direction to be wrong in on a long race, the plan says
 * which ride it is holding them to, and one hard long ride raises it.
 */
function durabilityCapWatts(profile: PowerProfile, seconds: number): number | null {
  const prediction = predictPower(profile, seconds);
  return prediction?.basis === 'measured' ? prediction.watts : null;
}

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
  weather,
  objective,
  arriveBySeconds,
  seconds,
  stalledSections = 0,
  sectionCount,
  durabilityCap,
}: Narrative & { durabilityCap: number | null }) {
  const explanations = [
    model.source === 'profile-ftp'
      ? `Targets come from the ${Math.round(model.criticalPowerWatts)} W FTP you typed into your profile, not from your rides: none of your recorded efforts between 2 and 20 minutes was ridden hard enough to fit a critical power, so this plan leans on a figure you entered and on an assumed ${(model.workCapacityJoules / 1000).toFixed(1)} kJ of work capacity above it. Both are stated assumptions. The range below is wider for it, and one hard 5 to 20 minute effort replaces both with your own numbers.`
      : `Targets come from your own recorded power: critical power ${Math.round(model.criticalPowerWatts)} W and a work capacity of ${(model.workCapacityJoules / 1000).toFixed(1)} kJ, fitted on ${evidence.profile.meteredRideCount} rides with a power meter. This is a planning range, not a calibrated confidence interval or a guaranteed finish.`,
    `Terrain level 1–5 is read as a rolling-resistance class (${rollingResistanceByTerrain.map((value) => value.toFixed(4)).join(', ')}). It is a product reinterpretation of an editable difficulty field, not a measured surface classification.`,
    densityWords(density, weather, sectionCount),
    `A section is a descent below ${descentGradePercent}% and a climb above ${climbGradePercent}%. A descent is coasted — no power target, no cornering guidance — once gravity alone reaches the speed you descend at; a gentler one keeps a target like a rolling flat.`,
    descentExplanation(evidence.descent),
    `Climbs are planned at ${Math.round((kindIntensity.climb - 1) * 100)}% above the flat target and rolling flats ${Math.round((1 - kindIntensity.flat) * 100)}% below it. That split, the objective shares and the ${workCapacityRecoverySeconds}-second recovery of the work capacity are product assumptions.`,
    `The plan refuses an intensity that would spend more than ${Math.round((1 - workCapacityFloorShare) * 100)}% of the work capacity before the finish. The reserve is what keeps the early hours honest.`,
    `Total mass ${setup.totalMassKg} kg, CdA ${setup.cdaSquareMeters} m² and ${setup.drivetrainLossPercent}% drivetrain loss are your entries for this race, not measurements.`,
  ];
  if (stalledSections > 0)
    explanations.push(
      `${stalledSections === 1 ? 'One section' : `${stalledSections} sections`} carry ground that would not move at all against the forecast headwind: the wind there takes more than these targets can give. The plan holds those stretches to ${minPlannedSpeedKmh} km/h, which is a floor and not a prediction — treat the time they imply as unknown rather than planned.`,
    );
  if (model.fadeSource === 'assumed')
    explanations.push(
      'No ride of yours passes four hours, so the decline in sustainable power is assumed rather than measured. Expect the later sections to be the least reliable part of this plan.',
    );
  if (objective === 'arrive-by' && arriveBySeconds !== null && seconds > arriveBySeconds * 1.01)
    explanations.push(
      'Arriving by that time would spend more of the work capacity than the plan allows. This is the fastest ride it will stand behind.',
    );
  if (durabilityCap !== null)
    explanations.push(
      `This plan is held to ${Math.round(durabilityCap)} W on average, which is the most you have actually averaged over ${Math.round(seconds / 3600)} hours of riding. The objective you chose asked for more; a share of critical power knows nothing about how long a race is, and over a day this long that is the figure worth trusting instead. One hard long ride raises it.`,
    );
  if (beyondLongestRide(evidence, seconds) > 1.25)
    explanations.push(
      `This course is longer than anything you have ridden with power, so nothing of yours holds the target down to the distance: it rests on the assumed fade of ${Math.round(assumedFadePerHour * 1000) / 10}% an hour past the first. The range is wider for it and the later sections are extrapolation. Of everything here this is the part most likely to ask too much of you.`,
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
      (model.fadeSource === 'assumed' ? 0.05 : 0) +
      // A typed FTP and an assumed work capacity are a thinner footing than a fit on the
      // athlete's own efforts, and the range is where that has to show.
      (model.source === 'profile-ftp' ? 0.15 : 0),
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
  weather,
}: {
  track: CourseTrack | null;
  terrain: number;
  sectionTerrain: Record<string, number>;
  setup: BikeSetup;
  objective: PacingObjective;
  arriveBySeconds: number | null;
  evidence: PacingEvidence;
  /** Per-section forecast, when the owner has read one for this race. */
  weather?: readonly SectionWeather[];
}): { plan: CyclingPacingPlan | null; reasons: string[] } {
  const reasons = pacingReasons(track, evidence.profile);
  const model = evidence.profile.model;
  if (reasons.length || !track || !model) return { plan: null, reasons };
  const shapes = pacingSectionShapes(track, terrain, sectionTerrain, weather);
  if (!shapes.length) return { plan: null, reasons: ['This course has no sections to plan.'] };
  const density = courseAirDensity(track.points);
  const physics = physicsFor(setup, density);
  const wanted =
    objective === 'arrive-by' && arriveBySeconds !== null
      ? intensityForTime(shapes, physics, model, arriveBySeconds, evidence.descent)
      : objectiveIntensity[objective === 'arrive-by' ? 'recommended' : objective];
  const capped = withinWorkCapacity(
    shapes,
    physics,
    model,
    clamp(wanted, intensityBounds.low, intensityBounds.high),
    evidence.descent,
  );
  // The cap is read at the duration the plan produces and the duration moves when the plan
  // is held back, so the two are settled together. Lowering the target lengthens the ride and
  // lowers the cap a little with it, which converges from above in a handful of passes.
  let intensity = capped;
  let ride = rideCourse(shapes, physics, model, intensity, evidence.descent);
  let durabilityCap: number | null = null;
  for (let step = 0; step < 6; step++) {
    const cap = durabilityCapWatts(evidence.profile, ride.seconds);
    const average = rideAverageWatts(ride);
    if (cap === null || average <= cap * 1.001) {
      durabilityCap = cap !== null && average > cap * 0.999 ? cap : null;
      break;
    }
    durabilityCap = cap;
    intensity = Math.max(intensityBounds.low, intensity * (cap / average));
    ride = rideCourse(shapes, physics, model, intensity, evidence.descent);
  }
  const explanations = planExplanations({
    model,
    evidence,
    setup,
    density,
    weather,
    objective,
    arriveBySeconds,
    durabilityCap,
    seconds: ride.seconds,
    stalledSections: ride.stalledSections,
    sectionCount: ride.sections.length,
  });
  const margin = planMargin({ model, evidence, seconds: ride.seconds });
  const movingSeconds = ride.sections.reduce((sum, section) => sum + section.seconds, 0);
  const averageWatts = rideAverageWatts(ride);
  const normalizedWatts =
    (ride.sections.reduce((sum, section) => sum + section.watts ** 4 * section.seconds, 0) /
      movingSeconds) **
    0.25;
  const sections: PacingSection[] = ride.sections.map(
    ({ watts: _watts, pedalledWatts, ...section }) => ({
      ...section,
      // The target is the mean over the metres actually pedalled, not over the section: on
      // rolling ground the coasted dips would otherwise pull it below anything the rider
      // should hold on the rises. Null only where nothing in the section is pedalled.
      targetWatts:
        pedalledWatts === null
          ? null
          : {
              low: Math.round(pedalledWatts * (1 - margin / 2)),
              high: Math.round(pedalledWatts * (1 + margin / 2)),
            },
      seconds: Math.round(section.seconds),
      arrivalSeconds: Math.round(section.arrivalSeconds),
      lowSeconds: Math.round(section.seconds * (1 - margin)),
      highSeconds: Math.round(section.seconds * (1 + margin)),
    }),
  );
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
      descent: evidence.descent,
      airDensityKgPerM3: Number(density.toFixed(3)),
      explanations,
    },
    reasons: [],
  };
}
