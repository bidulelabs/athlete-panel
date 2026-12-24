import { describe, expect, it } from 'vitest';
import {
  climbGradePercent,
  defaultBikeSetup,
  descentGradePercent,
  descentSpeedCapKmh,
  meteredRidesForCurve,
  minPlannedSpeedKmh,
  rollingResistanceByTerrain,
  workCapacityFloorShare,
  type BikeSetup,
  type PacingObjective,
} from '@athlete-panel/contracts';
import {
  airDensityAt,
  courseAirDensity,
  pacingSectionShapes,
  physicsFor,
  planCourse,
  sectionKind,
  speedForPower,
  type PacingEvidence,
} from '../../plugins/race-analysis/pacing';
import {
  pacingProfileTrack,
  pacingTrack,
  powerProfileFixture,
  sectionIdFor,
  type SectionSpec,
} from '../fixtures/power';
import type { CourseTrack } from '../../plugins/race-analysis/estimate';
import { predictPower } from '../../plugins/activity-records/public/shared';

const noHoldOut = { ridesReplayed: 0, medianErrorShare: null } as const;
/** No descending measured, so the plan falls back to its stated assumption. */
const assumedDescent: PacingEvidence['descent'] = { bands: [], ridesMeasured: 0 };
const evidenceFor = (
  profile = powerProfileFixture(),
  holdOut: PacingEvidence['holdOut'] = noHoldOut,
  descent: PacingEvidence['descent'] = assumedDescent,
): PacingEvidence => ({ profile, holdOut, descent });

/** A rolling course with a climb, a descent and flat ground, in that order. */
const rollingSpecs: SectionSpec[] = [
  { lengthMeters: 10000 },
  { lengthMeters: 5000, ascentMeters: 350 },
  { lengthMeters: 5000, descentMeters: 350 },
  { lengthMeters: 10000 },
];

function plan({
  specs = rollingSpecs,
  track,
  terrain = 2,
  setup = defaultBikeSetup,
  objective = 'recommended' as PacingObjective,
  arriveBySeconds = null as number | null,
  evidence = evidenceFor(),
  sectionTerrain = {} as Record<string, number>,
}: {
  specs?: SectionSpec[];
  track?: CourseTrack;
  terrain?: number;
  setup?: BikeSetup;
  objective?: PacingObjective;
  arriveBySeconds?: number | null;
  evidence?: PacingEvidence;
  sectionTerrain?: Record<string, number>;
} = {}) {
  return planCourse({
    track: track ?? pacingTrack(specs),
    terrain,
    sectionTerrain,
    setup,
    objective,
    arriveBySeconds,
    evidence,
  });
}

describe('air density', () => {
  it('is the standard sea-level value at the sea', () => {
    expect(airDensityAt(0)).toBeCloseTo(1.225, 3);
  });

  it('thins with altitude and never reads a depth as thicker air', () => {
    expect(airDensityAt(2000)).toBeLessThan(airDensityAt(600));
    expect(airDensityAt(-50)).toBeCloseTo(airDensityAt(0), 6);
  });

  it('averages the altitude of the course and ignores points without one', () => {
    const measured = courseAirDensity([
      { elevationMeters: 1000 },
      { elevationMeters: 2000 },
      { elevationMeters: null },
    ]);
    expect(measured).toBeCloseTo(airDensityAt(1500), 6);
  });
});

