import { z } from 'zod';
import { dateSchema, idSchema } from './domain';
import { historyMeasureSchema } from './history';

export const chartsMaxWeeks = 53;
export const chartsUsualRangeLookbackNights = 60;
export const chartsTemplates = [
  'volume-and-climbing',
  'resting-heart-rate-hrv',
  'estimated-training-load',
  'weekly-heart-rate-zones',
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
  trainingLoadSessions: z.array(chartsLoadSessionSchema),
  heartRateZoneWeeks: z.array(chartsHeartRateZoneWeekSchema).nullable(),
});
export type ChartsSummaryInput = z.infer<typeof chartsSummaryInputSchema>;
export type ChartsSummary = z.infer<typeof chartsSummarySchema>;
export type ChartsNight = z.infer<typeof chartsNightSchema>;
export type ChartsLoadSession = z.infer<typeof chartsLoadSessionSchema>;
