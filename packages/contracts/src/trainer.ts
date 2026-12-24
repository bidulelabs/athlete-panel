import { z } from 'zod';
import { dateSchema, activitySchema, revisionSchema, timestampSchema } from './domain';
import { maxPowerWatts } from './power';

// Offsets use the active ride clock. Omitted seconds are not zero BPM.
export const maxTrainerSamples = 18000;
const heartSamples = z
  .array(z.tuple([z.int().min(0).max(604800), z.int().min(1).max(300)]))
  .max(maxTrainerSamples);
/**
 * Watts against the ride clock, the second-by-second recording the trainer itself reports.
 *
 * Zero is a real reading — the rider stopped pedalling — while an omitted second is a gap in
 * the recording. The power curve counts both as zero watts, the way a power meter reports
 * them, so the two need not be told apart here. Defaulted rather than required, because a
 * browser tab opened before this version submits a ride without it.
 */
const powerSamples = z
  .array(z.tuple([z.int().min(0).max(604800), z.int().min(0).max(maxPowerWatts)]))
  .max(maxTrainerSamples)
  .default([]);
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
    powerSamples,
  })
  .strict()
  .refine(
    (ride) =>
      ride.heartSamples.every(([s], i, a) => s < ride.durationSeconds && s > (a[i - 1]?.[0] ?? -1)),
    'Heart readings must be ordered within the ride.',
  )
  .refine(
    (ride) =>
      ride.powerSamples.every(([s], i, a) => s < ride.durationSeconds && s > (a[i - 1]?.[0] ?? -1)),
    'Power readings must be ordered within the ride.',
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

const originalRideSource = z.enum(['trainer', 'garmin']);
export const rideLinkNotice = z.object({
  noticeId: z.uuid(),
  workout: reference,
  trainer: reference,
  garmin: reference,
  title: z.string(),
  date: dateSchema,
  original: originalRideSource,
});
export const rideSourcesInput = z
  .object({ workout: reference, date: dateSchema.optional() })
  .strict();
const ridePairState = z.enum(['linked', 'suggested', 'available', 'separate']);
export const rideSourcesOutput = z.object({
  primary: activitySchema,
  choices: z.array(
    z.object({
      activity: activitySchema,
      state: ridePairState,
      conflict: z.string().nullable(),
      canKeepGarmin: z.boolean(),
      original: originalRideSource.optional(),
    }),
  ),
});
export const rideSourceDecision = z
  .object({
    workout: reference,
    trainer: reference,
    garmin: reference,
    expectedState: ridePairState,
    action: z.enum(['combine', 'keep-separate', 'remove-garmin', 'remove-trainer']),
    idempotencyKey: z.uuid(),
  })
  .strict();
