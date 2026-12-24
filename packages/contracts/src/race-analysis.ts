import { z } from 'zod';
import {
  dateSchema,
  terrainLevelSchema,
  type Activity,
  ownerRacePlanCreateCommand,
  ownerRacePlanUpdateCommand,
  raceReviewCreateCommandSchema,
} from './domain';
import { sportGroup } from './sports';

const referenceSports = ['running', 'hiking'];
export const isRunningOrHiking = (activity: Pick<Activity, 'sport'>) =>
  referenceSports.includes(sportGroup(activity.sport)?.typeKey ?? activity.sport);
export const hasRunningOrHikingRoute = (activity: Activity) =>
  activity.appleHealth?.routeAvailable === true && isRunningOrHiking(activity);
export const hasRunningOrHikingGarminRoute = (activity: Activity) =>
  activity.garminRouteAvailable === true && isRunningOrHiking(activity);
/**
 * Whether an imported activity has a route of its own to hand back. Apple Health and
 * iGPSPORT state it in the record they wrote; Garmin's hint names a track held by the
 * provider, which is not a file this instance can serve.
 */
export const hasStoredRoute = (activity: Pick<Activity, 'appleHealth' | 'igpsport'>) =>
  activity.appleHealth?.routeAvailable === true || activity.igpsport?.routeAvailable === true;
export const raceFileLimit = 10 * 1024 * 1024;
export const referenceLimit = 20;
export const raceCopyActor = 'race-copy';
export const raceEffortProposalActor = 'agent-race-efforts';
export const racePointLimit = 100000;
export const courseWaypointLimit = 500;
const meters = z.number().finite().nonnegative();
const seconds = z
  .number()
  .finite()
  .positive()
  .max(30 * 86400);
export const racePointSchema = z.object({
  distanceMeters: meters,
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  elevationMeters: z.number().finite().nullable(),
  slopePercent: z.number().finite().nullable(),
  segment: z.number().int().nonnegative(),
  ascentSoFarMeters: meters.nullable().optional(),
  descentSoFarMeters: meters.nullable().optional(),
});
export const trackDisplayPointSchema = racePointSchema.extend({
  ascentSoFarMeters: meters.nullable(),
  descentSoFarMeters: meters.nullable(),
});
export const courseSectionSchema = z.object({
  id: z.uuid(),
  index: z.number().int().nonnegative(),
  fromMeters: meters,
  toMeters: meters,
  ascentMeters: meters.nullable(),
  descentMeters: meters.nullable(),
});
export const suggestedSectionSchema = courseSectionSchema.omit({ id: true });
export const trackAnalysisSchema = z.object({
  distanceMeters: meters,
  ascentMeters: meters.nullable(),
  descentMeters: meters.nullable(),
  rawAscentMeters: meters.nullable(),
  elevationCoverage: z.number().min(0).max(1),
  elapsedSeconds: seconds.nullable(),
  movingSeconds: seconds.nullable().optional(),
  pointCount: z.number().int().min(2).max(racePointLimit),
  hasGaps: z.boolean(),
  warnings: z.array(z.string()),
  points: z.array(trackDisplayPointSchema).max(2000),
  sectionLayout: z.enum(['terrain', 'fixed']),
  sections: z.array(suggestedSectionSchema).max(200),
});
export const raceAssetSchema = z.object({
  id: z.uuid(),
  filename: z.string().min(1).max(255),
  format: z.enum(['gpx', 'fit']),
  bytes: z.number().int().positive().max(raceFileLimit),
  importedAt: z.string(),
  analysis: trackAnalysisSchema,
});
export const referenceEffortSchema = z.object({
  id: z.uuid(),
  assetId: z.uuid(),
  title: z.string().trim().min(1).max(160),
  filename: z.string(),
  distanceMeters: meters,
  ascentMeters: meters.nullable(),
  durationSeconds: seconds.nullable(),
  durationSource: z.enum(['file', 'owner', 'missing']),
  terrain: terrainLevelSchema,
  hasGaps: z.boolean(),
  predictedSeconds: seconds.nullable(),
});
export const courseEstimateSchema = z.object({
  /**
   * Where this finish time came from. A cycling race is planned in watts, so its finish is
   * the pacing plan's and not a fit on past running efforts — the two must never be shown
   * as though they were the same kind of answer.
   */
  source: z.enum(['past-efforts', 'pacing-plan']),
  seconds,
  lowSeconds: seconds,
  highSeconds: seconds,
  paceSecondsPerKm: z.number().positive(),
  /** Null from a pacing plan, which fits neither: its model is power against duration. */
  climbSecondsPer100m: z.number().nonnegative().nullable(),
  fatiguePerHour: z.number().nonnegative().nullable(),
  referenceCount: z.number().int().nonnegative(),
  harderTerrainSeconds: z.number().nonnegative().nullable(),
  sectionSeconds: z.array(z.number().nonnegative()),
  explanations: z.array(z.string()),
});
export const raceAnalysisSchema = z.object({
  race: z.object({ id: z.uuid(), title: z.string(), date: dateSchema, revision: z.number().int() }),
  revision: z.number().int().nonnegative(),
  course: raceAssetSchema.nullable(),
  terrain: terrainLevelSchema,
  sectionTerrain: z.record(z.uuid(), terrainLevelSchema),
  sections: z.array(courseSectionSchema).max(200),
  references: z.array(referenceEffortSchema).max(20),
  estimate: courseEstimateSchema.nullable(),
  estimateReasons: z.array(z.string()),
});
export const raceSelectionSchema = z.object({ raceId: z.uuid() }).strict();
export const courseWaypointsSchema = z.object({
  waypoints: z
    .array(z.object({ name: z.string().min(1).max(80), distanceMeters: meters }))
    .max(courseWaypointLimit),
});
const mutation = {
  raceId: z.uuid(),
  expectedRevision: z.number().int().nonnegative(),
  idempotencyKey: z.uuid(),
};
export const sectionEndSchema = z.object({ id: z.uuid(), toMeters: meters }).strict();
export const raceSettingsInputSchema = z
  .object({
    ...mutation,
    terrain: terrainLevelSchema,
    sections: z.array(sectionEndSchema).min(1).max(200),
    sectionTerrain: z.record(z.uuid(), terrainLevelSchema),
  })
  .strict();