describe('speed for a power', () => {
  const physics = physicsFor(defaultBikeSetup, 1.225);
  const rolling = rollingResistanceByTerrain[1]!;

  it('solves the power equation it claims to solve', () => {
    const speed = speedForPower(physics, 4, rolling, 250);
    const angle = Math.atan(4 / 100);
    const wheelWatts =
      speed * (physics.massKg * 9.80665 * (Math.sin(angle) + rolling * Math.cos(angle))) +
      0.5 * physics.density * physics.cda * speed ** 3;
    expect(wheelWatts / (1 - physics.drivetrain)).toBeCloseTo(250, 2);
  });

  it('is slower uphill and faster downhill at the same power', () => {
    expect(speedForPower(physics, 7, rolling, 250)).toBeLessThan(
      speedForPower(physics, 0, rolling, 250),
    );
    expect(speedForPower(physics, -7, rolling, 250)).toBeGreaterThan(
      speedForPower(physics, 0, rolling, 250),
    );
  });

  it('rises with power and falls with rolling resistance', () => {
    expect(speedForPower(physics, 0, rolling, 350)).toBeGreaterThan(
      speedForPower(physics, 0, rolling, 250),
    );
    expect(speedForPower(physics, 0, rollingResistanceByTerrain[4]!, 250)).toBeLessThan(
      speedForPower(physics, 0, rollingResistanceByTerrain[0]!, 250),
    );
  });

  it('still rolls down a slope with no power at all, and stops on the flat', () => {
    expect(speedForPower(physics, -6, rolling, 0)).toBeGreaterThan(5);
    expect(speedForPower(physics, 0, rolling, 0)).toBe(0);
  });
});

describe('section kinds', () => {
  it('reads the stated grade boundaries, inclusively', () => {
    expect(sectionKind(climbGradePercent)).toBe('climb');
    expect(sectionKind(climbGradePercent - 0.01)).toBe('flat');
    expect(sectionKind(descentGradePercent)).toBe('descent');
    expect(sectionKind(descentGradePercent + 0.01)).toBe('flat');
    expect(sectionKind(0)).toBe('flat');
  });

  it('takes the grade from the climbing of each section', () => {
    const track = pacingTrack(rollingSpecs);
    const shapes = pacingSectionShapes(track, 3, { [track.sections[0]!.id]: 5 });
    expect(shapes.map((shape) => shape.kind)).toEqual(['flat', 'climb', 'descent', 'flat']);
    expect(shapes[1]!.gradePercent).toBeCloseTo(7, 6);
    expect(shapes[2]!.gradePercent).toBeCloseTo(-7, 6);
    expect(shapes[0]!.terrain).toBe(5);
    expect(shapes[3]!.terrain).toBe(3);
  });
});

describe('a section the wind stalls', () => {
  /**
   * The reported case: 80 kg at terrain 1 on a −2% descent into a 30 km/h headwind at sea
   * level. Coasting, drag beat gravity and the solver converged on standing still. The time
   * was taken at a floor of 0.5 m/s while the speed reported stayed as solved, so the section
   * was published at 0.00 km/h — which `pacingSectionSchema` refuses, leaving every later read
   * of the stored plan failing validation and the forecast controls out of reach.
   *
   * Two things answer it. A descent the wind slows below the speed this rider descends at is
   * now pedalled rather than coasted, so that very case has a speed of its own again; and the
   * one named floor below carries the time and the speed reported together, so no section can
   * reach the schema at no speed whatever the forecast says.
   */
  const windyPlan = (headwindKmh: number) => {
    const specs: SectionSpec[] = [
      { lengthMeters: 10000 },
      { lengthMeters: 10000, descentMeters: 200 },
    ];
    const track = pacingTrack(specs);
    return planCourse({
      track,
      terrain: 1,
      sectionTerrain: {},
      setup: { ...defaultBikeSetup, totalMassKg: 80 },
      objective: 'recommended',
      arriveBySeconds: null,
      evidence: evidenceFor(),
      weather: track.sections.map((section, index) => ({
        sectionId: sectionIdFor(index),
        at: '2027-07-11T07:00:00.000Z',
        temperatureCelsius: 15,
        headwindKmh,
        crosswindKmh: 0,
        rainProbabilityPercent: 0,
        bearingDegrees: 0,
        airDensityKgPerM3: 1.225,
      })),
    });
  };

  it('pedals the reported descent instead of publishing it at no speed', () => {
    const { plan } = windyPlan(30);
    expect(plan).not.toBeNull();
    for (const section of plan!.sections) expect(section.speedKmh).toBeGreaterThan(0);
    const descent = plan!.sections.find((section) => section.kind === 'descent')!;
    expect(descent.speedKmh).toBeGreaterThan(minPlannedSpeedKmh);
    expect(descent.targetWatts).not.toBeNull();
    expect(plan!.explanations.join(' ')).not.toContain('would not move at all');
  });

  /**
   * No forecast says this, and none needs to: the floor is a guard on the solver, and the
   * only way to see it bind is to ask for a wind no rider meets. What it proves is that the
   * time a section takes and the speed published for it come from one floor, not two.
   */
  it('holds a stalled section to the floor speed, in time as well as in words', () => {
    const { plan } = windyPlan(150);
    for (const section of plan!.sections) {
      // Every stretch of it was floored, so the section lands on the floor and no lower.
      expect(section.speedKmh).toBeGreaterThanOrEqual(minPlannedSpeedKmh);
      expect(section.speedKmh).toBeLessThan(minPlannedSpeedKmh * 1.1);
      // The time agrees with the speed reported: one floor, not one for each.
      expect(section.seconds).toBeCloseTo(
        Math.round(section.toMeters - section.fromMeters) / (section.speedKmh / 3.6),
        -1,
      );
    }
    expect(plan!.explanations.join(' ')).toContain('would not move at all against the forecast');
  });

  it('says nothing about stalling on a course the wind does not stop', () => {
    expect(plan().plan!.explanations.join(' ')).not.toContain('would not move at all');
  });
});

