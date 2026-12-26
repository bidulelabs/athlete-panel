import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  defaultBikeSetup,
  rollingResistanceByTerrain,
  weatherStaleHours,
  type RaceWeatherReading,
  type WeatherHour,
} from '@athlete-panel/contracts';
import {
  airDensityAtTemperature,
  bearingBetween,
  fluidMillilitresPerHour,
  forecastPointOf,
  hourAt,
  readingIsPrediction,
  readingIsStale,
  sectionBearings,
  sectionElevations,
  weatherForSections,
  windComponents,
  readingMatchesCourse,
} from '../../plugins/race-analysis/weather';
import {
  forecastHost,
  forecastRequestUrl,
  readingFromPayload,
} from '../../plugins/race-analysis/forecast-source';
import {
  coverageWords,
  finishDifference,
  forecastPrivacyNotice,
  predictionWords,
  staleNow,
  staleWords,
  summaryWords,
  unsavedEditsSentence,
  windWords,
} from '../../plugins/race-analysis/forecast-lines';
import { physicsFor, speedForPower } from '../../plugins/race-analysis/pacing';
import { pacingTrack, sectionIdFor } from '../fixtures/power';

const course = () =>
  pacingTrack([
    { lengthMeters: 8000, ascentMeters: 600 },
    { lengthMeters: 6000, descentMeters: 500 },
    { lengthMeters: 10000, ascentMeters: 60, descentMeters: 60 },
    { lengthMeters: 7000, ascentMeters: 400 },
  ]);

const hour = (overrides: Partial<WeatherHour> = {}): WeatherHour => ({
  at: '2026-07-04T08:00:00.000Z',
  temperatureCelsius: 20,
  windSpeedKmh: 20,
  windFromDegrees: 0,
  rainProbabilityPercent: 10,
  ...overrides,
});
const reading = (overrides: Partial<RaceWeatherReading> = {}): RaceWeatherReading => ({
  provider: 'open-meteo',
  readAt: '2026-07-04T06:00:00.000Z',
  latitude: 45.2,
  longitude: 6.1,
  hours: [hour(), hour({ at: '2026-07-04T09:00:00.000Z', temperatureCelsius: 26 })],
  ...overrides,
});

describe('the air the rider meets', () => {
  it('thins with altitude and with heat', () => {
    const seaLevelMild = airDensityAtTemperature(0, 15);
    expect(seaLevelMild).toBeCloseTo(1.225, 2);
    expect(airDensityAtTemperature(2000, 15)).toBeLessThan(seaLevelMild);
    expect(airDensityAtTemperature(0, 35)).toBeLessThan(seaLevelMild);
    // Thinner air is faster for the same watts, which is why the figure is stated.
    const physics = physicsFor(defaultBikeSetup, seaLevelMild);
    const thin = physicsFor(defaultBikeSetup, airDensityAtTemperature(2000, 15));
    const rolling = rollingResistanceByTerrain[1]!;
    expect(speedForPower(thin, 0, rolling, 250)).toBeGreaterThan(
      speedForPower(physics, 0, rolling, 250),
    );
  });
});

describe('wind along the way', () => {
  it('reads a wind from where the rider is heading as a headwind', () => {
    const north = windComponents(0, hour({ windFromDegrees: 0, windSpeedKmh: 20 }));
    expect(north.headwindKmh).toBeCloseTo(20, 1);
    expect(north.crosswindKmh).toBeCloseTo(0, 1);
    const behind = windComponents(0, hour({ windFromDegrees: 180, windSpeedKmh: 20 }));
    expect(behind.headwindKmh).toBeCloseTo(-20, 1);
    const across = windComponents(0, hour({ windFromDegrees: 90, windSpeedKmh: 20 }));
    expect(across.headwindKmh).toBeCloseTo(0, 1);
    expect(across.crosswindKmh).toBeCloseTo(20, 1);
  });

  it('slows the same watts into a headwind and speeds them with a tailwind', () => {
    const physics = physicsFor(defaultBikeSetup, 1.225);
    const rolling = rollingResistanceByTerrain[1]!;
    const still = speedForPower(physics, 0, rolling, 250);
    expect(speedForPower(physics, 0, rolling, 250, 20 / 3.6)).toBeLessThan(still);
    expect(speedForPower(physics, 0, rolling, 250, -20 / 3.6)).toBeGreaterThan(still);
  });

  it('is pushed along by a tailwind faster than the rider, with no watts at all', () => {
    const physics = physicsFor(defaultBikeSetup, 1.225);
    const pushed = speedForPower(physics, 0, rollingResistanceByTerrain[1]!, 0, -40 / 3.6);
    expect(pushed).toBeGreaterThan(0);
  });

  it('names the wind in words, not by sign alone', () => {
    expect(windWords({ headwindKmh: 18, crosswindKmh: 2 })).toBe('18 km/h headwind');
    expect(windWords({ headwindKmh: -18, crosswindKmh: 2 })).toBe('18 km/h tailwind');
    expect(windWords({ headwindKmh: 0.4, crosswindKmh: 1 })).toBe('No wind along the way');
    expect(windWords({ headwindKmh: 10, crosswindKmh: 12 })).toBe(
      '10 km/h headwind, 12 km/h across',
    );
  });
});

