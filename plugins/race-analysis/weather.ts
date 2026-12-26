import {
  fluidBaselineCelsius,
  fluidBaselineMillilitresPerHour,
  fluidPerDegreeAboveBaseline,
  maxFluidMillilitresPerHour,
  weatherStaleHours,
  type RaceWeatherReading,
  type SectionWeather,
  type WeatherHour,
} from '@athlete-panel/contracts';
import type { CourseTrack } from './estimate';

/** Dry-air gas constant, for the density of air at a temperature and an altitude. */
const dryAirGasConstant = 287.058;
const seaLevelPressurePascals = 101325;
const densityScaleHeightMeters = 8435;
const earthRadiusMeters = 6371000;
const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
const toDegrees = (radians: number) => ((radians * 180) / Math.PI + 360) % 360;

/**
 * Air density at an altitude and a temperature. The pacing plan without weather assumes a
 * 15 °C standard atmosphere; a forecast replaces that assumption with the hour's own figure.
 */
export function airDensityAtTemperature(elevationMeters: number, temperatureCelsius: number) {
  const pressure =
    seaLevelPressurePascals * Math.exp(-Math.max(0, elevationMeters) / densityScaleHeightMeters);
  return pressure / (dryAirGasConstant * (temperatureCelsius + 273.15));
}

/** Bearing from one point to the next, in degrees clockwise from north. */
export function bearingBetween(
  from: { latitude: number; longitude: number },
  to: { latitude: number; longitude: number },
) {
  const fromLatitude = toRadians(from.latitude);
  const toLatitude = toRadians(to.latitude);
  const deltaLongitude = toRadians(to.longitude - from.longitude);
  const y = Math.sin(deltaLongitude) * Math.cos(toLatitude);
  const x =
    Math.cos(fromLatitude) * Math.sin(toLatitude) -
    Math.sin(fromLatitude) * Math.cos(toLatitude) * Math.cos(deltaLongitude);
  return toDegrees(Math.atan2(y, x));
}

/**
 * The bearing of each section: the straight line from where it starts to where it ends. A
 * section that turns back on itself therefore reads as less wind than it holds, which is
 * why the figures are stated per section and not as one number for the race.
 */
export function sectionBearings(track: CourseTrack): Record<string, number> {
  const bearings: Record<string, number> = {};
  for (const section of track.sections) {
    const from = pointAt(track.points, section.fromMeters);
    const to = pointAt(track.points, section.toMeters);
    if (from && to && (from.latitude !== to.latitude || from.longitude !== to.longitude))
      bearings[section.id] = Number(bearingBetween(from, to).toFixed(1));
  }
  return bearings;
}

/** The middle elevation of each section, for the density of the air it rides through. */
export function sectionElevations(track: CourseTrack): Record<string, number> {
  const elevations: Record<string, number> = {};
  for (const section of track.sections) {
    const middle = pointAt(track.points, (section.fromMeters + section.toMeters) / 2);
    if (middle?.elevationMeters != null) elevations[section.id] = middle.elevationMeters;
  }
  return elevations;
}

function pointAt(points: CourseTrack['points'], meters: number) {
  let closest: CourseTrack['points'][number] | null = null;
  for (const point of points)
    if (
      !closest ||
      Math.abs(point.distanceMeters - meters) < Math.abs(closest.distanceMeters - meters)
    )
      closest = point;
  return closest;
}

/**
 * Wind along and across the direction of travel. `windFromDegrees` is where the wind comes
 * from, so a wind from the bearing the rider is heading to is a headwind.
 */
export function windComponents(bearingDegrees: number, hour: WeatherHour) {
  const angle = toRadians(hour.windFromDegrees - bearingDegrees);
  return {
    headwindKmh: Number((hour.windSpeedKmh * Math.cos(angle)).toFixed(1)),
    crosswindKmh: Number(Math.abs(hour.windSpeedKmh * Math.sin(angle)).toFixed(1)),
  };
}

/** The forecast row covering an instant, or the nearest one when the hour is not held. */
export function hourAt(reading: RaceWeatherReading, at: string): WeatherHour | null {
  const wanted = Date.parse(at);
  if (!Number.isFinite(wanted)) return null;
  let closest: WeatherHour | null = null;
  for (const hour of reading.hours)
    if (
      !closest ||
      Math.abs(Date.parse(hour.at) - wanted) < Math.abs(Date.parse(closest.at) - wanted)
    )
      closest = hour;
  // Past the end of the forecast the nearest hour is days away; say nothing rather than
  // pretend the last hour of the forecast describes race day.
  return closest && Math.abs(Date.parse(closest.at) - wanted) <= 3600_000 * 2 ? closest : null;
}