describe('refusing to plan', () => {
  it('asks for a course before planning anything', () => {
    const result = planCourse({
      track: null,
      terrain: 2,
      sectionTerrain: {},
      setup: defaultBikeSetup,
      objective: 'recommended',
      arriveBySeconds: null,
      evidence: evidenceFor(),
    });
    expect(result.plan).toBeNull();
    expect(result.reasons.join(' ')).toContain('GPX');
  });

  it('asks for more rides with power rather than planning on a generic table', () => {
    const result = plan({
      evidence: evidenceFor(powerProfileFixture({ model: false, meteredRideCount: 1 })),
    });
    expect(result.plan).toBeNull();
    expect(result.reasons.join(' ')).toContain(`${meteredRidesForCurve - 1} more ride`);
    expect(result.reasons.join(' ')).toContain('your own recorded power');
  });

  it('says what is missing when enough rides carry no fittable effort', () => {
    const result = plan({
      evidence: evidenceFor(powerProfileFixture({ model: false, meteredRideCount: 20 })),
    });
    expect(result.plan).toBeNull();
    expect(result.reasons.join(' ')).toContain('2 and 20 minutes');
  });

  it('refuses a course whose elevation is only partly known', () => {
    const result = planCourse({
      track: pacingTrack(rollingSpecs, 0.6),
      terrain: 2,
      sectionTerrain: {},
      setup: defaultBikeSetup,
      objective: 'recommended',
      arriveBySeconds: null,
      evidence: evidenceFor(),
    });
    expect(result.plan).toBeNull();
    expect(result.reasons.join(' ')).toContain('elevation profile');
  });
});

