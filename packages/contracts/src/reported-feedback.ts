import { z } from 'zod';

export const limiterLabels = {
  legs: 'Legs',
  breathing: 'Breathing',
  heat: 'Heat',
  fueling: 'Fueling',
  equipment: 'Equipment',
  surface: 'Surface',
  pacing: 'Pacing by choice',
} as const;
export type Limiter = keyof typeof limiterLabels;
const factor = z.enum(Object.keys(limiterLabels) as [Limiter, ...Limiter[]]);
export const limitersSchema = z
  .union([
    z.enum(['none', 'unknown']),
    z
      .array(factor)
      .min(1)
      .max(factor.options.length)
      .refine((items) => new Set(items).size === items.length, 'Choose each factor once.'),
  ])
  .describe(
    'Athlete report only. None and unknown are explicit answers. Null or absent means unanswered.',
  );
export type Limiters = z.infer<typeof limitersSchema>;
export const reportedFields = {
  limiters: limitersSchema.nullish(),
  limiterNote: z
    .string()
    .trim()
    .min(1)
    .max(300)
    .nullish()
    .describe('Private athlete explanation. Requires notes access.'),
};
export type ReportedFields = { limiters?: Limiters | null; limiterNote?: string | null };
export const raceFeedbackFields = {
  ...reportedFields,
  perceivedEffort: z.int().min(0).max(10).nullish(),
  satisfaction: z.int().min(0).max(10).nullish(),
};
export const raceFeedbackCommandSchema = z
  .object({
    action: z.literal('raceFeedback.patch'),
    raceId: z.uuid(),
    values: z
      .object(raceFeedbackFields)
      .strict()
      .refine((v) => Object.keys(v).length > 0, 'Supply at least one reported answer.'),
  })
  .strict()
  .describe(
    'Use feedback.contextDigest. Patch only answers the athlete supplied. Omit to keep, null to clear.',
  );
export type RaceFeedbackCommand = z.infer<typeof raceFeedbackCommandSchema>;

export const reportedSourceSchema = z
  .object({
    source: z.enum(['workout', 'raceReview']),
    id: z.uuid(),
    date: z.iso.date(),
    revision: z.int().positive(),
    limiters: limitersSchema.nullable(),
  })
  .strict();
export type ReportedSource = z.infer<typeof reportedSourceSchema>;
export const raceFeedbackSchema = z
  .object({
    ...raceFeedbackFields,
    source: z.literal('raceReview'),
    id: z.uuid().nullable(),
    revision: z.int().positive().nullable(),
    date: z.iso.date(),
    linkedWorkout: reportedSourceSchema.optional(),
    contextDigest: z.string().length(64).optional(),
  })
  .strict();
const count = z.int().nonnegative();
export const limitationCountsSchema = z
  .object({
    eligible: count,
    missing: count,
    none: count,
    unknown: count,
    factors: z.partialRecord(factor, count),
  })
  .strict()
  .describe(
    'Each performed session or race counts once. Multiple factors can be reported together.',
  );
export type LimitationCounts = z.infer<typeof limitationCountsSchema>;