describe('the bearing of a section', () => {
  it('is the straight line from where it starts to where it ends', () => {
    expect(
      bearingBetween({ latitude: 45, longitude: 6 }, { latitude: 46, longitude: 6 }),
    ).toBeCloseTo(0, 0);
    expect(
      bearingBetween({ latitude: 45, longitude: 6 }, { latitude: 45, longitude: 7 }),
    ).toBeCloseTo(90, 0);
  });

  it('is read for every section of a course, with its middle elevation', () => {
    const track = course();
    const bearings = sectionBearings(track);
    const elevations = sectionElevations(track);
    for (const section of track.sections) {
      expect(bearings[section.id]).toBeTypeOf('number');
      expect(elevations[section.id]).toBeTypeOf('number');
    }
  });
});

describe('the forecast hour a section meets', () => {
  it('takes the nearest hour within two hours and nothing further', () => {
    expect(hourAt(reading(), '2026-07-04T08:20:00.000Z')?.temperatureCelsius).toBe(20);
    expect(hourAt(reading(), '2026-07-04T08:40:00.000Z')?.temperatureCelsius).toBe(26);
    expect(hourAt(reading(), '2026-07-06T08:00:00.000Z')).toBeNull();
  });

  it('is left out of the plan when the forecast does not reach the race', () => {
    const track = course();
    const sections = track.sections.map((section, index) => ({
      id: section.id,
      arrivalSeconds: (index + 1) * 600,
      seconds: 600,
    }));
    expect(
      weatherForSections({
        track,
        sections,
        reading: reading(),
        startedAt: '2027-07-04T06:00:00.000Z',
      }),
    ).toEqual([]);
  });

  it('gives each section its hour, its wind along the way and its own air', () => {
    const track = course();
    const sections = track.sections.map((section, index) => ({
      id: section.id,
      arrivalSeconds: (index + 1) * 1800,
      seconds: 1800,
    }));
    const weather = weatherForSections({
      track,
      sections,
      reading: reading(),
      startedAt: '2026-07-04T07:30:00.000Z',
    });
    expect(weather.length).toBe(sections.length);
    expect(weather[0]!.sectionId).toBe(sectionIdFor(0));
    for (const entry of weather) {
      expect(entry.airDensityKgPerM3).toBeGreaterThan(0.9);
      expect(entry.airDensityKgPerM3).toBeLessThan(1.3);
      expect(Math.abs(entry.headwindKmh)).toBeLessThanOrEqual(20.1);
    }
  });
});

describe('what a race switch says it would drop', () => {
  it('reads as a sentence whether there are one, two or three kinds of unsaved work', () => {
    expect(unsavedEditsSentence(['course changes', false, null])).toBe('course changes');
    expect(unsavedEditsSentence(['course changes', 'preparation', false])).toBe(
      'course changes and preparation',
    );
    expect(unsavedEditsSentence(['course changes', 'preparation', 'pacing entries'])).toBe(
      'course changes, preparation and pacing entries',
    );
    // Nothing unsaved says nothing, and the caller asks no question at all.
    expect(unsavedEditsSentence([false, null, undefined])).toBe('');
  });
});