describe('a planned course', () => {
  it('carries no power target down a descent and caps its speed', () => {
    const { plan: made } = plan();
    const descent = made!.sections.find((section) => section.kind === 'descent')!;
    expect(descent.targetWatts).toBeNull();
    expect(descent.speedKmh).toBeLessThanOrEqual(descentSpeedCapKmh);
    for (const section of made!.sections.filter((entry) => entry.kind !== 'descent'))
      expect(section.targetWatts!.high).toBeGreaterThan(section.targetWatts!.low);
  });

  it('holds more on the climb than on the flat, as the explanations state', () => {
    const made = plan().plan!;
    const climb = made.sections.find((section) => section.kind === 'climb')!;
    const flat = made.sections.find((section) => section.kind === 'flat')!;
    expect(climb.targetWatts!.low).toBeGreaterThan(flat.targetWatts!.low);
    expect(made.explanations.join(' ')).toContain('above the flat target');
  });

  it('adds the sections up to the whole ride', () => {
    const made = plan().plan!;
    const sum = made.sections.reduce((total, section) => total + section.seconds, 0);
    expect(Math.abs(sum - made.seconds)).toBeLessThanOrEqual(made.sections.length);
    expect(made.sections.at(-1)!.arrivalSeconds).toBeCloseTo(made.seconds, -1);
    expect(made.normalizedWatts).toBeGreaterThanOrEqual(made.averageWatts);
  });

  it('is slower over rougher ground and on a heavier bike', () => {
    const smooth = plan({ terrain: 1 }).plan!;
    const rough = plan({ terrain: 5 }).plan!;
    expect(rough.seconds).toBeGreaterThan(smooth.seconds);
    const heavy = plan({ setup: { ...defaultBikeSetup, totalMassKg: 110 } }).plan!;
    expect(heavy.seconds).toBeGreaterThan(plan().plan!.seconds);
  });

  it('orders the objectives from comfortable to fastest', () => {
    const times = (['comfortable', 'recommended', 'fastest'] as const).map(
      (objective) => plan({ objective }).plan!,
    );
    expect(times[0]!.seconds).toBeGreaterThan(times[1]!.seconds);
    expect(times[1]!.seconds).toBeGreaterThan(times[2]!.seconds);
    expect(times[0]!.averageWatts).toBeLessThan(times[2]!.averageWatts);
  });

  it('keeps the stated reserve of the work capacity', () => {
    const made = plan({ objective: 'fastest' }).plan!;
    expect(made.lowestWorkCapacityJoules).toBeGreaterThanOrEqual(
      Math.floor(made.model.workCapacityJoules * workCapacityFloorShare) - 1,
    );
  });

  it('holds back an intensity a small work capacity cannot pay for', () => {
    // A demanded time this far inside the fastest ride pushes the climb above critical
    // power, which is the only way the work capacity is ever spent.
    const fragile = powerProfileFixture({ workCapacityJoules: 5200 });
    const hurried = { objective: 'arrive-by' as const, arriveBySeconds: 1800 };
    const roomy = plan({ ...hurried, evidence: evidenceFor() }).plan!;
    const made = plan({ ...hurried, evidence: evidenceFor(fragile) }).plan!;
    expect(made.intensityShare).toBeLessThan(roomy.intensityShare);
    expect(made.lowestWorkCapacityJoules).toBeGreaterThanOrEqual(
      Math.floor(5200 * workCapacityFloorShare) - 1,
    );
  });

  it('states the range as a planning range inside the honest bounds', () => {
    const made = plan().plan!;
    const margin = made.highSeconds / made.seconds - 1;
    expect(margin).toBeGreaterThanOrEqual(0.15 - 1e-6);
    expect(margin).toBeLessThanOrEqual(0.5 + 1e-6);
    expect(made.lowSeconds).toBeLessThan(made.seconds);
    expect(made.explanations[0]).toContain('planning range');
  });

  it('widens the range when the evidence is thinner', () => {
    const narrow = plan({
      evidence: evidenceFor(powerProfileFixture({ fadeSource: 'measured' }), {
        ridesReplayed: 6,
        medianErrorShare: 0,
      }),
    }).plan!;
    const wide = plan({
      evidence: evidenceFor(
        powerProfileFixture({ confidence: 'low', meteredRideCount: 4, fadeSource: 'assumed' }),
        { ridesReplayed: 4, medianErrorShare: 0.08 },
      ),
    }).plan!;
    expect(wide.highSeconds / wide.seconds).toBeGreaterThan(narrow.highSeconds / narrow.seconds);
    expect(narrow.explanations.join(' ')).toContain('6 of your own rides replayed');
  });

  it('widens it for each piece of thin evidence on its own', () => {
    // The case above varies four things at once, so dropping any single contribution left it
    // green. Each one is asserted alone here instead.
    const clean = { ridesReplayed: 6, medianErrorShare: 0 } as const;
    const spread = (made: NonNullable<ReturnType<typeof plan>['plan']>) =>
      made.highSeconds / made.seconds;
    const measured = (over: Parameters<typeof powerProfileFixture>[0] = {}) =>
      powerProfileFixture({ fadeSource: 'measured', ...over });
    const narrow = spread(plan({ evidence: evidenceFor(measured(), clean) }).plan!);
    const widenedBy = {
      'an assumed fade': plan({
        evidence: evidenceFor(powerProfileFixture({ fadeSource: 'assumed' }), clean),
      }).plan!,
      'the replay error': plan({
        evidence: evidenceFor(measured(), { ridesReplayed: 6, medianErrorShare: 0.08 }),
      }).plan!,
      'low confidence': plan({ evidence: evidenceFor(measured({ confidence: 'low' }), clean) })
        .plan!,
      'a course past the longest ride': plan({
        evidence: evidenceFor(measured({ longestMeasuredSeconds: 1800 }), clean),
      }).plan!,
    };
    for (const [reason, made] of Object.entries(widenedBy))
      expect(spread(made), `${reason} did not widen the range`).toBeGreaterThan(narrow);
  });

  it('names extrapolation when the course passes the longest ride recorded', () => {
    const made = plan({
      evidence: evidenceFor(powerProfileFixture({ longestMeasuredSeconds: 1800 })),
    }).plan!;
    expect(made.explanations.join(' ')).toContain('longer than anything you have ridden');
  });

  it('says when no ride has ever been replayed against it', () => {
    expect(plan().plan!.explanations.join(' ')).toContain('has not been checked');
  });

  it('states every constant it stands on', () => {
    const made = plan({
      setup: { totalMassKg: 74, cdaSquareMeters: 0.28, drivetrainLossPercent: 2 },
    }).plan!;
    const said = made.explanations.join(' ');
    expect(said).toContain('74 kg');
    expect(said).toContain('0.28 m²');
    expect(said).toContain('rolling-resistance class');
    expect(said).toContain(`${made.airDensityKgPerM3.toFixed(3)} kg/m³`);
    expect(said).toContain('not measurements');
  });
});

