import { intervalEvidenceSchema } from './race-intervals';
import { z } from 'zod';

export const raceReviewOutcomes = [
  'finished',
  'didNotFinish',
  'stoppedAtStation',
  'missedCutoff',
  'didNotStart',
] as const;
const rank = z.number().int().positive().nullable();
export const resultFields = {
  officialSeconds: z.number().int().positive().nullable(),
  overallRank: rank,
  overallFieldSize: rank,
  categoryRank: rank,
  categoryFieldSize: rank,
  resultsUrl: z
    .string()
    .trim()
    .max(2048)
    .url()
    .regex(/^https?:\/\//i)
    .nullable(),
  partialDistanceMeters: z.number().finite().nonnegative().nullable(),
};
export const resultPatchFields = {
  outcome: z.enum(raceReviewOutcomes).nullable(),
  ...resultFields,
};
export const raceResultCommandSchema = z
  .object({
    action: z.literal('raceResult.patch'),
    raceId: z.uuid(),
    source: z.literal('owner'),
    values: z.object(resultPatchFields).partial().strict(),
    suggestedLessons: z
      .array(
        z
          .object({
            kind: z.enum(['repeat', 'change']),
            evidence: intervalEvidenceSchema.optional(),
            text: z.string().trim().min(1).max(500),
          })
          .strict(),
      )
      .min(1)
      .max(20)
      .optional(),
  })
  .strict()
  .refine(
    (c) => Object.keys(c.values).length > 0 || !!c.suggestedLessons,
    'Supply a result change or a lesson suggestion.',
  );
export type RaceResultCommand = z.infer<typeof raceResultCommandSchema>;

export const resultSummarySchema = z
  .object({
    ...resultPatchFields,
    snapshot: z.enum(['beforeStart', 'afterStart', 'unknown']).nullable(),
    forecastSeconds: z.number().nonnegative().nullable(),
    watch: z
      .object({
        startedAt: z.string(),
        durationSeconds: z.number().nullable(),
        distanceMeters: z.number().nullable(),
        ascentMeters: z.number().nullable(),
        averageHeartRate: z.number().nullable(),
        paceSecondsPerKm: z.number().nullable(),
        differenceSeconds: z.number().nullable(),
      })
      .strict()
      .optional(),
    contextDigest: z.string().length(64).optional(),
  })
  .strict();
export type RaceResultSummary = z.infer<typeof resultSummarySchema>;
