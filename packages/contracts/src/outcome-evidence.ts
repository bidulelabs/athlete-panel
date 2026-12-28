import { z } from 'zod';

const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const outcomeQuerySchema = z
  .object({
    version: z.literal(1),
    phaseId: z.uuid(),
    objectiveId: z.uuid(),
    objectiveRevision: z.int().positive(),
  })
  .strict();
export type OutcomeQuery = z.infer<typeof outcomeQuerySchema>;

// Only compare source fingerprints over the same coverage. Replay also binds the grant.
export const outcomeEvidenceSchema = z
  .object({
    query: outcomeQuerySchema,
    basisDigest: digest,
    // Older decisions have no coverage fingerprint. Current reads and replay always bind it.
    coverageDigest: digest.optional(),
    digest,
  })
  .strict();
export type OutcomeEvidence = z.infer<typeof outcomeEvidenceSchema>;
