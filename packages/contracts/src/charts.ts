import { z } from 'zod';
import { dateSchema, healthProviderSchema, idSchema } from './domain';
import { historyMeasureSchema } from './history';
import { powerProfileSchema } from './power';

export const chartsMaxWeeks = 53;
export const chartsUsualRangeLookbackNights = 60;
export const chartsTemplates = [
  'volume-and-climbing',
  'resting-heart-rate-hrv',
  'estimated-training-load',
  'weekly-heart-rate-zones',
  'power-curve',
] as const;
export const chartsLongLoadAverageDays = 42;
export const chartsSports = [
  'running',
  'cycling',
  'winter_sports',
  'hiking',
  'swimming',
  'other',
] as const;
export type ChartsSport = (typeof chartsSports)[number];
export const chartsSummaryInputSchema = z
  .object({
    template: z.enum(chartsTemplates),
    weekStart: dateSchema,
    weeks: z.number().int().min(1).max(chartsMaxWeeks),
  })
  .strict();
export const chartsWeekSchema = z.object({
  weekStart: dateSchema,
});
const chartsTargetSchema = z
  .object({ min: z.number(), max: z.number() })
  .nullable()
  .describe(
    'Phase target for the week, every sport included; null for weeks outside every phase or a phase without this target.',
  );
export const chartsBucketSchema = z.object({
  startDate: dateSchema,
  endDate: dateSchema,
  plannedSeconds: historyMeasureSchema,
  recordedSeconds: historyMeasureSchema,
  recordedSecondsBySport: z.record(z.enum(chartsSports), historyMeasureSchema),
  recordedElevationMetersBySport: z.record(z.enum(chartsSports), historyMeasureSchema),
  recordedElevationLossMeters: historyMeasureSchema,
  runningClimb: z.object({
    sessionCount: z.number().int(),
    measuredSessionCount: z.number().int(),
    elevationMeters: z.number(),
    distanceMeters: z.number(),
  }),
  targetSeconds: chartsTargetSchema,
  targetElevationMeters: chartsTargetSchema,
});
export const chartsVolumeSchema = z.object({
  buckets: z.array(chartsBucketSchema).min(1).max(chartsMaxWeeks),
});
export type ChartsBucket = z.infer<typeof chartsBucketSchema>;
export const chartsRaceSchema = z.object({ id: idSchema, date: dateSchema, title: z.string() });
export const chartsNightSchema = z.object({
  date: dateSchema,
  restingHeartRateBpm: z.number().nullable(),
  restingHeartRateMayBeMinimum: z.boolean(),
  hrvMilliseconds: z.number().nullable(),
});
/** The watch a measure is read from, and the ones that measured it too but are left out. */
const chartsNightSourceSchema = z
  .object({ provider: healthProviderSchema, leftOut: z.array(healthProviderSchema) })
  .nullable();
export const chartsLoadSessionSchema = z.object({
  date: dateSchema,
  averageHeartRateBpm: z.number().nullable(),
  durationSeconds: z.number().nullable(),
});
export const chartsHeartRateZoneWeekSchema = z.object({
  startDate: dateSchema,
  endDate: dateSchema,
  zoneSeconds: z.array(z.number()).length(5),
  activitiesWithZones: z.number().int(),
  activitiesWithoutZones: z.number().int(),
});
export type ChartsHeartRateZoneWeek = z.infer<typeof chartsHeartRateZoneWeekSchema>;
export const chartsSummarySchema = z.object({
  weeks: z.array(chartsWeekSchema),
  volume: chartsVolumeSchema.nullable(),
  races: z.array(chartsRaceSchema),
  nights: z.array(chartsNightSchema),
  nightSources: z.object({
    restingHeartRateBpm: chartsNightSourceSchema,
    hrvMilliseconds: chartsNightSourceSchema,
  }),
  trainingLoadSessions: z.array(chartsLoadSessionSchema),
  heartRateZoneWeeks: z.array(chartsHeartRateZoneWeekSchema).nullable(),
  /**
   * The athlete's own power over the chosen period: the mean-maximal curve, the
   * critical-power model fitted to it and what it is built on. Null for every other
   * template. The model is owned by Activity Records; Charts only presents it.
   */
  powerProfile: powerProfileSchema.nullable(),
});
export type ChartsSummaryInput = z.infer<typeof chartsSummaryInputSchema>;
export type ChartsSummary = z.infer<typeof chartsSummarySchema>;
export type ChartsNight = z.infer<typeof chartsNightSchema>;
export type ChartsLoadSession = z.infer<typeof chartsLoadSessionSchema>;

export const chartsYearRecapInputSchema = z
  .object({ year: z.number().int().min(2000).max(2100), lastDay: dateSchema })
  .strict()
  .refine(({ year, lastDay }) => lastDay.startsWith(`${year}-`), {
    path: ['lastDay'],
    message: 'The last day must fall in the year.',
  });
const chartsYearMeasure = z.number().nonnegative().nullable();
const chartsYearTotalsSchema = z.object({
  sessions: z.number().int().nonnegative(),
  activeDays: z.number().int().nonnegative(),
  durationSeconds: chartsYearMeasure,
  distanceMeters: chartsYearMeasure,
  elevationMeters: chartsYearMeasure,
});
const chartsYearSportSchema = z.object({
  sport: z.string(),
  sessions: z.number().int().positive(),
  durationSeconds: chartsYearMeasure,
  distanceMeters: chartsYearMeasure,
  elevationMeters: chartsYearMeasure,
});
const chartsYearOutingSchema = z.object({ date: dateSchema, title: z.string() });
export const chartsYearRecapSchema = z.object({
  totals: chartsYearTotalsSchema,
  previousYearTotals: chartsYearTotalsSchema.nullable(),
  sports: z.array(chartsYearSportSchema),
  days: z.array(
    z.object({
      date: dateSchema,
      durationSeconds: z.number().nonnegative(),
      level: z.number().int().min(1).max(4),
    }),
  ),
  highlights: z.object({
    longestRun: chartsYearOutingSchema
      .extend({ distanceMeters: z.number().positive(), durationSeconds: chartsYearMeasure })
      .nullable(),
    longestOuting: chartsYearOutingSchema
      .extend({ sport: z.string(), durationSeconds: z.number().positive() })
      .nullable(),
    biggestClimb: chartsYearOutingSchema
      .extend({ elevationMeters: z.number().positive() })
      .nullable(),
    recordWeek: z
      .object({
        weekStart: dateSchema,
        durationSeconds: z.number().positive(),
        sessions: z.number().int().positive(),
      })
      .nullable(),
    longestStreak: z
      .object({ days: z.number().int().min(2), firstDay: dateSchema, lastDay: dateSchema })
      .nullable(),
  }),
  races: z.array(
    chartsRaceSchema.extend({
      result: z
        .object({
          official: z.literal(true).optional(),
          durationSeconds: chartsYearMeasure,
          distanceMeters: chartsYearMeasure,
          elevationMeters: chartsYearMeasure,
        })
        .nullable(),
    }),
  ),
});
export type ChartsYearRecapInput = z.infer<typeof chartsYearRecapInputSchema>;
export type ChartsYearRecap = z.infer<typeof chartsYearRecapSchema>;
