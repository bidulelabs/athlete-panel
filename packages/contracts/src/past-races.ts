import { z } from 'zod';
import { raceHistoryGrantSchema } from './race-history';
import { raceEditionTextSchema } from './race-results';

// Import evidence stays with the event. It is not a recording link or an official result.
const evidence = z
  .object({
    draftRef: z.uuid(),
    sourceDate: z.iso.date().optional(),
    sourceUrl: z
      .string()
      .trim()
      .max(2048)
      .url()
      .regex(/^https?:\/\//i)
      .refine((value) => {
        try {
          const url = new URL(value);
          return !url.username && !url.password;
        } catch {
          return false;
        }
      }, 'Choose a public results URL without credentials.')
      .optional(),
    editionId: raceEditionTextSchema.optional(),
    variant: raceEditionTextSchema.optional(),
    activityId: z.uuid().optional(),
    distanceMeters: z.int().positive().max(2000000).optional(),
    ascentMeters: z.int().nonnegative().max(200000).optional(),
  })
  .strict();
const identity = {
  date: z.iso.date(),
  title: z.string().trim().min(1).max(255),
  raceType: z.enum(['road', 'trail']),
};
export const pastRaceSourceSchema = evidence.extend({
  original: z.object(identity).strict().optional(),
});
export const pastRaceDraftSchema = evidence
  .extend({
    ...identity,
    // A series total must be resolved to a single race by the owner before creation.
    multiStageTotal: z.literal(true).optional(),
  })
  .strict();
export type PastRaceDraft = z.infer<typeof pastRaceDraftSchema>;
export const pastRaceCommandSchema = z
  .object({
    action: z.literal('pastRace.create'),
    values: pastRaceDraftSchema,
  })
  .strict();
export type PastRaceCommand = z.infer<typeof pastRaceCommandSchema>;
export const pastRaceContextSchema = z
  .object({
    kind: z.literal('pastRace'),
    scope: raceHistoryGrantSchema,
    digest: z.string().length(64),
  })
  .strict();
export const pastRaceQuerySchema = z
  .object({
    rows: z.array(pastRaceDraftSchema).min(1).max(25),
  })
  .strict();
const bounds = z.object({ from: z.iso.date().nullable(), to: z.iso.date() }).strict();
const measurement = z.number().nullable();
export const sourceActivitySchema = z
  .object({
    id: z.uuid(),
    title: z.string(),
    localDate: z.iso.date(),
    start: z.string(),
    sport: z.string(),
    distanceMeters: measurement,
    ascentMeters: measurement,
    durationSeconds: measurement,
  })
  .strict();
export type SourceActivity = z.infer<typeof sourceActivitySchema>;
const match = z
  .object({
    id: z.uuid(),
    title: z.string(),
    date: z.iso.date(),
    raceType: z.enum(['road', 'trail']),
    reason: z.string(),
  })
  .strict();
const row = z
  .object({
    draftRef: z.uuid(),
    disposition: z.enum(['new', 'existing', 'ambiguous', 'blocked']),
    reasons: z.array(z.string()),
    existing: z.array(match),
    recordings: z.array(sourceActivitySchema).nullable(),
    // Supplied only when the caller can submit a creation diff.
    contextDigest: z.string().length(64).optional(),
  })
  .strict();
export type PastRacePreview = z.infer<typeof row>;
export const pastRaceResponseSchema = z
  .object({
    timezone: z.string(),
    today: z.iso.date(),
    windows: z
      .object({
        activities: bounds.nullable(),
        races: bounds.nullable(),
        results: bounds.nullable(),
        create: bounds.nullable(),
        selection: z.enum(['all', 'selected']),
      })
      .strict(),
    rows: z.array(row).max(25),
  })
  .strict();
export type PastRaceResponse = z.infer<typeof pastRaceResponseSchema>;
export const createPastRaceSchema = z
  .object({
    idempotencyKey: z.uuid(),
    values: pastRaceDraftSchema,
    contextDigest: z.string().length(64),
    confirmedDistinct: z.literal(true).optional(),
  })
  .strict();
export const savedPastRaceSchema = z.object({ raceId: z.uuid(), changeId: z.uuid() }).strict();
export function pastRaceName(title: string) {
  return title
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}
