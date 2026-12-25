import { z } from 'zod';
import { idSchema, timestampSchema } from './domain';

/**
 * One recording, laid out for reading rather than for storage.
 * [Activity track charts](../../../docs/features/activity-track-charts.md)
 *
 * Every series here is already on one grid, so a single cursor index addresses the speed, the
 * heart rate, the elevation and the position at the same instant. The grid is coarser than the
 * stored one: a chart a thousand pixels wide cannot show forty thousand samples, and sending
 * them would cost far more than it shows. The figures beside each series are not computed from
 * these points but from the full recording, so an average never drifts with the drawing.
 */
export const maxTrackPoints = 1500;
export const maxRoutePoints = 1200;

export const trackSeriesKeySchema = z.enum(['speed', 'heartRate', 'cadence', 'power', 'elevation']);
export type TrackSeriesKey = z.infer<typeof trackSeriesKeySchema>;

export const trackSeriesSchema = z
  .object({
    key: trackSeriesKeySchema,
    /** One value per grid point; null is a dropout and must be drawn as a break. */
    values: z.array(z.number().nullable()).max(maxTrackPoints),
    /** Measured over the whole recording, never over the drawn points. */
    average: z.number().nullable(),
    minimum: z.number().nullable(),
    maximum: z.number().nullable(),
    /** Seconds the sensor actually reported, and seconds it did not. */
    recordedSeconds: z.number().int().nonnegative(),
    dropoutSeconds: z.number().int().nonnegative(),
  })
  .strict();
export type TrackSeries = z.infer<typeof trackSeriesSchema>;

/** A stretch where one sensor said nothing while the recording went on, for the hatched band. */
export const trackDropoutSchema = z
  .object({
    key: trackSeriesKeySchema,
    fromSeconds: z.number().int().nonnegative(),
    toSeconds: z.number().int().nonnegative(),
  })
  .strict();

/**
 * A stretch the recording did not cover at all: the rider stopped and the device stopped with
 * them. It is not a sensor fault, so it is told apart from a dropout and drawn as nothing more
 * than the break it already makes in every line.
 */
export const trackPauseSchema = z
  .object({
    fromSeconds: z.number().int().nonnegative(),
    toSeconds: z.number().int().nonnegative(),
  })
  .strict();
export type TrackPause = z.infer<typeof trackPauseSchema>;

/** How many points a lap's micro-profile carries: enough for its shape at a thumbnail's width. */
export const lapProfilePoints = 24;

export const trackLapSchema = z
  .object({
    number: z.number().int().positive(),
    seconds: z.number().int().nonnegative(),
    distanceMeters: z.number().nonnegative().nullable(),
    averageSpeedMps: z.number().nonnegative().nullable(),
    maxSpeedMps: z.number().nonnegative().nullable(),
    averageHeartRateBpm: z.number().nullable(),
    maxHeartRateBpm: z.number().nullable(),
    averagePowerWatts: z.number().nullable(),
    elevationGainMeters: z.number().nullable(),
    /** Where the lap ended against where it started: what tells a climb from a descent. */
    elevationChangeMeters: z.number().nullable(),
    /**
     * The shape of the ground the lap went over, evenly sampled in metres.
     *
     * An average gradient says a lap climbed; it cannot say whether that was one steady drag
     * or two walls with a valley between them. Every lap is sampled to the same number of
     * points so the column can be drawn on one scale and read down.
     */
    elevationProfile: z.array(z.number()).max(lapProfilePoints).nullable(),
  })
  .strict();
export type TrackLap = z.infer<typeof trackLapSchema>;

export const trackHistogramBinSchema = z
  .object({ from: z.number(), to: z.number(), seconds: z.number().int().nonnegative() })
  .strict();

/**
 * Time in each power zone, with the bounds the athlete's own profile sets. Bounds never come
 * from the provider: two devices disagree about where a zone ends, and the athlete's profile is
 * the one answer this application has.
 */
export const trackPowerZonesSchema = z
  .object({
    ftpWatts: z.number().int().positive(),
    /** Six inclusive upper bounds in watts; a seventh zone sits above the last. */
    upperBoundsWatts: z.array(z.number().int().nonnegative()).length(6),
    secondsPerZone: z.array(z.number().int().nonnegative()).length(7),
    histogram: z.array(trackHistogramBinSchema),
    binWatts: z.number().int().positive(),
    coveredSeconds: z.number().int().nonnegative(),
    withoutReadingSeconds: z.number().int().nonnegative(),
  })
  .strict();

export const trackCadenceSchema = z
  .object({
    histogram: z.array(trackHistogramBinSchema),
    binRpm: z.number().int().positive(),
    /** Averaged over the turning crank only; coasting is reported beside it, not within it. */
    averageRpm: z.number().nullable(),
    coastingSeconds: z.number().int().nonnegative(),
    coveredSeconds: z.number().int().nonnegative(),
  })
  .strict();

export const activityTrackSchema = z
  .object({
    activityId: idSchema,
    startedAt: timestampSchema,
    /** Seconds between the drawn points, which is not the stored sample interval. */
    sampleSeconds: z.number().positive(),
    elapsedSeconds: z.number().int().nonnegative(),
    /** Distance at each drawn point, when the recording carried it; the distance axis needs it. */
    distanceMeters: z.array(z.number().nullable()).max(maxTrackPoints).nullable(),
    series: z.array(trackSeriesSchema),
    dropouts: z.array(trackDropoutSchema).max(200),
    pauses: z.array(trackPauseSchema).max(200),
    /**
     * Seconds the recording measured movement, when it carried speed. The elapsed seconds
     * beside it include the stops, so the two together explain a distance an average speed
     * alone would contradict.
     */
    movingSeconds: z.number().int().nonnegative().nullable(),
    laps: z.array(trackLapSchema).max(1000),
    /** The stored route, thinned for drawing, with the distance each point sits at. */
    route: z
      .array(
        z
          .object({
            latitude: z.number().min(-90).max(90),
            longitude: z.number().min(-180).max(180),
            distanceMeters: z.number().nonnegative(),
          })
          .strict(),
      )
      .max(maxRoutePoints)
      .nullable(),
    powerZones: trackPowerZonesSchema.nullable(),
    cadence: trackCadenceSchema.nullable(),
    /** Why there are no power zones, in the athlete's words. Null when there are. */
    powerZonesUnavailable: z.string().max(200).nullable(),
  })
  .strict();
export type ActivityTrack = z.infer<typeof activityTrackSchema>;
