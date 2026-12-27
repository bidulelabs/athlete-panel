import { z } from 'zod';

export const raceProposalKindSchema = z.enum([
  'raceFeedback',
  'raceResult',
  'raceLessons',
  'raceLink',
  'racePlan',
  'pastRace',
]);
export type RaceProposalKind = z.infer<typeof raceProposalKindSchema>;
export const raceProposalStateSchema = z.enum([
  'pending',
  'applied',
  'rejected',
  'expired',
  'superseded',
  'undone',
]);
export const raceProposalsQuerySchema = z
  .object({
    raceId: z.uuid().optional(),
    draftRef: z.uuid().optional(),
    proposalId: z.uuid().optional(),
    kind: raceProposalKindSchema.optional(),
    status: raceProposalStateSchema.optional(),
    before: z.uuid().optional(),
    limit: z.int().min(1).max(50).optional(),
  })
  .strict();
export type RaceProposalsQuery = z.infer<typeof raceProposalsQuerySchema>;

// A proposal can cover several races. Identifiers, summaries of private changes and
// evidence are never interpolated into the predefined next-step codes.
export const raceProposalStatusSchema = z
  .object({
    proposalId: z.uuid(),
    status: raceProposalStateSchema,
    updatedAt: z.iso.datetime(),
    expiresAt: z.iso.datetime(),
    evidence: z.enum(['current', 'changed', 'stale']).optional(),
    nextStep: z.enum([
      'review',
      'reviewChanges',
      'refresh',
      'readSaved',
      'askOwner',
      'readReplacement',
      'checkUndo',
    ]),
    ownerPath: z
      .string()
      .regex(/^\/agent\?proposal=[a-f0-9-]{36}$/)
      .optional(),
    targets: z
      .array(
        z
          .object({
            kind: raceProposalKindSchema,
            raceId: z.uuid().optional(),
            draftRef: z.uuid().optional(),
          })
          .strict(),
      )
      .min(1),
  })
  .strict();
export type RaceProposalStatus = z.infer<typeof raceProposalStatusSchema>;
export type RaceProposalTarget = RaceProposalStatus['targets'][number];
export const raceProposalsPageSchema = z
  .object({
    items: z.array(raceProposalStatusSchema).max(50),
    nextBefore: z.uuid().nullable(),
  })
  .strict();
export const raceProposalHintSchema = raceProposalStatusSchema
  .omit({ targets: true })
  .extend({ kind: raceProposalKindSchema });
export type RaceProposalHint = z.infer<typeof raceProposalHintSchema>;
export const ownerPendingRaceSchema = z
  .object({
    raceId: z.uuid(),
    proposalId: z.uuid(),
    kind: raceProposalKindSchema.or(z.literal('rehearsal')),
  })
  .strict();
export type OwnerPendingRace = z.infer<typeof ownerPendingRaceSchema>;
export const raceProposalLabels: Record<RaceProposalKind | 'rehearsal', string> = {
  rehearsal: 'Fueling rehearsal',
  raceLink: 'Recording',
  raceFeedback: 'Feedback',
  raceResult: 'Result',
  raceLessons: 'Lessons',
  racePlan: 'Race plan',
  pastRace: 'Past race',
};
