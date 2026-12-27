import { z } from 'zod';
import { benchmarkAttemptRefSchema } from './benchmark-attempt';
import { phaseObjectiveViewSchema } from './phase-objective';
import { outcomeEvidenceSchema, outcomeQuerySchema } from './outcome-evidence';
import { reportedSourceSchema } from './reported-feedback';

const assessment = z.enum(['met', 'progressing', 'not met', 'insufficient evidence']);
const revision = z.int().positive();
const day = z.iso.date();
const count = z.int().nonnegative();
const path = z.string().startsWith('/');
const number = z.number().nonnegative().max(1e9);
const workout = { workoutId: z.uuid(), workoutRevision: revision };
const observation = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('measurement'),
      ...workout,
      sameProtocol: z.literal(true),
      value: number,
      conditions: z.enum(['similar', 'different', 'unknown']),
    })
    .strict(),
  z.object({ kind: z.literal('assessment'), assessment }).strict(),
  z
    .object({
      kind: z.literal('excluded'),
      reason: z.enum(['Skipped', 'Partial test', 'Different protocol', 'Missing measurement']),
    })
    .strict(),
]);
// Athlete answers are separate from accepted objectives and are never agent commands.
export const objectiveReportSchema = outcomeQuerySchema.extend({
  id: z.uuid(),
  revision,
  date: day,
  observation,
});
export type ObjectiveReport = z.infer<typeof objectiveReportSchema>;
export const reportCommandSchema = objectiveReportSchema.omit({ revision: true }).extend({
  action: z.literal('objectiveReport.save'),
  expectedRevision: revision.nullable(),
});
export type ReportCommand = z.infer<typeof reportCommandSchema>;
export const outcomeAttemptSchema = z
  .object({
    date: day,
    title: z.string(),
    ownerPath: path,
    value: number.nullable(),
    exclusion: z.string().nullable(),
    coverage: z.string(),
    assessment: assessment.optional(),
    ref: benchmarkAttemptRefSchema.optional(),
    report: objectiveReportSchema.optional(),
  })
  .strict();
export type OutcomeAttempt = z.infer<typeof outcomeAttemptSchema>;
const delta = z.object({ value: z.number(), unit: z.string() }).strict().nullable();
export const outcomeSummarySchema = z.object({
  version: z.literal(1),
  title: z.string(),
  ownerPath: path,
  status: assessment,
  baseline: number.nullable(),
  baselinePath: path.nullable(),
  target: z.string(),
  unit: z.string().nullable(),
  followUp: outcomeAttemptSchema.nullable(),
  actualChange: delta,
  remaining: delta,
  comparisonPath: path.nullable(),
  limitations: z.array(z.string()),
  rule: z.string(),
  eligible: count,
  excluded: count,
});
export type OutcomeSummary = z.infer<typeof outcomeSummarySchema>;
export const trainingOutcomeSchema = outcomeSummarySchema.extend({
  row: phaseObjectiveViewSchema,
  phaseRevision: revision,
  today: day,
  timezone: z.string(),
  attempts: z.array(outcomeAttemptSchema),
  attendance: z
    .object({
      from: day,
      to: day,
      completed: count,
      planned: count,
      partial: count,
      skipped: count,
      missing: count,
    })
    .strict()
    .nullable(),
  experience: reportedSourceSchema
    .extend({
      source: z.literal('workout'),
      ownerPath: path,
      note: z.string().nullable(),
    })
    .strict()
    .nullable(),
  evidence: outcomeEvidenceSchema,
  priorDecisions: z
    .array(
      z
        .object({
          proposalId: z.uuid(),
          reassess: z.boolean(),
          differentCoverage: z.literal(true).optional(),
        })
        .strict(),
    )
    .optional(),
});
export type TrainingOutcome = z.infer<typeof trainingOutcomeSchema>;
