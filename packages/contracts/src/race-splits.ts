import { z } from 'zod';
import {
  intervalSchema,
  intervalStatsSchema,
  recordingStampSchema,
  splitReferenceSchema,
  splitPresetSchema,
  splitVersion,
} from './race-intervals';
import { raceRecordingSchema } from './race-recording';

export const splitPageSize = 50;
export const raceSplitsQuerySchema = z
  .object({
    raceId: z.uuid(),
    stamp: recordingStampSchema,
    preset: splitPresetSchema,
    includeSensors: z.boolean().optional(),
    page: z.int().positive().max(10000).optional(),
  })
  .strict();
export type SplitPreset = z.infer<typeof splitPresetSchema>;
export const gradeThresholds = [-20, -10, -3, 3, 10, 20] as const;
const gradeBandSchema = z.int().min(0).max(gradeThresholds.length).nullable();
const nonnegative = z.number().nonnegative();
export const splitRowSchema = z
  .object({
    id: splitReferenceSchema.shape.id,
    kind: z.enum(['distance', 'half', 'climb', 'descent', 'runnable', 'unknown']),
    partial: z.boolean(),
    fromMeters: nonnegative,
    toMeters: nonnegative,
    interval: intervalSchema,
    ownerPath: z.string().max(512),
    stats: intervalStatsSchema,
    cumulativeElapsedSeconds: nonnegative,
    movingPaceSecondsPerKm: nonnegative.nullable(),
    meanGradePercent: z.number().nullable(),
    gradeBand: gradeBandSchema,
    verticalMetersPerMovingHour: z.number().nullable(),
    complete: z.boolean(),
    previousId: z.string().nullable(),
    elapsedChangeSeconds: z.number().nullable(),
  })
  .strict();
export type RecordedSplit = z.infer<typeof splitRowSchema>;
const comparisonSchema = z
  .object({
    basis: z.enum(['elapsedSeconds', 'movingSecondsPerKm']),
    firstId: z.string(),
    firstInterval: intervalSchema,
    lastInterval: intervalSchema,
    firstOwnerPath: z.string().max(512),
    lastOwnerPath: z.string().max(512),
    lastId: z.string(),
    firstValue: nonnegative,
    lastValue: nonnegative,
    change: z.number(),
    direction: z.enum(['faster', 'even', 'slower']),
    firstDistanceMeters: nonnegative,
    lastDistanceMeters: nonnegative,
    gradeBand: gradeBandSchema,
  })
  .strict();
export type SplitComparison = z.infer<typeof comparisonSchema>;
export const raceSplitsResultSchema = z
  .object({
    raceId: z.uuid(),
    stamp: recordingStampSchema,
    version: z.literal(splitVersion),
    source: raceRecordingSchema.shape.source,
    format: z.enum(['fit', 'gpx']),
    preset: splitPresetSchema,
    page: z.int().positive(),
    nextPage: z.int().positive().nullable(),
    totalRows: z.int().nonnegative(),
    measuredMeters: nonnegative,
    elapsedSeconds: nonnegative,
    partialDistance: z.boolean(),
    excludedSeconds: nonnegative,
    units: z
      .object({
        distance: z.literal('m'),
        time: z.literal('s'),
        grade: z.literal('%'),
        pace: z.literal('s/km'),
        verticalSpeed: z.literal('m/moving h'),
      })
      .strict(),
    timing: z.literal('elapsed including stops'),
    pauseBasis: z.enum(['timer', 'detected']),
    rows: z.array(splitRowSchema).max(splitPageSize),
    bands: z
      .array(
        z
          .object({
            band: gradeBandSchema,
            fromPercent: z.number().nullable(),
            toPercent: z.number().nullable(),
            distanceMeters: nonnegative,
            elapsedSeconds: nonnegative,
            ascentMeters: nonnegative.nullable(),
            descentMeters: nonnegative.nullable(),
          })
          .strict(),
      )
      .length(8),
    halves: comparisonSchema.nullable(),
    climbs: comparisonSchema.nullable(),
    descents: comparisonSchema.nullable(),
    limitations: z.array(z.string().max(240)).max(10),
  })
  .strict();
export type RaceSplitsResult = z.infer<typeof raceSplitsResultSchema>;
export const pacingEvidenceSchema = z
  .object({
    sourceRaceId: z.uuid(),
    targetRaceId: z.uuid(),
    stamp: recordingStampSchema,
    sections: z
      .array(z.object({ split: splitReferenceSchema, interval: intervalSchema }).strict())
      .min(1)
      .max(4),
  })
  .strict()
  .refine((e) => e.sourceRaceId !== e.targetRaceId, 'Select a different future race.');
export type PacingEvidence = z.infer<typeof pacingEvidenceSchema>;
