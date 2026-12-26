import { z } from 'zod';
import { exerciseEquipmentListSchema } from './equipment';
import { loadKindSchema, measureSchema, movementFields } from './strength';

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