describe('the descent threshold', () => {
  const sectionAt = (descentMeters: number) =>
    plan({ specs: [{ lengthMeters: 10000, descentMeters }] }).plan!.sections[0]!;
  const speedAt = (descentMeters: number) => sectionAt(descentMeters).speedKmh;

  it('never plans a steeper descent slower than a gentler one', () => {
    // −2% is where a section stops being flat and becomes a descent. Coasting from the
    // gradient alone put a cliff exactly there: −1.9% was pedalled and −2.0% coasted, so a
    // tenth of a point of gradient moved the planned speed by more than 10 km/h and a gentle
    // false flat was planned slower than level ground.
    const grades = [0, 100, 190, 200, 210, 400, 600, 800, 1200];
    const speeds = grades.map(speedAt);
    for (const [index, speed] of speeds.entries())
      if (index > 0)
        expect(
          speed,
          `${grades[index]! / 100}% fell below ${grades[index - 1]! / 100}%`,
        ).toBeGreaterThanOrEqual(speeds[index - 1]! - 0.01);
  });

  it('crosses the threshold without a step', () => {
    expect(Math.abs(speedAt(200) - speedAt(190))).toBeLessThan(1);
  });

  it('keeps a power target on a gentle descent, where there is still point pedalling', () => {
    const section = sectionAt(200);
    expect(section.kind).toBe('descent');
    expect(section.targetWatts).not.toBeNull();
  });

  it('coasts once gravity alone reaches the speed the plan descends at', () => {
    const section = sectionAt(1200);
    expect(section.targetWatts).toBeNull();
    expect(section.speedKmh).toBeCloseTo(descentSpeedCapKmh, 1);
  });
});

