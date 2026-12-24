import { z } from 'zod';
import { dateSchema, idSchema, timestampSchema } from './domain';

/**
 * Durations of the mean-maximal table, in seconds. One table per recorded cycling
 * activity with power; the same durations are read by race pacing and by the power
 * curve page, so the two can never disagree about what the athlete can hold.
 */
export const meanMaxDurationsSeconds = [
  5, 15, 30, 60, 120, 180, 300, 480, 720, 1200, 1800, 2700, 3600, 5400, 7200, 10800, 14400, 18000,
  21600, 28800, 36000, 43200,
] as const;
export type MeanMaxDuration = (typeof meanMaxDurationsSeconds)[number];

/** A ride is long enough to measure durability when it passes this duration. */
export const durabilityRideSeconds = 4 * 3600;
/** Mean-maximal power after this much riding is kept separately, so fade is measured. */
export const durabilityFromSeconds = 3 * 3600;

/**
 * Stored power samples per activity. One second a sample up to twelve hours; past
 * that the stream is averaged into wider buckets so a twenty-four hour ride still
 * fits one row. [ADR 062](../../../docs/decisions/062-recorded-power-streams.md)
 */
export const maxPowerSamples = 43200;
/**
 * What an importer may hand in before thinning: ninety-six hours at one second a sample,
 * which is what the widest bucket can bring under `maxPowerSamples`. The stored row still
 * holds at most `maxPowerSamples`; rejecting a long recording at the door would turn away
 * the very rides the thinning exists for.
 */
export const maxRecordedSamples = maxPowerSamples * 8;
/** The bucket widths a stream is thinned through, and the only widths it may arrive at. */
export const powerSampleSecondsSteps = [1, 2, 4, 8] as const;
export const maxPowerWatts = 2500;

export const maxHeartRateBpm = 300;
/** FIT carries cadence in a single byte, and no crank turns faster than that anyway. */
export const maxCadenceRpm = 255;
/** Metres per second over the ground. Well past a downhill sprint, short of nonsense. */
export const maxSpeedMps = 60;
export const maxLapCount = 1000;
/** Metres above sea level, between the Dead Sea shore and well above any road. */
export const elevationBoundsMeters = { min: -500, max: 9000 } as const;

/**
 * The series a recording may carry beside its watts, each one value per sample.
 * [ADR 065](../../../docs/decisions/065-recorded-activity-streams.md)
 *
 * A whole series is null when the recording never carried it. A null *inside* a series is a
 * sensor dropout, and stays a dropout all the way to the reader, which draws a break rather
 * than a zero. Heart rate therefore starts at one beat: a device writes nought when the strap
 * says nothing, and nought beats is not a reading. Cadence and speed do start at nought,
 * which is a rider coasting or standing still — a measurement, not a gap.
 */
const sampleSeries = <T extends z.ZodNumber>(value: T) =>
  z.array(value.nullable()).max(maxRecordedSamples).nullable();

/** The series stored beside the watts, in the order every reader and writer walks them. */
export const streamSeriesKeys = [
  'distanceMeters',
  'heartRateBpm',
  'cadenceRpm',
  'speedMps',
  'lapIndex',
  'elevationMeters',
] as const;
export type StreamSeriesKey = (typeof streamSeriesKeys)[number];
const seriesLabels: Record<StreamSeriesKey, string> = {
  distanceMeters: 'Distance',
  heartRateBpm: 'Heart rate',
  cadenceRpm: 'Cadence',
  speedMps: 'Speed',
  lapIndex: 'Lap index',
  elevationMeters: 'Elevation',
};

export const powerStreamInputSchema = z
  .object({
    activityId: idSchema,
    startedAt: timestampSchema,
    /**
     * Seconds between samples. One for a normal recording.
     *
     * Only the bucket widths the thinning in `normalizePowerStream` steps through: it divides
     * the next width by this one, so 3, 5, 6 or 7 gave a fractional factor, and a long
     * recording's cumulative distance was then indexed at a fraction and silently lost.
     */
    sampleSeconds: z.union(powerSampleSecondsSteps.map((step) => z.literal(step))),
    watts: z
      .array(z.number().int().min(0).max(maxPowerWatts).nullable())
      .min(2)
      .max(maxRecordedSamples),
    /** Distance from the start at each sample, when the recording carries it. */
    distanceMeters: sampleSeries(z.number().finite().nonnegative()),
    /** Beats per minute. Nought is never a reading; see `sampleSeries`. */
    heartRateBpm: sampleSeries(z.number().int().min(1).max(maxHeartRateBpm)).default(null),
    /** Crank revolutions per minute. Nought is a rider coasting. */
    cadenceRpm: sampleSeries(z.number().int().min(0).max(maxCadenceRpm)).default(null),
    /** Metres per second over the ground. Nought is a rider standing still. */
    speedMps: sampleSeries(z.number().finite().min(0).max(maxSpeedMps)).default(null),
    /** Which lap the sample falls in, from zero. Null when the device marked no laps. */
    lapIndex: sampleSeries(
      z
        .number()
        .int()
        .min(0)
        .max(maxLapCount - 1),
    ).default(null),
    /** Metres above sea level, for reading a climb against the other series. */
    elevationMeters: sampleSeries(
      z.number().finite().min(elevationBoundsMeters.min).max(elevationBoundsMeters.max),
    ).default(null),
  })
  .strict()
  .superRefine((stream, ctx) => {
    for (const key of streamSeriesKeys) {
      const series = stream[key];
      if (series !== null && series.length !== stream.watts.length)
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: `${seriesLabels[key]} has one value per power sample.`,
        });
    }
  });
