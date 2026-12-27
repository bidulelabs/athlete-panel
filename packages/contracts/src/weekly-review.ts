import { multisportLoadSchema } from './multisport';
import { outcomeSummarySchema } from './training-outcome';
import { outcomeEvidenceSchema } from './outcome-evidence';
import { z } from 'zod';
import { dateSchema, workoutStepSchema, scheduleSchema, periodRoles } from './domain';
import { historyMeasureSchema } from './history';
import { limitationCountsSchema } from './reported-feedback';

const anchor = dateSchema.refine((d) => d >= '0001-01-07' && d <= '9999-12-11');
// Copy these fields from a scoped objectives read, never from a proposed change.
const objectiveRef = z
  .object({
    phaseId: z.uuid(),
    phaseRevision: z.int().positive(),
    objectiveId: z.uuid(),
    objectiveRevision: z.int().positive(),
    sourceRevision: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .nullable(),
    contextDigest: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
export const weeklyReviewQuerySchema = z
  .object({
    multisport: z
      .literal(true)
      .optional()
      .describe(
        'Include sport load for this period and the same weekdays one week earlier when shared.',
      ),
    objective: objectiveRef.optional(),
    outcomeEvidence: outcomeEvidenceSchema.optional(),
    week: z.union([z.enum(['last', 'current']), anchor]),
    planningWeek: z.union([z.enum(['current', 'next']), anchor]).optional(),
  })
  .strict();
export type WeeklyReviewQuery = z.infer<typeof weeklyReviewQuerySchema>;

// The citation is a replay key. It contains neither private notes nor a stored review.
export const weeklyEvidenceSchema = z
  .object({
    query: weeklyReviewQuerySchema.required({ planningWeek: true }),
    digest: z.string().length(64),
  })
  .strict();
export type WeeklyEvidence = z.infer<typeof weeklyEvidenceSchema>;
const range = z.object({
  weekStart: dateSchema,
  weekEnd: dateSchema,
  from: dateSchema,
  to: dateSchema,
  partial: z.boolean(),
});
const count = z.int().nonnegative();
const volume = z.object({
  sessions: count,
  durationSeconds: historyMeasureSchema,
  distanceMeters: historyMeasureSchema,
  elevationMeters: historyMeasureSchema,
});
const volumes = {
  planned: volume.nullable().describe('Null without training history.'),
  actual: volume.describe('Shared recordings and/or non-skipped manual completions only.'),
};
const session = z.object({
  id: z.string(),
  revision: count.nullable(),
  title: z.string().nullable(),
  date: dateSchema,
  sport: z.string().nullable(),
  durationSeconds: z.number().nullable(),
  distanceMeters: z.number().nullable(),
  ownerPath: z.string(),
});
const prescription = session.extend({
  status: z.string(),
  performedDate: dateSchema.nullable(),
});
export const weeklyBasisSchema = range.extend({
  outcome: outcomeSummarySchema.optional(),
  objective: objectiveRef
    .omit({ contextDigest: true })
    .extend({
      title: z.string(),
      startDate: dateSchema,
      reviewFrom: dateSchema,
      reviewDate: dateSchema,
      ownerPath: z.string().startsWith('/plans?'),
      evidenceStatus: z.enum(['reported', 'current', 'awaiting-measurement', 'qualitative']),
    })
    .optional(),
  inProgress: z.boolean(),
  training: z.boolean(),
  activities: z.boolean(),
  ...volumes,
  skipped: count.nullable(),
  partialSessions: count.nullable(),
  daysWithoutRecords: z.array(dateSchema),
  possibleDuplicateWorkoutIds: z.array(z.string()),
  calendarPath: z.string(),
  chartsPath: z.literal('/charts').optional(),
});
export type WeeklyBasis = z.infer<typeof weeklyBasisSchema>;
const target = z.object({ min: z.number(), max: z.number() }).nullable();
export const weeklyReviewSchema = z.object({
  weekStartsOn: z.union([z.literal(0), z.literal(1)]),
  basis: weeklyBasisSchema,
  multisport: multisportLoadSchema.optional(),
  sports: z.array(
    z.object({
      sport: z.string(),
      sportResolution: z.enum(['resolved', 'unresolved']),
      ...volumes,
    }),
  ),
  plannedSessions: z.array(prescription).optional(),
  restDates: z.array(dateSchema).optional(),
  recordedSessions: z.array(
    session.extend({
      source: z.enum(['activity', 'manual']),
      scheduledDate: dateSchema.nullable().optional(),
      workoutId: z.string().nullable().optional(),
      status: z.string().optional(),
    }),
  ),
  limitations: limitationCountsSchema.optional(),
  planning: range
    .extend({
      phases: z.array(
        z.object({
          id: z.uuid(),
          revision: count,
          name: z.string(),
          role: z.enum(periodRoles),
          focus: z.string(),
          from: dateSchema,
          to: dateSchema,
          targets: z
            .object({
              weeklyDurationSeconds: target,
              weeklyDistanceMeters: target,
              weeklyElevationGainMeters: target,
            })
            .nullable(),
        }),
      ),
      sessions: z.array(prescription.omit({ performedDate: true })),
      events: z.array(
        z.object({
          id: z.string(),
          revision: count.nullable(),
          date: dateSchema,
          title: z.string().nullable(),
          kind: z.string().nullable(),
        }),
      ),
      overlaps: z.array(
        z.object({ workoutId: z.string(), proposalId: z.uuid(), ownerPath: z.string() }),
      ),
    })
    .optional(),
  weeklyEvidence: weeklyEvidenceSchema.optional(),
});
export type WeeklyReview = z.infer<typeof weeklyReviewSchema>;

const prescriptionEdit = z.object({
  sport: z.string().nullable(),
  sportSubgroup: z.string().nullable(),
  date: dateSchema,
  title: z.string(),
  durationSeconds: z.number().nullable(),
  distanceMeters: z.number().nullable(),
  plannedElevationGainMeters: z.number().nullish(),
  schedule: scheduleSchema,
  steps: z.array(workoutStepSchema).optional(),
});
export const weeklyPreviewSchema = range.extend({
  changes: z.array(z.object({ id: z.string(), before: prescriptionEdit, after: prescriptionEdit })),
  now: volume,
  afterProposal: volume,
  sports: z.array(
    z.object({
      sport: z.string(),
      sportSubgroup: z.string().nullable().optional(),
      now: volume,
      afterProposal: volume,
    }),
  ),
});