describe('what the owner is told', () => {
  it('names the host, what leaves the browser and what does not', () => {
    const notice = forecastPrivacyNotice({ latitude: 45.21, longitude: 6.09 });
    expect(notice).toContain(forecastHost);
    expect(notice).toContain('IP address');
    expect(notice).toContain('user agent');
    expect(notice).toContain('45.21, 6.09');
    expect(notice).toContain('no cookie');
    expect(notice).toContain('Nothing is requested while this is off');
    expect(notice).toContain('never makes the request itself');
  });

  it('marks a forecast stale rather than quietly reusing it', () => {
    const old = reading({ readAt: '2026-07-01T06:00:00.000Z' });
    expect(readingIsStale(old, '2026-07-04T06:00:00.000Z')).toBe(true);
    expect(readingIsStale(reading(), '2026-07-04T08:00:00.000Z')).toBe(false);
    expect(staleWords({ stale: true, reading: old, started: false })).toContain(
      String(weatherStaleHours),
    );
    expect(staleWords({ stale: false, reading: reading(), started: false })).toContain(
      'Open-Meteo',
    );
    // A race already ridden cannot act on staleness: it is dated in full instead, with no
    // instruction to replace the very reading its plan was solved with.
    const ridden = staleWords({ stale: true, reading: old, started: true });
    expect(ridden).not.toContain('Read it again');
    expect(ridden).toContain(old.readAt.slice(0, 10));
    expect(staleNow({ stale: true, started: true })).toBe(false);
    expect(staleNow({ stale: true, started: false })).toBe(true);
  });

  it('states the finish with the forecast against the finish without it', () => {
    expect(finishDifference({ secondsWithoutWeather: 3600, secondsWithWeather: 4200 }).words).toBe(
      '10 min slower than still air at 15 °C',
    );
    expect(finishDifference({ secondsWithoutWeather: 3600, secondsWithWeather: 3000 }).words).toBe(
      '10 min faster than still air at 15 °C',
    );
    expect(finishDifference({ secondsWithoutWeather: 3600, secondsWithWeather: 3601 }).words).toBe(
      'the same finish as still air at 15 °C',
    );
  });

  it('says how many sections the forecast covers', () => {
    expect(coverageWords({ sections: [] }, 4)).toContain('0 of 4');
    expect(coverageWords({ sections: [1, 2, 3, 4] as never }, 4)).toContain('All 4 sections');
  });

  it('calls the fluid figure an assumption and keeps it bounded', () => {
    expect(fluidMillilitresPerHour(10)).toBe(500);
    expect(fluidMillilitresPerHour(30)).toBe(1025);
    expect(fluidMillilitresPerHour(45)).toBe(1200);
  });
});

describe('the request the browser makes', () => {
  it('asks one host for one rounded point and the four figures named on screen', () => {
    const url = new URL(forecastRequestUrl({ latitude: 45.2134, longitude: 6.0987 }));
    expect(url.origin).toBe('https://api.open-meteo.com');
    expect(url.pathname).toBe('/v1/forecast');
    expect(url.searchParams.get('latitude')).toBe('45.21');
    expect(url.searchParams.get('longitude')).toBe('6.10');
    expect(url.searchParams.get('hourly')).toBe(
      'temperature_2m,wind_speed_10m,wind_direction_10m,precipitation_probability',
    );
    expect(url.search).not.toContain('name');
    expect(url.search).not.toContain('athlete');
  });

  it('reads one point for the whole course, from the middle of the route', () => {
    const point = forecastPointOf(course());
    expect(point!.latitude).toBe(Number(point!.latitude.toFixed(2)));
    expect(point!.longitude).toBe(Number(point!.longitude.toFixed(2)));
  });

  it('drops an hour the provider leaves incomplete rather than filling it with a zero', () => {
    const result = readingFromPayload(
      {
        hourly: {
          time: ['2026-07-04T08:00', '2026-07-04T09:00'],
          temperature_2m: [18, 19],
          wind_speed_10m: [12, null],
          wind_direction_10m: [200, 210],
          precipitation_probability: [5, 10],
        },
      },
      { latitude: 45.2, longitude: 6.1 },
      '2026-07-04T06:00:00.000Z',
    );
    expect(result.hours).toHaveLength(1);
    expect(result.hours[0]!.at).toBe('2026-07-04T08:00:00.000Z');
    expect(result.provider).toBe('open-meteo');
  });
});