export const raceReferenceUpdateSchema = z
  .object({
    ...mutation,
    id: z.uuid(),
    title: z.string().trim().min(1).max(160),
    durationSeconds: seconds.nullable(),
    terrain: terrainLevelSchema,
  })
  .strict();
export const raceReferenceRemoveSchema = z.object({ ...mutation, id: z.uuid() }).strict();
export const raceUploadInputSchema = z.discriminatedUnion('purpose', [
  z.object({ ...mutation, purpose: z.literal('course') }).strict(),
  z
    .object({
      ...mutation,
      purpose: z.literal('reference'),
      title: z.string().trim().min(1).max(160),
      durationSeconds: seconds.nullable(),
      terrain: terrainLevelSchema,
    })
    .strict(),
]);
export const raceReviewStartSchema = z
  .object({
    expectedRevision: mutation.expectedRevision,
    idempotencyKey: mutation.idempotencyKey,
    command: raceReviewCreateCommandSchema,
  })
  .strict();
export const racePastEffortsToCopySchema = z
  .object({
    revision: z.number().int().nonnegative(),
    pastEffortsInRace: z.number().int().min(0).max(referenceLimit),
    sources: z.array(
      z
        .object({
          raceId: z.uuid(),
          revision: z.number().int().positive(),
          toCopy: z.number().int().min(0).max(referenceLimit),
          skipped: z.number().int().min(0).max(referenceLimit),
        })
        .strict(),
    ),
  })
  .strict();
export const raceCopyFromSchema = z
  .object({
    ...mutation,
    sourceRaceId: z.uuid(),
    expectedSourceRevision: z.number().int().nonnegative(),
    command: z.union([ownerRacePlanCreateCommand, ownerRacePlanUpdateCommand]).nullable(),
  })
  .strict();
export const raceCopyFromResultSchema = z.object({
  raceId: z.uuid(),
  revision: z.number().int().positive(),
  changeId: z.uuid().nullable(),
  referenceIds: z.array(z.uuid()).min(1).max(referenceLimit),
  skipped: z.number().int().min(0).max(referenceLimit),
});
export const raceCopyFromUndoSchema = z
  .object({
    raceId: z.uuid(),
    idempotencyKey: z.uuid(),
    copyIdempotencyKey: z.uuid(),
  })
  .strict();
export const raceMutationResultSchema = z.object({
  revision: z.number().int().positive(),
  assetId: z.uuid().optional(),
});
export type RacePoint = z.infer<typeof racePointSchema>;
export type TrackAnalysis = z.infer<typeof trackAnalysisSchema>;
export type CourseSection = z.infer<typeof courseSectionSchema>;
export type SuggestedSection = z.infer<typeof suggestedSectionSchema>;
export type SectionEnd = z.infer<typeof sectionEndSchema>;
export type RaceAnalysis = z.infer<typeof raceAnalysisSchema>;
export type RaceAsset = z.infer<typeof raceAssetSchema>;
export type ReferenceEffort = z.infer<typeof referenceEffortSchema>;
export type RacePastEffortsToCopy = z.infer<typeof racePastEffortsToCopySchema>;
export type RacePlanCopyCommand = NonNullable<z.input<typeof raceCopyFromSchema>['command']>;
export type CourseEstimate = z.infer<typeof courseEstimateSchema>;
export type CourseWaypoint = z.infer<typeof courseWaypointsSchema>['waypoints'][number];
export type RaceUploadInput = z.infer<typeof raceUploadInputSchema>;
