import { z } from 'zod';

const digest = z.string().regex(/^[0-9a-f]{64}$/);
export const conditionTargetSchema = z
  .object({
    kind: z.enum(['activity', 'workout', 'race']),
    id: z.uuid(),
  })
  .strict();
export type ConditionTarget = z.infer<typeof conditionTargetSchema>;
export const conditionGrantSchema = z
  .object({ read: z.literal(true), propose: z.boolean() })
  .strict();
export function describeConditions(g: z.infer<typeof conditionGrantSchema>) {
  return (
    'Effort conditions · Reports, device temperatures and air estimates on shared efforts. ' +
    (g.propose ? 'Can propose athlete reports and corrections.' : 'Read only.') +
    ' No location sharing or lookup.'
  );
}
const unit = z.enum(['C', 'F']);
export const temperatureSchema = z
  .object({ value: z.number(), unit })
  .strict()
  .refine(
    (t) => (t.unit === 'C' ? t.value >= -100 && t.value <= 100 : t.value >= -148 && t.value <= 212),
    'Check the temperature and unit.',
  );
export type Temperature = z.infer<typeof temperatureSchema>;
const offset = z
  .number()
  .nonnegative()
  .max(30 * 86400);
export const conditionCoverageSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('unknown') }).strict(),
  z.object({ kind: z.literal('effort') }).strict(),
  z.object({ kind: z.literal('point'), fromSeconds: offset }).strict(),
  z
    .object({ kind: z.literal('interval'), fromSeconds: offset, toSeconds: offset })
    .strict()
    .refine((c) => c.toSeconds > c.fromSeconds, 'End after the start.'),
]);
export const surfaceSchema = z.enum([
  'Dry road',
  'Wet road',
  'Dry trail',
  'Wet trail',
  'Mud',
  'Snow',
  'Ice',
  'Sand',
  'Mixed',
  'Indoor',
]);
export const conditionValuesSchema = z
  .object({
    temperature: temperatureSchema.optional(),
    humidityPercent: z.number().min(0).max(100).optional(),
    wind: z
      .object({
        speed: z.number().min(0).max(500),
        unit: z.enum(['km/h', 'mph', 'm/s']),
        direction: z.enum(['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']).optional(),
      })
      .strict()
      .optional(),
    surface: surfaceSchema.optional(),
    coverage: conditionCoverageSchema,
  })
  .strict()
  .refine(
    (c) => !!(c.temperature || c.wind || c.surface || c.humidityPercent !== undefined),
    'Enter at least one observation.',
  );
export type ConditionValues = z.infer<typeof conditionValuesSchema>;
export const conditionRecordSchema = z
  .object({
    id: z.uuid(),
    revision: z.int().positive(),
    target: conditionTargetSchema,
    // Older entries predate clock attribution. Never infer a historical
    // race permission from the kind of record holding the observation.
    clockSource: z
      .object({ kind: z.enum(['race', 'activity']), id: z.uuid() })
      .strict()
      .optional(),
    date: z.iso.date(),
    source: z.enum(['report', 'station', 'grid']),
    values: conditionValuesSchema,
    startedAt: z.iso.datetime({ offset: true }).nullable(),
  })
  .strict();
export type ConditionRecord = z.infer<typeof conditionRecordSchema>;
export const conditionCommandSchema = z
  .object({
    action: z.literal('conditions.report'),
    target: conditionTargetSchema,
    values: conditionValuesSchema.nullable(),
  })
  .strict();
export type ConditionCommand = z.infer<typeof conditionCommandSchema>;
export const conditionSaveSchema = z
  .object({
    target: conditionTargetSchema,
    source: conditionRecordSchema.shape.source,
    values: conditionValuesSchema.nullable(),
    contextDigest: digest,
    idempotencyKey: z.uuid(),
  })
  .strict();