describe('the shipped policy', () => {
  it('lets the browser reach the forecast host and nowhere else', () => {
    const policy = readFileSync('Caddyfile', 'utf8').match(
      /Content-Security-Policy "([^"]+)"/,
    )![1]!;
    expect(policy.split('; ')).toContain(`connect-src 'self' https://${forecastHost}`);
    expect(policy).toContain("default-src 'self'");
    expect(readFileSync('Caddyfile', 'utf8')).toContain('Referrer-Policy same-origin');
  });
});

describe('a reading that belongs to another course', () => {
  it('matches the course it was read for, within the rounding it is stored at', () => {
    const point = { latitude: 45.91, longitude: 6.87 };
    expect(readingMatchesCourse({ latitude: 45.91, longitude: 6.87 }, point)).toBe(true);
    expect(readingMatchesCourse({ latitude: 45.93, longitude: 6.89 }, point)).toBe(true);
  });

  it('does not match a course in another place', () => {
    const point = { latitude: 45.91, longitude: 6.87 };
    // A replacement course a valley away, or a different race entirely.
    expect(readingMatchesCourse({ latitude: 46.52, longitude: 6.63 }, point)).toBe(false);
    expect(readingMatchesCourse({ latitude: 45.91, longitude: 7.4 }, point)).toBe(false);
  });
});

describe('a forecast read after the gun', () => {
  const startedAt = Date.parse('2026-07-04T07:00:00.000Z');

  it('counts only a forecast read before the start as a prediction', () => {
    expect(readingIsPrediction(reading(), startedAt)).toBe(true);
    expect(readingIsPrediction({ readAt: '2026-07-04T07:00:00.000Z' }, startedAt)).toBe(false);
    expect(readingIsPrediction({ readAt: '2026-07-04T09:30:00.000Z' }, startedAt)).toBe(false);
  });

  it('says in words which of the two it is, once the race has started', () => {
    expect(predictionWords({ prediction: true, started: true })).toContain('forecast of this race');
    expect(predictionWords({ prediction: false, started: true })).toContain('already met');
    expect(predictionWords({ prediction: false, started: true })).not.toContain(
      'forecast of this race',
    );
  });

  it('says nothing about a reading for a race still to come, where it could be nothing else', () => {
    expect(predictionWords({ prediction: true, started: false })).toBeNull();
    // A reading cannot follow a start that has not happened, but the warning never goes quiet.
    expect(predictionWords({ prediction: false, started: false })).toContain('already met');
  });
});

describe('the forecast on a race Overview', () => {
  const summary = {
    provider: 'open-meteo',
    readAt: '2026-07-04T06:00:00.000Z',
    stale: false,
    prediction: true,
    started: false,
    sectionsCovered: 4,
    sectionCount: 4,
    secondsWithoutWeather: 3600,
    secondsWithWeather: 4200,
  } as const;

  it('states the effect on the finish and how much of the course it covers', () => {
    expect(summaryWords(summary)).toBe(
      '10 min slower than still air at 15 °C, over all 4 sections.',
    );
    expect(summaryWords({ ...summary, sectionsCovered: 2 })).toContain('over 2 of 4 sections');
    expect(summaryWords({ ...summary, secondsWithWeather: 3600 })).toContain(
      'the same finish as still air',
    );
  });

  it('carries no coordinates: the point a forecast was read for stays on Pacing', () => {
    expect(Object.keys(summary)).not.toContain('latitude');
    expect(Object.keys(summary)).not.toContain('longitude');
    expect(summaryWords(summary)).not.toContain('45.');
  });
});

describe('the forecast and the agents', () => {
  it('keeps every forecast surface to the owner session', async () => {
    const plugin = (await import('../../plugins/race-analysis/server')).default;
    for (const name of ['race-weather', 'weather-overview', 'pacing'] as const)
      for (const actor of ['agent', 'worker', 'public'] as const)
        await expect(
          plugin.operations[name]!({ raceId: '11400000-0000-4000-8000-000000000001' }, {
            actor,
          } as never),
        ).rejects.toMatchObject({ code: 'owner_required' });
  });

  it('exposes no forecast on the entry Agent Bridge reads this plugin through', async () => {
    const shared = await import('../../plugins/race-analysis/public/server');
    const exported = Object.keys(shared).join(' ').toLowerCase();
    expect(exported).not.toContain('weather');
    expect(exported).not.toContain('forecast');
    expect(exported).not.toContain('pacing');
  });
});
