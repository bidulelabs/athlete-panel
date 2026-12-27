import { z } from 'zod';
import { raceWeatherSchema } from './race-weather';
import { dateSchema, terrainLevelSchema, type RaceType } from './domain';
import { criticalPowerModelSchema, powerConfidenceSchema } from './power';

/**
 * Rolling resistance read from the existing terrain level 1–5. A product
 * reinterpretation of an editable difficulty field, not a measured surface
 * classification, and stated as such wherever a figure is shown.
 */
export const rollingResistanceByTerrain = [0.004, 0.0055, 0.0075, 0.011, 0.017] as const;

/** Bike and rider setup, per race, copied forward from the previous cycling race. */
export const bikeSetupSchema = z
  .object({
    totalMassKg: z.number().min(35).max(180),
    cdaSquareMeters: z.number().min(0.15).max(0.65),
    drivetrainLossPercent: z.number().min(0).max(8),
  })
  .strict();
export type BikeSetup = z.infer<typeof bikeSetupSchema>;
export const defaultBikeSetup: BikeSetup = {
  totalMassKg: 80,
  cdaSquareMeters: 0.32,
  drivetrainLossPercent: 2.5,
};

/**
 * The speed a descent is planned at where the rider's own rides say nothing about that
 * gradient. A fallback, not a rule: `descentProfileSchema` carries the measured figures and
 * this stands in only where there is too little recorded descending to measure.
 */
export const descentSpeedCapKmh = 55;
/**
 * The slowest speed the plan will state for a section, and the speed its time is taken at.
 *
 * A coasted descent into a headwind strong enough that drag beats gravity has no positive
 * equilibrium speed: the solver converges on standing still. A rider does not stand still
 * there — they pedal, which a descent carries no target for — and a zero is neither a speed
 * a plan can be read from nor one `pacingSectionSchema` accepts. Such a section is planned
 * at this speed and said to be held to it, rather than reported as stopped.
 */
export const minPlannedSpeedKmh = 1.8;
export const descentGradePercent = -2;
export const climbGradePercent = 2;

export const pacingObjectives = ['comfortable', 'recommended', 'fastest', 'arrive-by'] as const;
export type PacingObjective = (typeof pacingObjectives)[number];
export const pacingObjectiveLabels: Record<PacingObjective, string> = {
  comfortable: 'Comfortable',
  recommended: 'Recommended',
  fastest: 'Fastest sustainable',
  'arrive-by': 'Arrive by a set time',
};
/** Share of fade-adjusted critical power each objective aims at. A product assumption. */
export const objectiveIntensity: Record<Exclude<PacingObjective, 'arrive-by'>, number> = {
  comfortable: 0.68,
  recommended: 0.78,
  fastest: 0.88,
};
/** A plan may not spend more than this share of the work capacity before the finish. */
export const workCapacityFloorShare = 0.25;
/** Recovery of the work capacity below critical power, in seconds. A product assumption. */
export const workCapacityRecoverySeconds = 420;

/**
 * The three gradients the speed solve tells apart. It is applied to a metre of course, not
 * to a section: a section's own net gradient hides whatever rises and falls inside it.
 */
export const gradeKinds = ['climb', 'descent', 'flat'] as const;
export type GradeKind = (typeof gradeKinds)[number];

/**
 * What a section is called once its own metres have been counted. `rolling` is the one a
 * net gradient cannot express: ground that climbs and descends enough of itself that
 * calling it flat would be a lie.
 */
export const pacingSectionKindSchema = z.enum(['climb', 'descent', 'flat', 'rolling']);
export type PacingSectionKind = z.infer<typeof pacingSectionKindSchema>;

/**
 * Gradient bins per percent, so a tenth of a point is the resolution the course is
 * integrated at — finer than the elevation it is derived from, and coarse enough that the
 * speed solve runs tens of times for a plan rather than thousands.
 */
export const gradeBinsPerPercent = 10;
/** A section is rolling when at least this share of it climbs and this share descends. */
export const rollingShare = 0.2;

const seconds = z.number().finite().nonnegative();
const watts = z.number().finite().nonnegative();

export const pacingSectionSchema = z
  .object({
    id: z.uuid(),
    index: z.number().int().nonnegative(),
    fromMeters: z.number().finite().nonnegative(),
    toMeters: z.number().finite().nonnegative(),
    ascentMeters: z.number().finite().nonnegative().nullable(),
    descentMeters: z.number().finite().nonnegative().nullable(),
    gradePercent: z.number().finite(),
    terrain: terrainLevelSchema,
    kind: pacingSectionKindSchema,
    /** Null where the section is coasted, which is some descents and no other section. */
    targetWatts: z.object({ low: watts, high: watts }).nullable(),
    speedKmh: z.number().finite().positive(),
    seconds,
    lowSeconds: seconds,
    highSeconds: seconds,
    arrivalSeconds: seconds,
    /** Work capacity left at the end of the section, and its lowest point inside it. */
    workCapacityLeftJoules: z.number().finite(),
    lowestWorkCapacityJoules: z.number().finite(),
  })
  .strict();
export type PacingSection = z.infer<typeof pacingSectionSchema>;

/**
 * How fast this rider actually descends, read from their own rides rather than assumed.
 *
 * Descending speed is not a physics result. Gravity sets what is possible; what a rider
 * takes is a matter of cornering, road knowledge and nerve, and two riders on one descent
 * can differ by 25 km/h. Modelling it from a constant made every descent the same rider's.
 */