export const conditionContextSchema = z.object({ kind: z.literal('conditions'), digest }).strict();
const gap = z.object({ fromSeconds: offset, toSeconds: offset }).strict();
export const conditionContrastSchema = z
  .object({
    source: z.enum(['ambient', 'report']),
    baselineDate: z.iso.date(),
    seconds: z.number(),
    deltaC: z.number(),
  })
  .strict();
export type ConditionContrast = z.infer<typeof conditionContrastSchema>;
const device = z
  .object({
    source: z.literal('device'),
    unit: z.literal('C'),
    format: z.enum(['fit', 'gpx']),
    origin: z.enum(['recording', 'route']),
    observedAt: z.iso.datetime(),
    lastObservedAt: z.iso.datetime(),
    sampleSeconds: z.number().positive(),
    samples: z.int().positive(),
    coveredSeconds: offset,
    min: z.number(),
    max: z.number(),
    mean: z.number().nullable(),
    atStart: z.number().nullable(),
    gaps: z.array(gap).max(100),
    gapCount: z.int().nonnegative(),
  })
  .strict();
export type DeviceTemperature = z.infer<typeof device>;
export const effortConditionsSchema = z
  .object({
    target: conditionTargetSchema,
    date: z.iso.date(),
    startedAt: z.iso.datetime({ offset: true }).nullable(),
    elapsedSeconds: z.number().nonnegative().nullable(),
    observations: z.array(
      conditionRecordSchema
        .omit({ clockSource: true })
        .extend({ stale: z.boolean(), observedAt: z.iso.datetime().nullable() }),
    ),
    device: device.optional(),
    heat: z
      .array(
        z
          .object({
            source: z.enum(['workout', 'race']),
            id: z.uuid(),
            revision: z.int().positive(),
            date: z.iso.date(),
            limited: z.boolean().nullable(),
          })
          .strict(),
      )
      .optional(),
    warnings: z.array(z.string()),
    contextDigest: digest,
    ownerPath: z.string().startsWith('/'),
  })
  .strict();
export type EffortConditions = z.infer<typeof effortConditionsSchema>;
export const ownerConditionsSchema = effortConditionsSchema.extend({
  provider: z.string().optional(),
  activityId: z.uuid().optional(),
  zone: z.string(),
  title: z.string(),
  shared: z.boolean(),
  plot: z
    .array(z.object({ fromSeconds: offset, toSeconds: offset, celsius: z.number() }).strict())
    .max(500)
    .optional(),
});
export type OwnerConditions = z.infer<typeof ownerConditionsSchema>;
export const conditionGroupingSchema = z
  .object({
    source: z.enum(['report', 'ambient', 'device']),
    threshold: temperatureSchema,
    coverage: z.enum(['start', 'effort']),
  })
  .strict();
export type ConditionGrouping = z.infer<typeof conditionGroupingSchema>;
export const conditionGroupsSchema = z
  .object({
    from: z.iso.date(),
    to: z.iso.date(),
    eligible: z.int().nonnegative(),
    included: z.int().nonnegative(),
    excluded: z.int().nonnegative(),
    groups: z.array(
      z
        .object({
          band: z.enum(['mild', 'warm']),
          count: z.int().nonnegative(),
          mean: z.number().nullable(),
        })
        .strict(),
    ),
    efforts: z
      .array(
        z
          .object({
            id: z.uuid(),
            date: z.iso.date(),
            revision: digest,
            ownerPath: z.string(),
            source: z.enum(['report', 'station', 'grid', 'device']).nullable(),
            observedAt: z.iso.datetime().nullable(),
            coverage: z.string(),
            samples: z.int().nonnegative(),
            temperature: z.number().nullable(),
            band: z.enum(['mild', 'warm']).nullable(),
            exclusion: z.string().nullable(),
            warnings: z.array(z.string()),
          })
          .strict(),
      )
      .min(2)
      .max(6),
    limitations: z.array(z.string()),
  })
  .strict();
export type ConditionGroups = z.infer<typeof conditionGroupsSchema>;
