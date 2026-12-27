import { z } from 'zod';
import { activityProviderSchema, dateSchema, workoutFeedbackSchema } from './domain';
import { combinedWatchSchema, historyMeasureSchema as measure } from './history';

const count = z.int().nonnegative();
const metric = z.number().nonnegative().nullable();
const volume = z.object({
  sessions: count,
  durationSeconds: measure,
  distanceMeters: measure,
  elevationMeters: measure,
});
const coverage = z.object({
  heartRateSessions: count.optional(),
  estimatedTrimp: measure.optional(),
  performedSets: measure.optional(),
  reports: z.object({ feelings: count, hard: count, rpe: count }).optional(),
});
const recording = z.object({
  source: z.enum(['activity', 'manual']),
  id: z.string(),
  revision: count.nullable(),
  date: dateSchema,
  ownerPath: z.string(),
  title: z.string().nullable(),
  provider: activityProviderSchema.optional(),
  combinedWith: z.array(combinedWatchSchema).optional(),
  workoutId: z.string().optional(),
  workoutRevision: count.optional(),
  subgroup: z.string().nullable(),
  durationSeconds: metric,
  distanceMeters: metric,
  elevationMeters: metric,
  elevationLossMeters: metric,
  averageHeartRateBpm: metric.optional(),
  estimatedTrimp: metric.optional(),
  zoneSource: z.literal('garmin').optional(),
  performedSets: count.nullable().optional(),
  feeling: workoutFeedbackSchema.shape.feeling.nullable(),
  rpe: metric.optional(),
});
const sportLoad = coverage.extend({
  sport: z.string(),
  sportSubgroup: z.string().nullable(),
  sportResolution: z.enum(['resolved', 'unresolved']),
  endurance: z.boolean(),
  planned: volume.nullable(),
  actual: volume.extend({ elevationLossMeters: measure }),
  recordings: z.array(recording),
});
export type SportLoad = z.infer<typeof sportLoad>;
const period = coverage.extend({
  from: dateSchema,
  to: dateSchema,
  daysWithoutRecords: z.array(dateSchema),
  possibleDuplicateWorkoutIds: z.array(z.string()),
  sessions: count,
  durationSeconds: measure,
  enduranceSeconds: measure,
  runningSeconds: measure,
  elevationMeters: measure,
  runningDescentMeters: measure,
  sports: z.array(sportLoad),
});
export type LoadPeriod = z.infer<typeof period>;
const target = z.object({ min: z.number(), max: z.number() }).nullable();
export const multisportLoadSchema = z.object({
  calculationVersion: z.literal('multisport-v1'),
  weekStartsOn: z.union([z.literal(0), z.literal(1)]),
  units: z.enum(['metric', 'imperial']).optional(),
  heartRateRange: z.enum(['current-profile', 'unconfigured']).optional(),
  current: period,
  previous: period.nullable(),
  change: z
    .object({
      elevationMeters: z.number().nullable(),
      runningDescentMeters: z.number().nullable(),
      enduranceSeconds: z.number().nullable(),
      runningSeconds: z.number().nullable(),
    })
    .optional(),
  phase: z
    .object({
      id: z.string(),
      revision: count,
      name: z.string(),
      targets: z.object({
        weeklyDurationSeconds: target,
        weeklyDistanceMeters: target,
        weeklyElevationGainMeters: target,
      }),
    })
    .optional(),
});
export type MultisportLoad = z.infer<typeof multisportLoadSchema>;
export const multisportQuerySchema = z
  .object({
    weekStart: dateSchema.refine(
      (d) => d >= '0001-01-08' && d <= '9999-12-24' && new Date(d).getUTCDay() <= 1,
    ),
  })
  .strict();
