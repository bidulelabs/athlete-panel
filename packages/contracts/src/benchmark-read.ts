import { outcomeEvidenceSchema } from './outcome-evidence';
import { activityComparisonEvidenceSchema } from './activity-comparison';
import { z } from 'zod';
import { benchmarkDefinitionSchema } from './benchmark';
import { benchmarkResultsSchema } from './benchmark-attempt';
export const benchmarkEffortSchema = z
  .object({
    lap: z.number().int().positive().nullable(),
    fromSeconds: z.number().nonnegative(),
    fromMeters: z.number().nonnegative().nullable(),
    durationSeconds: z.number().nonnegative().nullable(),
    distanceMeters: z.number().nonnegative().nullable(),
    averagePowerWatts: z.number().nonnegative().nullable(),
  })
  .strict();
export type BenchmarkEffort = z.infer<typeof benchmarkEffortSchema>;
export const benchmarkPageSchema = z
  .object({
    definitions: z.array(benchmarkDefinitionSchema),
    results: benchmarkResultsSchema.optional(),
    source: z
      .object({
        revision: z.string().length(64),
        date: z.iso.date(),
        sport: z.string(),
        workoutId: z.uuid().optional(),
        activityId: z.uuid().optional(),
        efforts: z.array(benchmarkEffortSchema),
      })
      .strict()
      .optional(),
    contextDigest: z.string().length(64),
  })
  .strict();
export type BenchmarkPage = z.infer<typeof benchmarkPageSchema>;
export const benchmarkPreviewSchema = z
  .object({
    before: benchmarkResultsSchema.optional(),
    after: benchmarkResultsSchema.optional(),
  })
  .strict();
export const benchmarkContextSchema = z
  .object({
    kind: z.literal('benchmark'),
    outcomeEvidence: outcomeEvidenceSchema.optional(),
    digest: z.string().length(64),
    activityEvidence: activityComparisonEvidenceSchema.optional(),
  })
  .strict();
