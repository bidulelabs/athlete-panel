import { z } from 'zod';
import { timestampSchema } from './domain';

/**
 * The forecast is read by the browser, never by the server, and only after the owner turns
 * it on for that browser. [ADR 065](../../../docs/decisions/065-race-weather-forecast.md)
 */
export const weatherProviders = ['open-meteo'] as const;
export type WeatherProvider = (typeof weatherProviders)[number];
export const weatherProviderNames: Record<WeatherProvider, string> = {
  'open-meteo': 'Open-Meteo',
};

/** A forecast older than this is marked stale rather than quietly reused. */
export const weatherStaleHours = 12;
/** Beyond this many days ahead no provider gives an hour-by-hour forecast worth reading. */
export const weatherForecastDays = 16;

const celsius = z.number().finite().min(-60).max(60);
const kmh = z.number().finite().nonnegative().max(300);

/** One hour of the forecast at one point of the course. */
export const weatherHourSchema = z
  .object({
    /** The hour this row describes, as an instant. */
    at: timestampSchema,
    temperatureCelsius: celsius,
    windSpeedKmh: kmh,
    /** Where the wind comes from, in degrees clockwise from north. */
    windFromDegrees: z.number().finite().min(0).max(360),
    rainProbabilityPercent: z.number().finite().min(0).max(100),
  })
  .strict();
export type WeatherHour = z.infer<typeof weatherHourSchema>;

export const maxWeatherHours = 24 * weatherForecastDays;
export const raceWeatherReadingSchema = z
  .object({
    provider: z.enum(weatherProviders),
    /** When this forecast was read, so a stale one can say so. */
    readAt: timestampSchema,
    /** The point the forecast was read for: one request for the whole course. */
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    hours: z.array(weatherHourSchema).min(1).max(maxWeatherHours),
  })
  .strict();
export type RaceWeatherReading = z.infer<typeof raceWeatherReadingSchema>;

/** The weather at one section, at the hour the plan says the athlete passes it. */
export const sectionWeatherSchema = z
  .object({
    sectionId: z.uuid(),
    at: timestampSchema,
    temperatureCelsius: celsius,
    /** Along the direction of travel: positive is a headwind, negative a tailwind. */
    headwindKmh: z.number().finite().min(-300).max(300),
    crosswindKmh: kmh,
    rainProbabilityPercent: z.number().finite().min(0).max(100),
    /** The section's own bearing, in degrees clockwise from north. */
    bearingDegrees: z.number().finite().min(0).max(360),
    airDensityKgPerM3: z.number().positive(),
  })
  .strict();
export type SectionWeather = z.infer<typeof sectionWeatherSchema>;

/**
 * Drinking rises with temperature. A product assumption stated on screen, not a
 * measurement, and deliberately coarse: millilitres an hour above a mild baseline.
 */
export const fluidBaselineMillilitresPerHour = 500;
export const fluidPerDegreeAboveBaseline = 35;
export const fluidBaselineCelsius = 15;
export const maxFluidMillilitresPerHour = 1200;

export const raceWeatherSchema = z
  .object({
    reading: raceWeatherReadingSchema,
    /** True once the reading is older than the stated window. */
    stale: z.boolean(),
    /**
     * True only while the forecast was read **before** the race started. A forecast read
     * on the day, after the gun, describes weather already met: it may still be shown, but
     * it is not a prediction of the race and never counts as one.
     */
    prediction: z.boolean(),
    /**
     * The race has begun, by its own start instant in the athlete's timezone — not by the
     * calendar date, which turns true at midnight and would call an afternoon race started
     * all morning. Every surface reads this one value, so the wording cannot differ between
     * the plan's own explanations and the panel above them.
     */
    started: z.boolean(),
    sections: z.array(sectionWeatherSchema).max(200),
    /** The finish the plan gives without weather, for comparison with the one it gives with it. */
    secondsWithoutWeather: z.number().finite().nonnegative(),
    secondsWithWeather: z.number().finite().nonnegative(),
    fluidMillilitresPerHour: z.number().int().nonnegative(),
    explanations: z.array(z.string()),
  })
  .strict();
export type RaceWeather = z.infer<typeof raceWeatherSchema>;

export const raceWeatherSaveSchema = z
  .object({
    raceId: z.uuid(),
    expectedRevision: z.number().int().nonnegative(),
    idempotencyKey: z.uuid(),
    reading: raceWeatherReadingSchema,
  })
  .strict();
export type RaceWeatherSave = z.infer<typeof raceWeatherSaveSchema>;

/**
 * The forecast in one line, for a screen that shows the race without its pacing plan. It
 * carries no hour rows and no coordinates: the point a forecast was read for belongs on the
 * Pacing tab, beside the sentence that says what leaves the browser.
 */
export const raceWeatherSummarySchema = z
  .object({
    provider: z.enum(weatherProviders),
    readAt: timestampSchema,
    stale: z.boolean(),
    prediction: z.boolean(),
    /**
     * The race has begun, by its own start instant in the athlete's timezone — not by the
     * calendar date, which turns true at midnight and would call an afternoon race started
     * all morning. Every surface reads this one value, so the wording cannot differ between
     * the plan's own explanations and the panel above them.
     */
    started: z.boolean(),
    /** How many of the plan's sections carry a forecast hour, out of how many there are. */
    sectionsCovered: z.number().int().nonnegative(),
    sectionCount: z.number().int().nonnegative(),
    secondsWithoutWeather: z.number().finite().nonnegative(),
    secondsWithWeather: z.number().finite().nonnegative(),
  })
  .strict();
export type RaceWeatherSummary = z.infer<typeof raceWeatherSummarySchema>;

/** What a race's Overview says about the forecast, with nothing read yet. */
export const raceWeatherOverviewSchema = z
  .object({
    race: z.object({ id: z.uuid() }).strict(),
    /** Null while no forecast was read, or none applies to the course as it stands. */
    summary: raceWeatherSummarySchema.nullable(),
    /** Why there is no summary, in the athlete's own terms. */
    reasons: z.array(z.string()),
  })
  .strict();
export type RaceWeatherOverview = z.infer<typeof raceWeatherOverviewSchema>;