export const readingIsStale = (reading: RaceWeatherReading, now: string) =>
  Date.parse(now) - Date.parse(reading.readAt) > weatherStaleHours * 3600_000;

/**
 * Whether a reading is a forecast of the race or a reading taken once it was under way. Only
 * a forecast read before the start predicted anything; one read afterwards describes weather
 * the athlete had already ridden through, and must not be presented as a prediction — above
 * all not in a review, where it would look like evidence of what was foreseen.
 */
export const readingIsPrediction = (
  reading: Pick<RaceWeatherReading, 'readAt'>,
  startedAtMilliseconds: number,
) => Date.parse(reading.readAt) < startedAtMilliseconds;

/** How much to drink an hour at a temperature. A product assumption, stated on screen. */
export const fluidMillilitresPerHour = (temperatureCelsius: number) =>
  Math.min(
    maxFluidMillilitresPerHour,
    Math.round(
      fluidBaselineMillilitresPerHour +
        Math.max(0, temperatureCelsius - fluidBaselineCelsius) * fluidPerDegreeAboveBaseline,
    ),
  );

export const distanceBetween = (
  from: { latitude: number; longitude: number },
  to: { latitude: number; longitude: number },
) => {
  const deltaLatitude = toRadians(to.latitude - from.latitude);
  const deltaLongitude = toRadians(to.longitude - from.longitude);
  const mean = toRadians((from.latitude + to.latitude) / 2);
  return earthRadiusMeters * Math.hypot(deltaLatitude, deltaLongitude * Math.cos(mean));
};

/**
 * The weather each section meets, at the hour the plan says the athlete is on it. The
 * arrival times come from the plan without weather: a forecast is read once, not re-read
 * for every re-solve.
 */
export function weatherForSections({
  track,
  sections,
  reading,
  startedAt,
}: {
  track: CourseTrack;
  sections: { id: string; arrivalSeconds: number; seconds: number }[];
  reading: RaceWeatherReading;
  startedAt: string;
}): SectionWeather[] {
  const bearings = sectionBearings(track);
  const elevations = sectionElevations(track);
  const start = Date.parse(startedAt);
  return sections.flatMap((section) => {
    const bearingDegrees = bearings[section.id];
    if (bearingDegrees === undefined) return [];
    // The middle of the section is when most of it is ridden.
    const at = new Date(start + (section.arrivalSeconds - section.seconds / 2) * 1000);
    const hour = hourAt(reading, at.toISOString());
    if (!hour) return [];
    const { headwindKmh, crosswindKmh } = windComponents(bearingDegrees, hour);
    return [
      {
        sectionId: section.id,
        at: hour.at,
        temperatureCelsius: hour.temperatureCelsius,
        headwindKmh,
        crosswindKmh,
        rainProbabilityPercent: hour.rainProbabilityPercent,
        bearingDegrees,
        airDensityKgPerM3: Number(
          airDensityAtTemperature(elevations[section.id] ?? 0, hour.temperatureCelsius).toFixed(3),
        ),
      },
    ];
  });
}

/**
 * The one point a forecast is read for: the middle of the course, rounded to about a
 * kilometre. One request for the whole course, and a rounded point says less about where
 * exactly it runs. A course wider than a forecast cell therefore gets one cell's weather,
 * which the plan says on screen.
 */
export function forecastPointOf(track: CourseTrack) {
  const middle = track.points[Math.floor(track.points.length / 2)];
  if (!middle) return null;
  return {
    latitude: Number(middle.latitude.toFixed(2)),
    longitude: Number(middle.longitude.toFixed(2)),
  };
}

/**
 * How far the stored reading's point may sit from the course's own before it is treated as
 * a forecast for somewhere else: about five kilometres, well beyond the rounding the point
 * is stored with and well under the distance between two different races.
 */
export const forecastPointTolerance = 0.05;

/**
 * Whether a stored reading belongs to the course as it stands. Replacing a race's course
 * with one in another valley leaves the old reading in place, keyed only by race: without
 * this, another place's wind and temperature would shape the new course's targets.
 */
export function readingMatchesCourse(
  reading: { latitude: number; longitude: number },
  point: { latitude: number; longitude: number },
) {
  return (
    Math.abs(reading.latitude - point.latitude) <= forecastPointTolerance &&
    Math.abs(reading.longitude - point.longitude) <= forecastPointTolerance
  );
}
