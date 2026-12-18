import { z } from 'zod';
import { activitySchema, revisionSchema, timestampSchema } from './domain';

// Offsets use the active ride clock. Omitted seconds are not zero BPM.
export const maxTrainerSamples = 18000;
const heartSamples = z
  .array(z.tuple([z.int().min(0).max(604800), z.int().min(1).max(300)]))
  .max(maxTrainerSamples);
const reference = z.object({ id: z.uuid(), expectedRevision: revisionSchema }).strict();
export const trainerRideSchema = z
  .object({
    idempotencyKey: z.uuid(),
    workout: reference.nullable(),
    title: z.string().trim().min(1).max(512),
    startedAt: timestampSchema,
    durationSeconds: z.int().min(1).max(604800),
    partial: z.boolean(),
    averagePowerWatts: z.number().min(0).max(32767).nullable(),
    heartSamples,
  })
  .strict()
  .refine(
    (ride) =>
      ride.heartSamples.every(([s], i, a) => s < ride.durationSeconds && s > (a[i - 1]?.[0] ?? -1)),
    'Heart readings must be ordered within the ride.',
  );
export type TrainerRide = z.infer<typeof trainerRideSchema>;
export const trainerMatchSchema = z
  .object({
    trainer: reference,
    watch: reference,
    combine: z.boolean(),
    idempotencyKey: z.uuid(),
  })
  .strict();
const candidate = activitySchema.pick({
  id: true,
  revision: true,
  provider: true,
  title: true,
  startedAt: true,
  durationSeconds: true,
});
export const trainerCandidatesSchema = z.array(
  z.object({ trainer: candidate, watch: candidate, linkedElsewhere: z.boolean() }),
);
export const trainerCardioSchema = z.object({ heartSamples });
