import { z } from 'zod';
import { dateSchema } from './domain';

export const corosRegionSchema = z.enum(['eu', 'us', 'cn']);
const timestamp = z.string().nullable();

export const corosStatusSchema = z
  .object({
    connected: z.boolean(),
    email: z.string().nullable(),
    region: corosRegionSchema.nullable(),
    paused: z.boolean(),
    earliestDate: dateSchema.nullable(),
    lastSync: timestamp,
    lastError: z.string().nullable(),
    historyDone: z.boolean(),
    sleep: z
      .object({
        connected: z.boolean(),
        lastSync: timestamp,
        lastError: z.string().nullable(),
      })
      .strict(),
    activities: z.number().int().nonnegative(),
    healthDays: z.number().int().nonnegative(),
    job: z
      .object({ kind: z.string(), status: z.string(), label: z.string().nullable() })
      .nullable(),
  })
  .strict();
export type CorosStatus = z.infer<typeof corosStatusSchema>;

export const corosFitImportSchema = z
  .object({ activityId: z.uuid(), created: z.boolean(), localDate: dateSchema })
  .strict();

export const corosWorkoutStateSchema = z.enum([
  'synced',
  'pending',
  'error',
  'unsupported',
  'later',
]);
export type CorosWorkoutState = z.infer<typeof corosWorkoutStateSchema>;
export const corosWorkoutSyncSchema = z
  .object({
    connected: z.boolean(),
    workouts: z.record(
      z.string(),
      z.object({ state: corosWorkoutStateSchema, message: z.string() }).strict(),
    ),
    orphans: z.array(z.object({ date: dateSchema, title: z.string() }).strict()),
  })
  .strict();
export type CorosWorkoutSync = z.infer<typeof corosWorkoutSyncSchema>;
