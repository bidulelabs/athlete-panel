import { z } from 'zod';

export type EquipmentDefinition = { id: string; name: string; category: string; weighted: boolean };

const groups = {
  'Free weights': {
    dumbbells: 'Dumbbells',
    kettlebells: 'Kettlebells',
    barbell: 'Barbell',
    plates: 'Weight plates',
  },
  'Street workout': {
    pullUpBar: 'Pull-up bar',
    parallelBars: 'Parallel bars',
    rings: 'Gymnastic rings',
    parallettes: 'Parallettes',
  },
  Resistance: {
    bands: 'Resistance bands',
    longBands: 'Long bands',
    miniBands: 'Mini bands',
    straps: 'Suspension straps',
  },
  Supports: { bench: 'Bench', box: 'Box', step: 'Step', mat: 'Mat' },
  'Added weight': { vest: 'Weighted vest', sandbag: 'Sandbag', medicineBall: 'Medicine ball' },
  Machines: {
    legPress: 'Leg press',
    cable: 'Cable machine',
    smith: 'Smith machine',
    legCurl: 'Leg curl',
    legExtension: 'Leg extension',
  },
  Bodyweight: { bodyweight: 'Bodyweight' },
};
export const equipmentCatalogue: EquipmentDefinition[] = Object.entries(groups).flatMap(
  ([category, items]) =>
    Object.entries(items).map(([id, name]) => ({
      id,
      name,
      category,
      weighted: ['Free weights', 'Added weight', 'Machines'].includes(category),
    })),
);
export const equipmentIdSchema = z.union([z.enum(equipmentCatalogue.map((d) => d.id)), z.uuid()]);
const name = z.string().trim().min(1).max(80);
const preference = z.enum(['neutral', 'preferred', 'avoid']);
export type EquipmentPreference = z.infer<typeof preference>;
export const equipmentQuantitySchema = z.number().int().positive().max(1000);
const kg = z.number().positive().max(10000);
const fixed = z.object({ weightKg: kg, quantity: equipmentQuantitySchema.optional() }).strict();
const item = { equipmentId: equipmentIdSchema, preference: preference.optional() };
const quantity = equipmentQuantitySchema.optional();
const distinct = (ids: string[]) => ids.length === new Set(ids).size;
export const equipmentInventoryItemSchema = z
  .discriminatedUnion('type', [
    z.object({ ...item, type: z.literal('available'), quantity }).strict(),
    z
      .object({ ...item, type: z.literal('fixed'), weights: z.array(fixed).min(1).max(100) })
      .strict(),
    z
      .object({
        ...item,
        type: z.literal('adjustable'),
        quantity,
        minKg: kg,
        maxKg: kg,
        stepKg: kg.optional(),
      })
      .strict(),
  ])
  .superRefine((entry, ctx) => {
    if (entry.equipmentId === 'bodyweight')
      ctx.addIssue({ code: 'custom', message: 'Bodyweight is always available.' });
    if (entry.type === 'fixed' && !distinct(entry.weights.map((v) => String(v.weightKg))))
      ctx.addIssue({ code: 'custom', message: 'Use the quantity for identical weights.' });
    if (entry.type === 'adjustable' && entry.minKg > entry.maxKg)
      ctx.addIssue({ code: 'custom', message: 'Maximum weight must be at least the minimum.' });
  });
export type EquipmentInventoryItem = z.infer<typeof equipmentInventoryItemSchema>;
export const trainingLocationSchema = z
  .object({
    id: z.uuid(),
    name,
    mode: z.enum(['partial', 'complete', 'bodyweight']),
    archived: z.boolean().optional(),
    items: z.array(equipmentInventoryItemSchema).max(100),
  })
  .strict()
  .refine(
    (l) => distinct(l.items.map((i) => i.equipmentId)),
    'Add each equipment type only once per location.',
  );
export type TrainingLocation = z.infer<typeof trainingLocationSchema>;
const custom = z.object({ id: z.uuid(), name, weighted: z.boolean() }).strict();
export const equipmentPreferencesSchema = z
  .object({
    defaultLocationId: z.uuid().nullable(),
    locations: z.array(trainingLocationSchema).max(50),
    custom: z.array(custom).max(75),
    preferences: z.record(equipmentIdSchema, preference),
  })
  .strict()
  .superRefine((value, ctx) => {
    const issue = (message: string) => ctx.addIssue({ code: 'custom', message });
    const all = equipmentDefinitions(value);
    if (!distinct(all.map((d) => d.id)) || !distinct(all.map((d) => d.name.toLowerCase())))
      issue('Choose a different equipment name or ID.');
    if (
      !distinct(value.locations.map((l) => l.id)) ||
      !distinct(value.locations.filter((l) => !l.archived).map((l) => l.name.toLowerCase()))
    )
      issue('Choose a different location name or ID.');
    if (
      value.defaultLocationId &&
      !value.locations.some((l) => !l.archived && l.id === value.defaultLocationId)
    )
      issue('Select an active default location or clear it.');
    const known = new Map(all.map((d) => [d.id, d]));
    if (Object.keys(value.preferences).some((id) => !known.has(id)))
      issue('Unknown equipment preference.');
    for (const l of value.locations)
      for (const i of l.items) {
        const definition = known.get(i.equipmentId);
        if (!definition || (!definition.weighted && i.type !== 'available'))
          issue('Check equipment and weight types at ' + l.name + '.');
      }
  });
export type EquipmentPreferences = z.infer<typeof equipmentPreferencesSchema>;
export const emptyEquipmentPreferences: EquipmentPreferences = {
  defaultLocationId: null,
  locations: [],
  preferences: {},
  custom: [],
};
export function equipmentDefinitions(
  value: { custom: z.infer<typeof custom>[] } = { custom: [] },
): EquipmentDefinition[] {
  return [...equipmentCatalogue, ...value.custom.map((d) => ({ ...d, category: 'Custom' }))];
}
export function equipmentPreference(
  id: string,
  settings?: EquipmentPreferences,
  location?: TrainingLocation,
): EquipmentPreference {
  return (
    location?.items.find((i) => i.equipmentId === id)?.preference ??
    settings?.preferences[id] ??
    'neutral'
  );
}
