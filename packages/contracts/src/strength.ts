import { z } from 'zod';
import { exerciseEquipmentListSchema, totalEquipmentWeight } from './equipment';

export const movementFields = {
  movementId: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .describe(
      'Stable movement key across workouts. Without a key only the exact normalized name matches.',
    ),
  variant: z.string().trim().min(1).max(100).optional(),
};
export const measureSchema = z.enum(['reps', 'hold']);
export const loadKindSchema = z.enum(['external', 'bodyweight', 'assisted', 'unknown']);
export const performedSetDetailSchema = z
  .object({
    id: z
      .uuid()
      .describe('Stable set ID within this workout exercise. Keep it when correcting a set.'),
    durationSeconds: z
      .number()
      .positive()
      .max(86400)
      .nullable()
      .optional()
      .describe('Performed hold in seconds. Null means unknown.'),
    loadKind: loadKindSchema,
    equipment: exerciseEquipmentListSchema.optional(),
    weightKg: z
      .number()
      .positive()
      .max(10000000)
      .optional()
      .describe('External total in kg when not derivable from individual items.'),
    assistanceKg: z
      .number()
      .positive()
      .max(10000)
      .optional()
      .describe('Reported assistance in kilograms, kept separate from external load.'),
    description: z.string().trim().min(1).max(255).optional(),
  })
  .strict()
  .refine((d) => {
    const total = totalEquipmentWeight(d.equipment);
    if (d.loadKind !== 'assisted' && d.assistanceKg !== undefined) return false;
    if (d.loadKind !== 'external')
      return d.weightKg === undefined && !d.equipment?.some((e) => e.unitWeightKg != null);
    if (d.equipment?.some((e) => e.equipmentId === 'bodyweight')) return false;
    return total == null || d.weightKg == null || Math.abs(d.weightKg - total) < 0.00001;
  }, 'Use one load type. The total must agree with the item weights. Keep assistance separate.');
export type PerformedSetDetail = z.infer<typeof performedSetDetailSchema>;