export type PowerStreamInput = z.infer<typeof powerStreamInputSchema>;
/**
 * What an importer hands in, before the schema fills what it left out. The series added by
 * [ADR 065](../../../docs/decisions/065-recorded-activity-streams.md) default to null, so an
 * importer that has only watts — a trainer ride, which has no sensors to speak of — submits
 * exactly what it did before.
 */
export type PowerStreamSubmission = z.input<typeof powerStreamInputSchema>;

const meanMaxEntry = z.number().finite().nonnegative().max(maxPowerWatts).nullable();
/** Best average power for each duration of `meanMaxDurationsSeconds`, null past the ride. */
export const meanMaxTableSchema = z.array(meanMaxEntry).length(meanMaxDurationsSeconds.length);
export type MeanMaxTable = z.infer<typeof meanMaxTableSchema>;

export const powerCurveSchema = z
  .object({
    activityId: idSchema,
    localDate: dateSchema,
    durationSeconds: z.number().int().positive(),
    sampleSeconds: z.number().int().positive(),
    meanMax: meanMaxTableSchema,
    /** The same table over the part of the ride after the third hour; null for shorter rides. */
    lateMeanMax: meanMaxTableSchema.nullable(),
    hasDistance: z.boolean(),
  })
  .strict();
export type PowerCurve = z.infer<typeof powerCurveSchema>;

export const powerCurveRangeSchema = z
  .object({ from: dateSchema, to: dateSchema })
  .strict()
  .refine(({ from, to }) => from <= to, {
    path: ['to'],
    message: 'The range ends on or after it starts.',
  });

/**
 * Fitting window and bounds. Product assumptions, not established values: they are
 * written down here so the page can name them and so they can be argued with.
 */
export const criticalPowerFitFromSeconds = 120;
export const criticalPowerFitToSeconds = 1200;
export const criticalPowerBoundsWatts = { min: 50, max: 600 } as const;
export const workCapacityBoundsJoules = { min: 5000, max: 40000 } as const;
/** Rides needed before a curve is shown at all, and before its confidence stops being low. */
export const meteredRidesForCurve = 3;
export const meteredRidesForFairConfidence = 12;
export const meteredRidesForGoodConfidence = 40;
export const powerProfileLookbackDays = 365;

export const powerConfidenceSchema = z.enum(['low', 'fair', 'good']);
export type PowerConfidence = z.infer<typeof powerConfidenceSchema>;

export const powerCurvePointSchema = z
  .object({
    durationSeconds: z.number().int().positive(),
    watts: z.number().positive(),
    /** The activity the best effort came from, so the athlete can open the ride. */
    activityId: idSchema.nullable(),
    localDate: dateSchema.nullable(),
  })
  .strict();
export type PowerCurvePoint = z.infer<typeof powerCurvePointSchema>;

export const criticalPowerModelSchema = z
  .object({
    criticalPowerWatts: z.number().positive(),
    workCapacityJoules: z.number().positive(),
    /** Points the fit used, as durations in seconds. */
    fittedDurationsSeconds: z.array(z.number().int().positive()),
    /** Share of critical power lost per hour of riding, measured when possible. */
    fadePerHour: z.number().min(0).max(0.2),
    fadeSource: z.enum(['measured', 'assumed']),
    /**
     * Where the two numbers came from. `profile-ftp` means the fit was refused and the
     * critical power is the FTP typed into the athlete profile, with an assumed work
     * capacity under it: a stated assumption, not a measurement, and readers must say so.
     */
    source: z.enum(['measured', 'profile-ftp']),
  })
  .strict();
export type CriticalPowerModel = z.infer<typeof criticalPowerModelSchema>;

/**
 * The work capacity assumed when the critical power comes from a typed FTP. A population
 * figure for a trained cyclist, not a measurement: an FTP is one number and this model needs
 * two, and no defensible relation derives the second from the first.
 */
export const assumedWorkCapacityJoules = 20000;

export const powerProfileSchema = z
  .object({
    from: dateSchema,
    to: dateSchema,
    rideCount: z.number().int().nonnegative(),
    meteredRideCount: z.number().int().nonnegative(),
    durabilityRideCount: z.number().int().nonnegative(),
    confidence: powerConfidenceSchema,
    longestMeasuredSeconds: z.number().int().nonnegative(),
    curve: z.array(powerCurvePointSchema),
    model: criticalPowerModelSchema.nullable(),
    /** Why there is no model, or why its numbers are held back. Empty when nothing applies. */
    reasons: z.array(z.string()),
    explanations: z.array(z.string()),
  })
  .strict();
export type PowerProfile = z.infer<typeof powerProfileSchema>;

export const powerPredictionSchema = z
  .object({
    durationSeconds: z.number().int().positive(),
    watts: z.number().positive(),
    lowWatts: z.number().positive(),
    highWatts: z.number().positive(),
    basis: z.enum(['measured', 'extrapolated']),
    /** Plain words for why the answer is labelled the way it is. */
    note: z.string(),
  })
  .strict();
export type PowerPrediction = z.infer<typeof powerPredictionSchema>;

export const powerProfileReadSchema = z
  .object({
    lastDay: dateSchema,
    predictSeconds: z.number().int().positive().max(86400).nullable(),
  })
  .strict();
export const powerProfileResultSchema = z
  .object({ profile: powerProfileSchema, prediction: powerPredictionSchema.nullable() })
  .strict();
export type PowerProfileResult = z.infer<typeof powerProfileResultSchema>;

export const minPredictionRange = 0.05;
export const maxPredictionRange = 0.4;
