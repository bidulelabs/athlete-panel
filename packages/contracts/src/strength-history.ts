import { z } from 'zod';
import {
  activityProviderSchema,
  dateSchema,
  exerciseIdSchema,
  revisionSchema,
  workoutFeedbackSchema,
} from './domain';
import { exerciseEquipmentListSchema } from './equipment';
import { loadKindSchema, measureSchema, movementFields } from './strength';

const cursor = z.object({ performedDate: dateSchema, workoutId: z.uuid() }).strict();
export const strengthTargetSchema = z
  .object({
    name: z.string().trim().min(1).max(255),
    ...movementFields,
    measure: measureSchema,
    perSide: z.boolean(),
    loadKind: loadKindSchema,
    equipment: exerciseEquipmentListSchema,
  })
  .strict();
export type StrengthTarget = z.infer<typeof strengthTargetSchema>;
export const strengthHistoryQuerySchema = z
  .object({
    target: strengthTargetSchema,
    from: dateSchema.optional(),
    to: dateSchema.optional(),
    excludeWorkoutId: z.uuid().optional(),
    after: cursor.optional(),
    limit: z.number().int().min(1).max(10).optional(),
  })
  .strict()
  .refine((q) => !q.from || !q.to || q.from <= q.to, 'Choose dates in order.');
export type StrengthHistoryQuery = z.infer<typeof strengthHistoryQuerySchema>;
const measurement = z.number().nonnegative().nullable();
export const performedSetSchema = z
  .object({
    setId: z.string().min(1).max(64),
    position: z.number().int().positive(),
    reps: measurement,
    durationSeconds: measurement,
    loadKind: loadKindSchema,
    equipment: exerciseEquipmentListSchema,
    description: z.string().max(255).optional(),
    totalKg: measurement,
    assistanceKg: measurement,
  })
  .strict();
export type PerformedSet = z.infer<typeof performedSetSchema>;
export const strengthSessionSchema = cursor.extend({
  revision: revisionSchema,
  exerciseId: exerciseIdSchema,
  exerciseName: z.string().min(1).max(255),
  ...movementFields,
  source: z.enum(['manual', ...activityProviderSchema.options]),
  status: z.enum(['completed', 'partial']),
  ownerPath: z.string().startsWith('/calendar?'),
  measure: measureSchema,
  perSide: z.boolean(),
  sets: z.array(performedSetSchema).min(1).max(100),
  feedback: workoutFeedbackSchema.optional(),
  rpe: measurement.optional(),
});
export type StrengthSession = z.infer<typeof strengthSessionSchema>;
export const strengthHistoryResultSchema = z
  .object({
    target: strengthTargetSchema,
    from: dateSchema.nullable(),
    to: dateSchema,
    sessions: z.array(strengthSessionSchema).max(10),
    excluded: z.array(cursor.extend({ reason: z.string() })).max(40),
    next: cursor.nullable(),
    changes: z
      .array(
        z
          .object({
            position: z.number().int(),
            reps: z.number().nullable(),
            durationSeconds: z.number().nullable(),
            totalKg: z.number().nullable(),
          })
          .strict(),
      )
      .max(100),
  })
  .strict();
export type StrengthHistoryResult = z.infer<typeof strengthHistoryResultSchema>;
export const strengthEvidenceSchema = z
  .object({
    query: strengthHistoryQuerySchema,
    digest: z.string().length(64),
    sources: z.array(strengthSessionSchema).min(1).max(10),
  })
  .strict();
export type StrengthEvidence = z.infer<typeof strengthEvidenceSchema>;
export const agentStrengthHistorySchema = strengthHistoryResultSchema.extend({
  strengthEvidence: strengthEvidenceSchema.optional(),
});
