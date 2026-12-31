import { z } from 'zod';
import { dateSchema, heartRateZoneBoundsSchema, timestampSchema } from './domain';

export const appleHealthCopyActor = 'apple-health-copy';
export const appleHealthRestoreActor = 'apple-health-restore';

export const appleRecordingSourceSchema = z
  .string()
  .trim()
  .min(1)
  .max(255)
  .refine((value) => !value.includes('\u0000') && !/[\uD800-\uDFFF]/u.test(value));

export const appleHealthConnectionSchema = z
  .object({
    uploadUrl: z.url().nullable(),
    connected: z.boolean(),
    testedAt: timestampSchema.nullable(),
    lastUploadAt: timestampSchema.nullable(),
  })
  .strict();

export type AppleHealthConnection = z.infer<typeof appleHealthConnectionSchema>;

export const appleHealthStatusSchema = appleHealthConnectionSchema
  .extend({
    recordsHistoryVersion: z.string().regex(/^\d+$/),
    importedFrom: dateSchema.nullable(),
    importedTo: dateSchema.nullable(),
    sources: z.array(z.object({ name: appleRecordingSourceSchema, excluded: z.boolean() })),
    heartRateReviews: z
      .array(
        z
          .object({
            activityId: z.uuid(),
            startedAt: timestampSchema,
            expiresAt: timestampSchema,
          })
          .strict(),
      )
      .max(10)
      .optional(),
    unresolvedIssues: z.object({
      count: z.number().int().nonnegative(),
      messages: z.array(z.string().max(400)).max(10),
    }),
    lastBatch: z
      .object({
        imported: z.number().int().nonnegative(),
        removed: z.number().int().nonnegative(),
        excluded: z.number().int().nonnegative(),
        issues: z.array(z.string().max(400)).max(10),
        issueCount: z.number().int().nonnegative(),
      })
      .nullable(),
    error: z.string().max(400).nullable(),
  })
  .strict();

export type AppleHealthStatus = z.infer<typeof appleHealthStatusSchema>;

const zoneSport = z.enum(['running', 'cycling']);
export const appleHeartRateZonesSchema = z.discriminatedUnion('status', [
  z
    .object({
      status: z.literal('ready'),
      sport: zoneSport,
      upperBoundsBpm: heartRateZoneBoundsSchema.min(1),
      secondsByZone: z.array(z.number().nonnegative()).min(2).max(7),
      elapsedSeconds: z.number().positive(),
    })
    .strict()
    .refine(
      ({ upperBoundsBpm, secondsByZone }) => secondsByZone.length === upperBoundsBpm.length + 1,
    ),
  z.object({ status: z.literal('needs-zones'), sport: zoneSport }).strict(),
  z.object({ status: z.literal('unavailable') }).strict(),
]);

export type AppleHeartRateZones = z.infer<typeof appleHeartRateZonesSchema>;

export const heartReviewStamp = z.string().regex(/^[0-9a-f]{64}$/);
const heartChoice = z
  .object({
    status: z.enum(['pending', 'reviewed', 'automatic']),
    writer: appleRecordingSourceSchema,
    count: z.int().positive(),
    otherSources: z
      .array(z.object({ writer: appleRecordingSourceSchema, count: z.int().positive() }).strict())
      .max(9),
    coverage: z.number().min(0).max(1),
    perSecond: z.boolean(),
    expiresAt: timestampSchema.nullable(),
    stamp: heartReviewStamp,
  })
  .strict();
export const appleHeartReviewSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('unavailable') }).strict(),
  z.object({ status: z.literal('attached'), count: z.int().positive() }).strict(),
  heartChoice,
  z
    .object({
      status: z.literal('ambiguous'),
      choices: z
        .array(heartChoice.extend({ status: z.literal('pending') }))
        .min(2)
        .max(10),
      expiresAt: timestampSchema,
    })
    .strict(),
  z
    .object({
      status: z.literal('blocked'),
      reason: z.enum(['multiple', 'quality', 'overlap']),
      expiresAt: timestampSchema.nullable(),
    })
    .strict(),
]);
export type AppleHeartReview = z.infer<typeof appleHeartReviewSchema>;
