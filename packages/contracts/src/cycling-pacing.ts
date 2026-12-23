import { z } from 'zod';
import { dateSchema, terrainLevelSchema } from './domain';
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

/** A descent is coasted. No power target and no cornering guidance is produced for one. */
export const descentSpeedCapKmh = 55;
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

export const pacingSectionKindSchema = z.enum(['climb', 'descent', 'flat']);
export type PacingSectionKind = z.infer<typeof pacingSectionKindSchema>;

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
    /** Why no plan can be produced yet, in the athlete's own terms. */
    reasons: z.array(z.string()),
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