describe('a target the race is too long for', () => {
  /** A long course: about 90 km with 1800 m of climbing, several hours of riding. */
  const longSpecs: SectionSpec[] = [
    { lengthMeters: 30000 },
    { lengthMeters: 30000, ascentMeters: 1800 },
    { lengthMeters: 30000, descentMeters: 1800 },
  ];
  /**
   * A rider who has ridden this long, but never hard: the best they have averaged over four
   * and six hours is 150 W, well under what a share of a 260 W critical power asks for.
   */
  const riddenLongButEasy = powerProfileFixture({
    curve: [
      { durationSeconds: 300, watts: 320 },
      { durationSeconds: 3600, watts: 220 },
      { durationSeconds: 14400, watts: 150 },
      { durationSeconds: 21600, watts: 148 },
    ],
    longestMeasuredSeconds: 21600,
  });

  it('holds the plan to the most the rider has actually averaged for that long', () => {
    // The objective shares know nothing about race duration, so a long day opened at the
    // same fraction of critical power as a short one and nothing but the fade pulled it down.
    const held = plan({ specs: longSpecs, evidence: evidenceFor(riddenLongButEasy) }).plan!;
    expect(held.averageWatts).toBeLessThanOrEqual(151);
    expect(held.explanations.join(' ')).toContain('held to');
  });

  it('does not hold back a plan already inside what the rider has held', () => {
    const strong = powerProfileFixture({
      curve: [
        { durationSeconds: 300, watts: 380 },
        { durationSeconds: 3600, watts: 300 },
        { durationSeconds: 14400, watts: 260 },
        { durationSeconds: 21600, watts: 250 },
      ],
      longestMeasuredSeconds: 21600,
    });
    const free = plan({ specs: longSpecs, evidence: evidenceFor(strong) }).plan!;
    expect(free.explanations.join(' ')).not.toContain('held to');
    expect(free.averageWatts).toBeGreaterThan(151);
  });

  it('says plainly that nothing holds the target when no ride reaches the distance', () => {
    // With no ride this long there is no figure to hold it to, and inventing a second
    // duration curve on top of the fade would be two assumptions where there was one. The
    // plan says so instead of implying the target is supported.
    const short = powerProfileFixture({ longestMeasuredSeconds: 3600 });
    const made = plan({ specs: longSpecs, evidence: evidenceFor(short) }).plan!;
    const said = made.explanations.join(' ');
    expect(said).not.toContain('held to');
    expect(said).toContain('rests on the assumed fade');
    expect(said).toContain('most likely to ask too much of you');
  });

  it('settles the cap and the duration together rather than reading one stale', () => {
    // Holding the target back lengthens the ride, which lowers the cap a little; the two are
    // solved together, so the plan it lands on must satisfy the cap at its own duration.
    const held = plan({ specs: longSpecs, evidence: evidenceFor(riddenLongButEasy) }).plan!;
    const atOwnDuration = predictPower(riddenLongButEasy, held.seconds)!;
    expect(atOwnDuration.basis).toBe('measured');
    expect(held.averageWatts).toBeLessThanOrEqual(atOwnDuration.watts * 1.01);
  });
});

describe('the ground inside a section', () => {
  /** Ten kilometres up to 1200 m and ten back down, which nets out to flat. */
  const upAndDown = [
    [0, 600],
    [10, 1200],
    [20, 600],
  ] as const;

  it('gives one finish time however the same ground is cut into sections', () => {
    // Solved on each section's net gradient, these two disagreed by more than half an hour
    // over 20 km: merged, the climb and the descent cancelled and the plan called it flat.
    // Sections are merged and split by hand for display, so the finish time followed the
    // layout rather than the course.
    const whole = plan({ track: pacingProfileTrack(upAndDown, [20]) }).plan!;
    const split = plan({ track: pacingProfileTrack(upAndDown, [10, 20]) }).plan!;
    const quarters = plan({ track: pacingProfileTrack(upAndDown, [5, 10, 15, 20]) }).plan!;
    for (const [name, made] of Object.entries({ split, quarters }))
      expect(
        Math.abs(made.seconds - whole.seconds) / whole.seconds,
        `${name} differs from one section by ${made.seconds - whole.seconds} s`,
      ).toBeLessThan(0.01);
  });

  it('does not call ground flat when a fifth of it climbs and a fifth descends', () => {
    const whole = plan({ track: pacingProfileTrack(upAndDown, [20]) }).plan!;
    expect(whole.sections[0]!.kind).toBe('rolling');
    // The net gradient is still reported as the net gradient; it is the label that changed.
    expect(whole.sections[0]!.gradePercent).toBeCloseTo(0, 1);
  });

  it('still calls a climb a climb and a descent a descent', () => {
    const split = plan({ track: pacingProfileTrack(upAndDown, [10, 20]) }).plan!;
    expect(split.sections.map((section) => section.kind)).toEqual(['climb', 'descent']);
  });

  it('charges a rise inside rolling ground what a rise costs', () => {
    // Twenty flat kilometres against twenty that rise and fall over the same net zero.
    const flat = plan({
      track: pacingProfileTrack(
        [
          [0, 600],
          [20, 600],
        ],
        [20],
      ),
    }).plan!;
    const rolling = plan({ track: pacingProfileTrack(upAndDown, [20]) }).plan!;
    expect(rolling.seconds).toBeGreaterThan(flat.seconds * 1.2);
  });

  it('targets the watts held on the metres pedalled, not an average over the coasting', () => {
    const rolling = plan({ track: pacingProfileTrack(upAndDown, [20]) }).plan!;
    const target = rolling.sections[0]!.targetWatts!;
    // A mean over the whole section would be dragged under critical power by the descent.
    expect(target.low).toBeGreaterThan(rolling.averageWatts);
  });
});

