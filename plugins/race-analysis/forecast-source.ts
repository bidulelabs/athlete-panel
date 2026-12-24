import {
  raceWeatherReadingSchema,
  weatherForecastDays,
  type RaceWeatherReading,
} from '@athlete-panel/contracts';

/**
 * The forecast host. The request is made by the browser, only once the owner turns the
 * forecast on for that browser, and never by the server.
 * [ADR 067](../../docs/decisions/067-race-weather-forecast.md)
 */
export const forecastSource = {
  provider: 'open-meteo' as const,
  origin: 'https://api.open-meteo.com',
  path: '/v1/forecast',
  attribution: 'Open-Meteo',
  licenceName: 'CC BY 4.0',
  licenceUrl: 'https://open-meteo.com/en/license',
};
export const forecastHost = new URL(forecastSource.origin).host;

/** Everything the request carries, in the order the notice beside the checkbox names it. */
export const forecastQueryFields = [
  'temperature_2m',
  'wind_speed_10m',
  'wind_direction_10m',
  'precipitation_probability',
] as const;

export function forecastRequestUrl({
  latitude,
  longitude,
}: {
  latitude: number;
  longitude: number;
}) {
  const url = new URL(forecastSource.path, forecastSource.origin);
  // Coordinates are rounded to about a kilometre: the forecast does not resolve finer, and
  // a rounded point says less about where exactly the course runs.
  url.searchParams.set('latitude', latitude.toFixed(2));
  url.searchParams.set('longitude', longitude.toFixed(2));
  url.searchParams.set('hourly', forecastQueryFields.join(','));
  url.searchParams.set('windspeed_unit', 'kmh');
  url.searchParams.set('timezone', 'UTC');
  url.searchParams.set('forecast_days', String(weatherForecastDays));
  return url.toString();
}

type HourlyPayload = {
  hourly?: {
    time?: unknown;
    temperature_2m?: unknown;
    wind_speed_10m?: unknown;
    wind_direction_10m?: unknown;
    precipitation_probability?: unknown;
  };
};

const numbers = (value: unknown) =>
  Array.isArray(value) ? value.map((entry) => (typeof entry === 'number' ? entry : null)) : [];

/**
 * The provider's answer as a reading this application stores. An hour missing any of the
 * four figures is dropped rather than filled in with a zero.
 */
export function readingFromPayload(
  payload: unknown,
  point: { latitude: number; longitude: number },
  readAt: string,
): RaceWeatherReading {
  const hourly = (payload as HourlyPayload).hourly ?? {};
  const times = Array.isArray(hourly.time) ? hourly.time : [];
  const temperature = numbers(hourly.temperature_2m);
  const speed = numbers(hourly.wind_speed_10m);
  const direction = numbers(hourly.wind_direction_10m);
  const rain = numbers(hourly.precipitation_probability);
  const hours = times.flatMap((time, index) => {
    const values = [temperature[index], speed[index], direction[index], rain[index]];
    if (typeof time !== 'string' || values.some((value) => value === null || value === undefined))
      return [];
    return [
      {
        // The provider answers in UTC without a zone marker when asked for UTC.
        at: new Date(`${time}${time.endsWith('Z') ? '' : 'Z'}`).toISOString(),
        temperatureCelsius: values[0]!,
        windSpeedKmh: Math.max(0, values[1]!),
        windFromDegrees: ((values[2]! % 360) + 360) % 360,
        rainProbabilityPercent: Math.min(100, Math.max(0, values[3]!)),
      },
    ];
  });
  return raceWeatherReadingSchema.parse({
    provider: forecastSource.provider,
    readAt,
    latitude: Number(point.latitude.toFixed(2)),
    longitude: Number(point.longitude.toFixed(2)),
    hours,
  });
}
