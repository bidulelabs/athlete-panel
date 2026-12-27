import { outcomeEvidenceSchema } from './outcome-evidence';
import { z } from 'zod';
import { benchmarkAttemptRefSchema } from './benchmark-attempt';
import { benchmarkProtocolSchema } from './benchmark';

const revision = z.number().int().positive();
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const day = z.iso.date();
const number = z.number().nonnegative().max(1e9);
const measure = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('qualitative'), check: z.string().trim().min(1).max(400) }).strict(),
  z
    .object({
      kind: z.literal('measurable'),
      unit: z.enum(['%', 's', 'W', 'reps', 'm', 'bpm', 'kg']),
      direction: z.enum(['higher', 'lower', 'range']),
      baseline: number.nullable(),
      target: number,
      upper: number.optional(),
    })
    .strict()
    .refine(
      (m) =>
        m.direction === 'range'
          ? m.upper !== undefined && m.upper >= m.target
          : m.upper === undefined,
      'Only a range has an upper limit. It must be at least the lower limit.',
    ),
]);
const citation = {
  date: day,
  title: z.string().min(1).max(300),
  ownerPath: z.string().startsWith('/').max(1024),
};
export const objectiveSourceSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('workout'),
      ...citation,
      workoutId: z.uuid(),
      revision,
      activityId: z.uuid().optional(),
      sourceRevision: digest,
      feedback: z.boolean(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('benchmark'),
      ...citation,
      ref: benchmarkAttemptRefSchema,
      protocol: benchmarkProtocolSchema,
      sport: z.string().max(100),
      value: number,
      coverage: z.string().max(240),
    })
    .strict(),
]);
export type ObjectiveSource = z.infer<typeof objectiveSourceSchema>;
export const objectiveValuesSchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    startDate: day,
    reviewFrom: day,
    reviewDate: day,
    method: z.string().trim().min(1).max(800),
    rationale: z.string().trim().max(800),
    measure,
    source: objectiveSourceSchema.nullable(),
    race: z
      .object({ eventId: z.uuid(), revision, date: day, title: z.string().max(300) })
      .strict()
      .nullable(),
  })
  .strict()
  .refine(
    (v) => v.startDate <= v.reviewFrom && v.reviewFrom <= v.reviewDate,
    'Choose a review window on or after the first day.',
  )
  .refine(
    (v) => !v.source || v.source.date <= v.reviewDate,
    'Choose evidence recorded by the review date.',
  )
  .refine(
    ({ measure: m, source: s }) =>
      s?.kind !== 'benchmark' ||
      (m.kind === 'measurable' &&
        m.baseline === s.value &&
        m.direction === s.protocol.direction &&
        m.unit === s.protocol.unit),
    'Use the measured baseline, unit and direction of the selected benchmark.',
  );
export type ObjectiveValues = z.infer<typeof objectiveValuesSchema>;
export const phaseObjectiveSchema = objectiveValuesSchema.safeExtend({
  id: z.uuid(),
  revision,
  phaseId: z.uuid(),
  phaseRevision: revision,
  status: z.enum(['active', 'retired']),
});
export type PhaseObjective = z.infer<typeof phaseObjectiveSchema>;

const base = {
  id: z.uuid(),
  phaseId: z.uuid(),
  expectedPhaseRevision: revision,
  contextDigest: digest,
};
export const objectiveCommandSchema = z.discriminatedUnion('action', [
  z
    .object({ action: z.literal('objective.create'), ...base, values: objectiveValuesSchema })
    .strict(),
  z
    .object({
      action: z.literal('objective.revise'),
      ...base,
      expectedRevision: revision,
      values: objectiveValuesSchema,
    })
    .strict(),
  z.object({ action: z.literal('objective.retire'), ...base, expectedRevision: revision }).strict(),
]);
export type ObjectiveCommand = z.infer<typeof objectiveCommandSchema>;

export const objectiveQuerySchema = z
  .object({
    phaseId: z.uuid(),
    candidate: z
      .union([
        z.object({ workoutId: z.uuid(), feedback: z.boolean() }).strict(),
        z.object({ benchmarkId: z.uuid(), attemptId: z.uuid() }).strict(),
      ])
      .optional(),
  })
  .strict();
export type ObjectiveQuery = z.infer<typeof objectiveQuerySchema>;

// Outcome review consumes this projection. A withheld or changed observation cannot establish an outcome.
export const phaseObjectiveViewSchema = z
  .object({
    objective: phaseObjectiveSchema,
    evidenceStatus: z.enum([
      'current',
      'changed',
      'withheld',
      'awaiting-measurement',
      'qualitative',
      'reported',
    ]),
    eligibility: z.string().min(1).max(600),
    delta: z.object({ value: z.number(), unit: z.string() }).strict().nullable(),
    ownerPath: z.string().startsWith('/'),
  })
  .strict();
export type PhaseObjectiveView = z.infer<typeof phaseObjectiveViewSchema>;
export const objectivePageSchema = z
  .object({
    phaseId: z.uuid(),
    phaseRevision: revision,
    phaseName: z.string(),
    today: day,
    timezone: z.string(),
    objectives: z.array(phaseObjectiveViewSchema),
    candidate: objectiveSourceSchema.optional(),
    contextDigest: digest,
  })
  .strict();
export type ObjectivePage = z.infer<typeof objectivePageSchema>;
export const objectiveContextSchema = z
  .object({
    kind: z.literal('objective'),
    outcomeEvidence: outcomeEvidenceSchema.optional(),
    digest,
  })
  .strict();
export const objectivePreviewSchema = z
  .object({
    phaseName: z.string(),
    before: phaseObjectiveViewSchema.nullable(),
    after: phaseObjectiveViewSchema,
  })
  .strict();
export type ObjectivePreview = z.infer<typeof objectivePreviewSchema>;
