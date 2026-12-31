import { z } from 'zod';

const digest = z.string().regex(/^[0-9a-f]{64}$/);
const seconds = z.number().nonnegative();
const window = z
  .object({ from: seconds.max(10000000), to: seconds.max(10000000) })
  .strict()
  .refine((w) => w.to > w.from);
const streams = z
  .array(z.enum(['heartRate', 'gps']))
  .min(1)
  .max(2)
  .refine((v) => new Set(v).size === v.length);
const cursor = z.object({ offset: z.int().positive(), stamp: digest }).strict();
export const samplePageSize = 2000;
export const activitySamplesQuerySchema = z
  .object({
    id: z.uuid(),
    revision: digest,
    streams,
    window: window.optional(),
    after: cursor.optional(),
  })
  .strict();
export type ActivitySamplesQuery = z.infer<typeof activitySamplesQuerySchema>;

const heart = z
  .object({ elapsedSeconds: z.number(), bpm: z.number().positive().nullable() })
  .strict();
const point = z
  .object({
    elapsedSeconds: z.number().nullable(),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    elevationMeters: z.number().nullable(),
    newSegment: z.boolean(),
  })
  .strict();
export type HeartReading = z.infer<typeof heart>;
export type ActivityGpsPoint = z.infer<typeof point>;

const interval = z
  .object({
    from: seconds,
    to: seconds,
    heartRate: z
      .object({
        coveredSeconds: seconds,
        averageBpm: z.number().positive().nullable(),
        observedSeconds: z.int().nonnegative().optional(),
        observedAverageBpm: z.number().positive().nullable().optional(),
      })
      .strict()
      .optional(),
    gps: z
      .object({ coveredSeconds: seconds, distanceMeters: seconds.nullable() })
      .strict()
      .optional(),
  })
  .strict();
export const activitySamplesResultSchema = z
  .object({
    id: z.uuid(),
    revision: digest,
    stamp: digest,
    provider: z.string(),
    sport: z.string(),
    date: z.iso.date(),
    startedAt: z.iso.datetime(),
    elapsedSeconds: seconds.nullable(),
    durationSeconds: seconds.nullable(),
    heartRate: z
      .object({
        source: z.enum(['apple-health', 'recording-grid']).nullable(),
        sampleSeconds: seconds.positive().nullable(),
        total: z.int().nonnegative(),
        readings: z.array(heart).max(samplePageSize),
        aggregation: z.literal('mean-per-second').optional(),
        secondMeans: z.array(heart).max(samplePageSize).optional(),
      })
      .strict()
      .optional(),
    gps: z
      .object({
        source: z.literal('gpx').nullable(),
        total: z.int().nonnegative(),
        points: z.array(point).max(samplePageSize),
      })
      .strict()
      .optional(),
    summary: z
      .object({
        whole: interval,
        firstHalf: interval,
        secondHalf: interval,
        observedHeartRateChangePercent: z.number().nullable().optional(),
        heartRateChangePercent: z.number().nullable().optional(),
      })
      .strict()
      .optional(),
    next: cursor.nullable(),
  })
  .strict();
export type ActivitySamplesResult = z.infer<typeof activitySamplesResultSchema>;
