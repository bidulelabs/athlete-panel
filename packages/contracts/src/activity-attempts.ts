import { z } from 'zod';
import { activityComparisonQuerySchema } from './activity-comparison';

// Projection produced only after the benchmark owner resolves its own attempt
// references, permissions, protocol revision and eligibility. No public read
// operation accepts an assertion of protocol membership.
export const resolvedActivityAttemptsSchema = z
  .object({
    protocolRevision: z.string().min(1).max(100),
    query: activityComparisonQuerySchema,
  })
  .strict()
  .refine((v) => !v.query.window, 'Use the exact measured protocol bounds.');
export type ResolvedActivityAttempts = z.infer<typeof resolvedActivityAttemptsSchema>;
