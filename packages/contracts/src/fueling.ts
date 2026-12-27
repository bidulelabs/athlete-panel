import { z } from 'zod';
import { effortConditionsSchema } from './effort-conditions';
import { limitersSchema } from './reported-feedback';
import { activityComparisonResultSchema } from './activity-comparison';

const quantity = z.number().nonnegative().nullable();
const line = z
  .object({
    productName: z.string(),
    carbohydrateGrams: quantity,
    fluidMillilitres: quantity,
    sodiumMilligrams: quantity.optional(),
    plannedServings: quantity,
    takenServings: quantity,
    unplanned: z.literal(true).optional(),
  })
  .strict();
const amount = z
  .object({
    unit: z.enum(['g', 'ml', 'mg']),
    hourlyUnit: z.enum(['g/h', 'ml/h', 'mg/h']),
    total: quantity,
    perHour: quantity,
    knownSubtotal: quantity,
    coverage: z.enum(['complete', 'partial', 'unknown']),
  })
  .strict();
const totals = z.object({ carbohydrate: amount, fluid: amount, sodium: amount }).strict();
export const fuelingQuerySchema = z
  .object({
    raceId: z.uuid(),
    focusId: z
      .uuid()
      .optional()
      .describe('Rehearsal or review ID. Defaults to the latest shared rehearsal.'),
    temperature: z
      .enum(['warm', 'mild'])
      .optional()
      .describe('Whole-effort air estimate or report, warm from 20 °C.'),
    trial: z
      .object({
        productId: z.uuid(),
        servings: z.number().positive().max(100).multipleOf(0.5),
        waterMillilitres: z.int().min(0).max(20000),
        durationSeconds: z.int().positive().max(86400),
      })
      .strict()
      .optional(),
  })
  .strict();
export type FuelingQuery = z.infer<typeof fuelingQuerySchema>;
export const fuelingEvidenceSchema = z
  .object({
    query: fuelingQuerySchema,
    digest: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
export type FuelingEvidence = z.infer<typeof fuelingEvidenceSchema>;
export const fuelingSessionSchema = z
  .object({
    source: z.enum(['rehearsal', 'review']),
    id: z.uuid(),
    revision: z.int().positive(),
    parentId: z.uuid(),
    parentRevision: z.int().positive(),
    date: z.iso.date(),
    title: z.string(),
    sport: z.string(),
    terrain: z.string().nullable(),
    durationSeconds: quantity,
    timeSource: z.enum(['completion', 'review clocks', 'official', 'recording']).nullable(),
    items: z.array(line),
    waterMillilitres: quantity,
    plannedSeconds: quantity,
    planned: totals.nullable(),
    reported: totals.nullable(),
    feedback: z
      .object({
        stomach: z.enum(['comfortable', 'mild', 'poor']).nullable(),
        limiters: limitersSchema.nullable(),
        effort: quantity,
        scale: z.enum(['1–10', '0–10']),
      })
      .strict()
      .optional(),
    lesson: z.string().optional(),
    conditionNote: z.string().optional(),
    conditions: effortConditionsSchema.optional(),
    temperature: z.enum(['warm', 'mild']).optional(),
    excluded: z.string().nullable(),
  })
  .strict();
export type FuelingSession = z.infer<typeof fuelingSessionSchema>;
export const fuelingReviewSchema = z
  .object({
    raceId: z.uuid(),
    focusId: z.uuid().nullable(),
    sessions: z.array(fuelingSessionSchema),
    included: z.int().nonnegative(),
    excluded: z.int().nonnegative(),
    limitations: z.array(z.string()),
    observation: z.string(),
    performance: activityComparisonResultSchema.optional(),
    trial: z
      .object({ instruction: z.string(), intake: totals, status: z.literal('untested') })
      .strict()
      .optional(),
    fuelingEvidence: fuelingEvidenceSchema,
  })
  .strict();
export type FuelingReview = z.infer<typeof fuelingReviewSchema>;
