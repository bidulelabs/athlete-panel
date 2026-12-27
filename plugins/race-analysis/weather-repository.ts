import {
  raceWeatherReadingSchema,
  type RaceWeatherReading,
  type WeatherHour,
} from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';

type WeatherRow = {
  provider: string;
  read_at: Date | string;
  latitude: number;
  longitude: number;
  hours: WeatherHour[];
};

const asInstant = (value: Date | string) =>
  typeof value === 'string' ? new Date(value).toISOString() : value.toISOString();

/** The forecast a browser last read for this race, or null when none was ever read. */
export async function readRaceWeather(
  raceId: string,
  tx: Transaction,
): Promise<RaceWeatherReading | null> {
  const [row] = await tx<WeatherRow[]>`select provider,read_at,latitude,longitude,hours
    from race_analysis.race_weather where race_id=${raceId}`;
  if (!row) return null;
  return raceWeatherReadingSchema.parse({
    provider: row.provider,
    readAt: asInstant(row.read_at),
    latitude: Number(row.latitude),
    longitude: Number(row.longitude),
    hours: row.hours,
  });
}

export async function writeRaceWeather(
  raceId: string,
  reading: RaceWeatherReading,
  tx: Transaction,
) {
  await tx`insert into race_analysis.race_weather(race_id,provider,read_at,latitude,longitude,hours)
    values(${raceId},${reading.provider},${reading.readAt},${reading.latitude},${reading.longitude},${tx.json(reading.hours as never)})
    on conflict(race_id) do update set provider=excluded.provider,read_at=excluded.read_at,
      latitude=excluded.latitude,longitude=excluded.longitude,hours=excluded.hours`;
}

export async function removeRaceWeather(raceId: string, tx: Transaction) {
  await tx`delete from race_analysis.race_weather where race_id=${raceId}`;
}