export const descentSpeedBandSchema = z
  .object({
    /** Upper edge of the gradient band, so −6 covers −6% to −7%. */
    gradePercent: z.number().finite().nonpositive(),
    /** The speed held on that gradient, as a high percentile of what was recorded. */
    speedKmh: z.number().positive(),
    /** Metres of recorded descending at that gradient behind the figure. */
    meters: z.number().nonnegative(),
  })
  .strict();
export type DescentSpeedBand = z.infer<typeof descentSpeedBandSchema>;

export const descentProfileSchema = z
  .object({
    bands: z.array(descentSpeedBandSchema).max(40),
    ridesMeasured: z.number().int().nonnegative(),
  })
  .strict();
export type DescentProfile = z.infer<typeof descentProfileSchema>;

/**
 * The terrain level a course starts at, read as a rolling-resistance class.
 *
 * Level 3 is 0.0075, roughly twice a road tyre's 0.004, which is right for a trail race run
 * on foot and wrong for a bike: every cycling race opened about twice as slow as it should
 * until the owner touched the field. A cycling race therefore starts at 2 — between a fast
 * road tyre and gravel — because most cycling races on a GPX course are ridden on tarmac.
 * A mountain-bike event is still served badly by it, which is why the field stays editable
 * and the plan states the resistance it is using.
 *
 * Only a course with no stored row takes this. A race whose terrain was saved keeps what
 * was saved, including the 3 that earlier cycling races were given: changing a figure the
 * owner can see, and may have chosen, is not something a default may do behind them.
 */
export const defaultTerrainFor = (raceType: RaceType | null) => (raceType === 'cycling' ? 2 : 3);

/** Width of a descending gradient band, in points of gradient. */
export const descentBandPercent = 1;
/** Steepest band kept: below this, recorded descending is too rare to say anything. */
export const descentBandFloorPercent = -20;
/** The percentile of recorded speed taken as the speed the rider descends at. */
export const descentSpeedPercentile = 0.85;
/** Metres of recorded descending a band needs before its figure is used. */
export const descentBandEvidenceMeters = 2000;
/** Metres covered before one speed sample is taken, which averages out GPS noise. */
export const descentSampleMeters = 100;
/** At most this many rides are read for descending speed, newest first. */
export const descentRideLimit = 12;

export const pacingHoldOutSchema = z
  .object({
    ridesReplayed: z.number().int().nonnegative(),
    medianErrorShare: z.number().finite().nonnegative().nullable(),
  })
  .strict();

export const cyclingPacingPlanSchema = z
  .object({
    objective: z.enum(pacingObjectives),
    arriveBySeconds: seconds.nullable(),
    /** The single intensity the plan settled on, as a share of fade-adjusted critical power. */
    intensityShare: z.number().positive(),
    seconds,
    lowSeconds: seconds,
    highSeconds: seconds,
    averageWatts: watts,
    normalizedWatts: watts,
    /** Lowest work capacity reached anywhere on the course, in joules. */
    lowestWorkCapacityJoules: z.number().finite(),
    sections: z.array(pacingSectionSchema).max(200),
    model: criticalPowerModelSchema,
    confidence: powerConfidenceSchema,
    meteredRideCount: z.number().int().nonnegative(),
    holdOut: pacingHoldOutSchema,
    /** The descending speed the plan used, and where it came from. */
    descent: descentProfileSchema,
    airDensityKgPerM3: z.number().positive(),
    explanations: z.array(z.string()),
  })
  .strict();
export type CyclingPacingPlan = z.infer<typeof cyclingPacingPlanSchema>;

export const cyclingPacingSchema = z
  .object({
    race: z.object({ id: z.uuid(), title: z.string(), date: dateSchema }),
    revision: z.number().int().nonnegative(),
    setup: bikeSetupSchema,
    setupSource: z.enum(['race', 'previous-race', 'default']),
    objective: z.enum(pacingObjectives),
    arriveBySeconds: seconds.nullable(),
    plan: cyclingPacingPlanSchema.nullable(),
    /** The forecast read for this race and what it does to the plan, or null while none was read. */
    weather: raceWeatherSchema.nullable(),
    /**
     * The one point a forecast would be read for, rounded to about a kilometre, or null
     * without a course. The browser decides whether to ask for it; the server never does.
     */
    forecastPoint: z
      .object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180) })
      .strict()
      .nullable(),
    /** Why no plan can be produced yet, in the athlete's own terms. */
    reasons: z.array(z.string()),
    /**
     * Why a stored forecast is not shaping the plan: read for a course since replaced, for a
     * race with no start time, or covering none of the hours it is ridden in. These are a
     * subset of `reasons`, carried separately because they must be read beside a plan that
     * does exist — a plan in still air that the athlete expected the forecast to be in.
     */
    forecastReasons: z.array(z.string()),
  })
  .strict();
export type CyclingPacing = z.infer<typeof cyclingPacingSchema>;

export const cyclingPacingSettingsSchema = z
  .object({
    raceId: z.uuid(),
    expectedRevision: z.number().int().nonnegative(),
    idempotencyKey: z.uuid(),
    setup: bikeSetupSchema,
    objective: z.enum(pacingObjectives),
    arriveBySeconds: z
      .number()
      .int()
      .positive()
      .max(30 * 86400)
      .nullable(),
  })
  .strict()
  .refine((input) => input.objective !== 'arrive-by' || input.arriveBySeconds !== null, {
    path: ['arriveBySeconds'],
    message: 'Set the time to arrive by.',
  });
export type CyclingPacingSettings = z.infer<typeof cyclingPacingSettingsSchema>;
