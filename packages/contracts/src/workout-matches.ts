import { z } from 'zod';
import { idSchema, revisionSchema, dateSchema } from './domain';

const target = z
  .object({
    workoutId: idSchema,
    expectedRevision: revisionSchema,
    expectedActivityRevision: revisionSchema
      .nullable()
      .describe('Revision of the existing recording. Use null for manual or unlogged workouts.'),
  })
  .strict();
const uniqueTargets = (items: { workoutId: string }[]) =>
  new Set(items.map((item) => item.workoutId)).size === items.length;

export const workoutMatchesSchema = z
  .array(target)
  .min(1)
  .max(100)
  .refine(uniqueTargets, 'Request each workout once.')
  .describe(
    'Request owner selection from imported Garmin activities in the shared workout window. Send commands: [] and no other edits.',
  );
export type WorkoutMatchRequest = z.infer<typeof target>;

const sport = z.object({ sport: z.string().nullable(), sportSubgroup: z.string().nullable() });
const measurements = z.object({
  durationSeconds: z.number().nullable(),
  distanceMeters: z.number().nullable(),
  elevationMeters: z.number().nullable(),
});
const choiceTarget = target.omit({ expectedActivityRevision: true });
const choice = z.discriminatedUnion('kind', [
  choiceTarget.extend({ kind: z.literal('skip') }).strict(),
  choiceTarget
    .extend({
      kind: z.literal('link'),
      activityId: idSchema,
      activityRevision: revisionSchema,
      finalSport: sport.strict(),
    })
    .strict(),
]);
export const workoutChoicesSchema = z
  .array(choice)
  .max(100)
  .refine(uniqueTargets, 'Choose once per workout.');
export type WorkoutMatchChoice = z.infer<typeof choice>;

const candidate = measurements
  .extend({
    ...sport.shape,
    id: idSchema,
    revision: revisionSchema,
    title: z.string(),
    localDate: dateSchema,
    startedAt: z.string(),
    durationDifferenceSeconds: z.number().nullable(),
    distanceDifferenceMeters: z.number().nullable(),
    exclusion: z.enum(['linked', 'claimed', 'sport']).nullable(),
  })
  .strict();
const row = target
  .extend({
    title: z.string(),
    date: dateSchema,
    plannedDate: dateSchema,
    planned: measurements.extend(sport.shape).strict(),
    finalSport: sport.strict(),
    manual: measurements
      .extend({
        status: z.enum(['partial', 'completed']),
        reason: z.string(),
        rpe: z.number().nullable(),
      })
      .strict()
      .nullable(),
    candidates: z.array(candidate),
    selected: candidate.nullable(),
    status: z.enum(['selected', 'choose', 'excluded', 'skipped', 'stale']),
  })
  .strict();
const time = z
  .object({ value: z.number().nullable(), knownCount: z.number(), missingCount: z.number() })
  .strict();
export const workoutMatchPreviewSchema = z
  .object({
    rows: z.array(row),
    actions: z.array(
      target
        .extend({
          action: z.literal('workout.link'),
          activityId: idSchema,
          activityRevision: revisionSchema,
          finalSport: sport.strict(),
        })
        .strict(),
    ),
    weeks: z.array(
      z
        .object({ from: dateSchema, to: dateSchema, planned: time, before: time, after: time })
        .strict(),
    ),
    ready: z.boolean(),
    proof: z.string().optional(),
  })
  .strict();
export type WorkoutMatchPreview = z.infer<typeof workoutMatchPreviewSchema>;