describe('arriving by a set time', () => {
  it('finds the intensity that gets there', () => {
    const reference = plan({ objective: 'recommended' }).plan!;
    const wanted = Math.round(reference.seconds * 0.9);
    const made = plan({ objective: 'arrive-by', arriveBySeconds: wanted }).plan!;
    expect(made.seconds).toBeLessThanOrEqual(wanted + 2);
    expect(made.seconds).toBeGreaterThan(wanted * 0.9);
    expect(made.arriveBySeconds).toBe(wanted);
  });

  it('refuses to promise a time the work capacity cannot pay for, and says so', () => {
    const made = plan({ objective: 'arrive-by', arriveBySeconds: 1200 }).plan!;
    expect(made.seconds).toBeGreaterThan(1200);
    expect(made.explanations.join(' ')).toContain('fastest ride it will stand behind');
  });
});

describe('fatigue over a long course', () => {
  /** Two hundred flat kilometres: six hours and more, where the fade is most of the plan. */
  const longFlat = [
    [0, 100],
    [200, 100],
  ] as const;
  const ends = (count: number) =>
    Array.from({ length: count }, (unused, index) => ((index + 1) * 200) / count);

  it('fades through a section rather than at its start', () => {
    // The fade used to be read once per editable section, at the time the rider reached it.
    // Merged into one section the only reading happened with nothing elapsed, so the whole
    // event was ridden at an unfaded critical power; split after the first hour the later
    // targets came down. Reading it on a grid measured from the start of the course makes
    // the finish the course's rather than the layout's.
    const whole = plan({ track: pacingProfileTrack(longFlat, ends(1)) }).plan!;
    for (const count of [2, 4, 10]) {
      const made = plan({ track: pacingProfileTrack(longFlat, ends(count)) }).plan!;
      expect(
        Math.abs(made.seconds - whole.seconds) / whole.seconds,
        `${count} sections differ from one by ${Math.round(made.seconds - whole.seconds)} s`,
      ).toBeLessThan(0.01);
    }
  });

  it('asks for less late in a long ride than it does at the start', () => {
    // The fade has to actually be applied, not merely applied consistently: a plan that
    // faded nowhere would satisfy the invariance above and still ask too much at hour six.
    const made = plan({ track: pacingProfileTrack(longFlat, ends(10)) }).plan!;
    expect(made.seconds).toBeGreaterThan(5 * 3600);
    const first = made.sections[0]!.targetWatts!.high;
    const last = made.sections.at(-1)!.targetWatts!.high;
    expect(last).toBeLessThan(first * 0.97);
  });

  it('holds one target through a ride short enough to carry no fade', () => {
    // Fade starts after the first hour, so a course ridden inside it must come out flat in
    // watts however it is cut — the grid must not invent a decline of its own.
    const shortFlat = [
      [0, 100],
      [25, 100],
    ] as const;
    const made = plan({ track: pacingProfileTrack(shortFlat, [5, 10, 15, 20, 25]) }).plan!;
    expect(made.seconds).toBeLessThan(3600);
    const targets = made.sections.map((section) => section.targetWatts!.high);
    for (const target of targets) expect(target).toBeCloseTo(targets[0]!, 5);
  });
});
