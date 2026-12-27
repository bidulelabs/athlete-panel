import { z } from 'zod';
import { idSchema, revisionSchema, dateSchema, AGENT_COMMAND_LIMIT } from './domain';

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
    'Request owner selection from imported Garmin activities in the shared workout window. Use commands: [] or include authorized workout.correctSport and separate planned workout.update commands. Never send link commands or recording choices.',
  );
export type WorkoutMatchRequest = z.infer<typeof target>;

// Recheck on replay as well as submission. No unrelated proposal workflow
// may bypass its own validation through the workout review path.
export function validMatchCommands(
  commands: readonly { action: string; id?: string }[],
  requests: readonly WorkoutMatchRequest[],
) {
  const targets = new Set(requests.map((r) => r.workoutId));
  const edits = new Set<string>();
  if (commands.length + requests.length > AGENT_COMMAND_LIMIT) return false;
  return commands.every((c) => {
    if (!c.id || edits.has(c.id)) return false;
    edits.add(c.id);
    return (
      c.action === 'workout.correctSport' || (c.action === 'workout.update' && !targets.has(c.id))
    );
  });
}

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
