import { z } from 'zod';
import { recordingStampSchema } from './race-intervals';
import { racePointLimit } from './race-analysis';

const count = z.int().min(0).max(racePointLimit);
const clock = z.int().min(0).max(8640000000000000);
const format = z.enum(['fit', 'gpx']);

// Internal Activity Records contract. The array order is also the on-disk v1 encoding.
// Null means absent, including sensor dropouts. Never substitute zero or a session mean.
export const recordingSampleSchema = z.tuple([
  clock.describe('UTC milliseconds'),
  z.number().min(-90).max(90).nullable().describe('Latitude in degrees'),
  z.number().min(-180).max(180).nullable().describe('Longitude in degrees'),
  z.number().min(-500).max(9000).nullable().describe('Elevation in metres'),
  z.number().nonnegative().nullable().describe('Device distance in metres'),
  z.number().positive().max(255).nullable().describe('Heart rate in bpm'),
  z.number().nonnegative().max(255).nullable().describe('Cadence in recorded cycles per minute'),
  z.enum(['segment', 'missing-time', 'gap']).nullable().describe('Discontinuity before sample'),
]);
export type RecordingSample = z.infer<typeof recordingSampleSchema>;
export const recordingDataSchema = z
  .object({
    processingVersion: z.literal(1),
    format,
    samples: z.array(recordingSampleSchema).max(racePointLimit),
    temperatureC: z.array(z.number().min(-100).max(100).nullable()).max(racePointLimit).optional(),
    timers: z.array(z.tuple([clock, z.enum(['start', 'stop'])])).max(racePointLimit),
  })
  .strict()
  .refine(
    (value) => !value.temperatureC || value.temperatureC.length === value.samples.length,
    'Match each temperature to its sample.',
  );
export type RecordingData = z.infer<typeof recordingDataSchema>;

const coverage = <U extends string>(unit: U) =>
  z.object({ unit: z.literal(unit), samples: count }).strict();
export const recordingCoverageSchema = z
  .object({
    processingVersion: z.literal(1),
    format,
    timing: z.literal('elapsed'),
    elapsedSeconds: z
      .number()
      .min(0)
      .max(30 * 86400)
      .nullable(),
    timestampedSamples: count,
    missingTimestamps: count,
    duplicateTimestamps: count,
    gaps: count,
    recordedPauses: z.object({ count, seconds: z.number().nonnegative() }).strict().nullable(),
    series: z
      .object({
        position: coverage('degrees').optional(),
        elevation: coverage('m').optional(),
        distance: coverage('m').optional(),
        heartRate: coverage('bpm').optional(),
        cadence: coverage('cycles/min').optional(),
      })
      .strict(),
  })
  .strict();
export type RecordingCoverage = z.infer<typeof recordingCoverageSchema>;

// Agent Workspace recording coverage. No track identifiers, provider keys, absolute times or samples.
export const raceRecordingSchema = z
  .object({
    raceId: z.uuid(),
    recordingRevision: z.int().positive().nullable(),
    source: z.enum(['manual', 'garmin', 'apple-health', 'igpsport']).nullable(),
    provenance: z.enum(['owner-upload', 'provider-original', 'stored-track']).nullable(),
    status: z.enum(['unlinked', 'summary-only', 'route-only', 'recorded']),
    sensorsShared: z.boolean(),
    splitAccess: z
      .object({ stamp: recordingStampSchema, sensors: z.boolean() })
      .strict()
      .optional(),
    intervalAccess: z
      .object({ stamp: recordingStampSchema, sensors: z.boolean() })
      .strict()
      .optional(),
    coverage: recordingCoverageSchema.nullable(),
  })
  .strict()
  .refine(
    (r) => r.sensorsShared || !(r.coverage?.series.heartRate || r.coverage?.series.cadence),
    'Sensor coverage requires sensor access.',
  );
export type RaceRecording = z.infer<typeof raceRecordingSchema>;

// Owner chart projection. No absolute clocks, storage references or original timer messages.
const tracePointSchema = z
  .object({
    seconds: z.number().nonnegative(),
    meters: z.number().nonnegative(),
    distanceKnown: z.boolean(),
    position: z.tuple([z.number(), z.number()]).nullable(),
    elevation: z.number().nullable(),
    pace: z.number().positive().nullable(),
    heartRate: z.number().positive().nullable(),
    cadence: z.number().nonnegative().nullable(),
    gradient: z.number().nullable(),
    vertical: z.number().nullable(),
    breakBefore: z.enum(['gap', 'pause', 'reset']).nullable(),
  })
  .strict();
export type TracePoint = z.infer<typeof tracePointSchema>;
export const recordingTracesSchema = z
  .object({
    recording: raceRecordingSchema,
    points: z.array(tracePointSchema).max(racePointLimit),
    pauses: z
      .array(z.object({ start: z.number().nonnegative(), end: z.number().nonnegative() }).strict())
      .max(racePointLimit),
    partialDistance: z.boolean(),
  })
  .strict();
export type RecordingTraces = z.infer<typeof recordingTracesSchema>;
