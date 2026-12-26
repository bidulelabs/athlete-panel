import { z } from 'zod';
import { comparisonRowSchema } from './performance-comparison';

// Coordinate-free citation shared with section comparisons and coaching evidence.
// The ID survives a correction. Re-read whenever any revision or the selection changes.
export const benchmarkAttemptRefSchema = z
  .object({
    benchmarkId: z.uuid(),
    protocolVersion: z.number().int().positive(),
    attemptId: z.uuid(),
    sourceRevision: z.string().regex(/^[a-f0-9]{64}$/),
    workoutId: z.uuid().optional(),
    activityId: z.uuid().optional(),
    lap: z.number().int().positive().optional(),
    exerciseId: z.string().min(1).max(100).optional(),
    setId: z.string().min(1).max(64).optional(),
  })
  .strict()
  .refine(
    (r) =>
      !!(r.workoutId || r.activityId) &&
      (!r.lap || !!r.activityId) &&
      (!r.exerciseId || !!r.workoutId) &&
      (!r.setId || !!r.exerciseId),
  );
export type BenchmarkAttemptRef = z.infer<typeof benchmarkAttemptRefSchema>;

export const benchmarkAttemptSchema = z
  .object({
    ref: benchmarkAttemptRefSchema,
    date: z.iso.date(),
    ownerPath: z.string().startsWith('/').max(1024),
    source: z.string().min(1).max(100),
    coverage: z.string().max(240),
    bounds: z
      .object({
        fromSeconds: z.number().nonnegative(),
        fromMeters: z.number().nonnegative().nullable(),
        distanceMeters: z.number().nonnegative().nullable(),
      })
      .strict()
      .optional(),
    durationSeconds: z.number().nonnegative().nullable(),
    value: z.number().nonnegative().nullable(),
    unit: z.enum(['W', 's', 'reps']),
    eligible: z.boolean(),
    exclusion: z.string().min(1).max(240).nullable(),
  })
  .strict()
  .refine((a) => (a.eligible ? a.value !== null && !a.exclusion : !!a.exclusion));
export type BenchmarkAttempt = z.infer<typeof benchmarkAttemptSchema>;
export const benchmarkResultsSchema = z
  .object({
    attempts: z.array(benchmarkAttemptSchema),
    unavailable: z.number().int().positive().optional(),
    latestId: z.uuid().nullable(),
    previousId: z.uuid().nullable(),
    change: comparisonRowSchema.nullable(),
    improved: z.boolean().nullable(),
  })
  .strict();
export type BenchmarkResults = z.infer<typeof benchmarkResultsSchema>;
