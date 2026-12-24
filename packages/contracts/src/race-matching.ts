import { z } from 'zod';

export const RACE_MATCH_BATCH_SIZE = 20;
export const isRaceMatchBatch = (value: string) =>
  /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value));

const ids = z
  .array(z.uuid())
  .min(1)
  .max(RACE_MATCH_BATCH_SIZE)
  .refine((rows) => new Set(rows).size === rows.length, 'Choose each race once.');
export const raceSelectionForMatches = z.object({ raceIds: ids }).strict();
export const matchingGrantSchema = z
  .object({
    raceIds: z
      .union([ids, z.literal('all')])
      .describe('Selected races or every past race in the approved history period.'),
    propose: z.boolean(),
    importRoutes: z.boolean(),
  })
  .strict()
  .refine((g) => !g.importRoutes || g.propose, 'Route import requires link proposals.');
export const raceLinkContextSchema = z
  .object({
    kind: z.literal('raceLinks'),
    scope: matchingGrantSchema,
    digest: z.string().length(64),
  })
  .strict();
const revision = z.number().int().positive();
const measurement = z.number().finite().nullable();
const provider = z.enum(['garmin', 'apple-health', 'coros', 'igpsport', 'manual', 'trainer']);
const source = z.enum(['garmin', 'apple-health', 'igpsport', 'manual', 'course']);
export function recordedRouteLabel(
  value: z.infer<typeof source> | null | undefined,
  hasFitWithoutRoute = false,
) {
  if (hasFitWithoutRoute) return 'FIT measurements without a route';
  switch (value) {
    case 'manual':
      return 'Uploaded recording';
    case 'course':
      return 'Copy of saved course';
    case 'garmin':
      return 'Garmin track';
    case 'apple-health':
      return 'Apple Health track';
    case 'igpsport':
      return 'iGPSPORT track';
    default:
      return 'No recorded route';
  }
}
export const raceLinkSchema = z
  .object({
    id: z.uuid(),
    revision,
    eventId: z.uuid(),
    title: z.string(),
    date: z.string(),
    activityId: z.uuid().nullable(),
    activityRevision: revision.nullable(),
    provider: provider.nullable().default(null),
    recording: z.string().nullable(),
    sampleId: z.uuid().optional(),
    route: z.object({ assetId: z.uuid(), source }).strict().nullable(),
  })
  .strict();
export type RaceLink = z.infer<typeof raceLinkSchema>;
const raceLinkFields = {
  action: z.literal('raceLink.set'),
  raceId: z.uuid(),
  expectedRaceRevision: revision,
  expectedLinkRevision: z.number().int().nonnegative(),
  matchDigest: z.string().length(64).describe('From the latest scoped race match search.'),
  operation: z.enum(['link', 'relink', 'unlink']),
  activityId: z.uuid().nullable(),
  expectedActivityRevision: revision.nullable(),
};
export const raceLinkCommandSchema = z
  .object({
    ...raceLinkFields,
    route: z
      .enum(['none', 'provider', 'keep'])
      .describe(
        'Import a recorded provider track, keep the same activity’s existing track, or link without a track. Linking the same activity without a track retains any separate FIT measurements.',
      ),
  })
  .strict();
export type RaceLinkCommand = z.infer<typeof raceLinkCommandSchema>;
export const ownerMatchCommandSchema = z
  .object({
    ...raceLinkFields,
    route: z.enum(['none', 'provider', 'keep', 'manual', 'course', 'enrich']),
  })
  .strict();
export type OwnerMatchCommand = z.infer<typeof ownerMatchCommandSchema>;
// A link-only refresh of the current activity must retain a separate FIT.
export function retainsAttachedFit(
  current: string | null | undefined,
  selected: string | null,
  route: OwnerMatchCommand['route'],
) {
  return route === 'none' && current != null && selected === current;
}

export const saveMatchesSchema = z
  .object({
    idempotencyKey: z.uuid(),
    commands: z.array(ownerMatchCommandSchema).min(1).max(RACE_MATCH_BATCH_SIZE),
  })
  .strict();
export const matchesSavedSchema = z.object({ id: z.uuid() });
const candidateSchema = z
  .object({
    id: z.uuid(),
    revision,
    provider,
    startedAt: z.string().nullable(),
    sport: z.string(),
    durationSeconds: measurement,
    distanceMeters: measurement,
    elevationMeters: measurement,
    routeAvailable: z.boolean(),
    conflict: z.boolean(),
    score: z.number(),
    reasons: z.array(z.string()),
  })
  .strict();
export type MatchCandidate = z.infer<typeof candidateSchema>;
export const matchRowSchema = z
  .object({
    raceId: z.uuid(),
    title: z.string(),
    date: z.string(),
    expectedRaceRevision: revision,
    expectedLinkRevision: z.number().int().nonnegative(),
    activityId: z.uuid().nullable(),
    recording: z.string().nullable(),
    route: source.nullable(),
    canEnrich: z.literal(true).optional(),
    hasFitWithoutRoute: z.literal(true).optional(),
    hasCourse: z.boolean(),
    hasReview: z.boolean(),
    ambiguous: z.boolean(),
    matchDigest: z.string().length(64),
    candidates: z.array(candidateSchema),
  })
  .strict();
export type MatchRow = z.infer<typeof matchRowSchema>;
export const raceMatchesSchema = z.array(matchRowSchema);
export const agentRaceMatchesSchema = z
  .object({
    capabilities: z
      .object({
        read: z.boolean(),
        propose: z.boolean(),
        importRoutes: z.boolean(),
        reason: z.string().nullable(),
      })
      .strict(),
    races: raceMatchesSchema.max(RACE_MATCH_BATCH_SIZE),
    nextBatch: z.number().int().positive().nullable().optional(),
    decisions: z
      .array(
        z
          .object({
            id: z.uuid(),
            status: z.enum(['pending', 'applied', 'rejected', 'superseded', 'expired', 'undone']),
          })
          .strict(),
      )
      .max(50),
    contextDigest: z.string().length(64),
    expiresAt: z.iso.datetime(),
  })
  .strict();
