import {
  weatherProviderNames,
  weatherStaleHours,
  type RaceWeather,
  type RaceWeatherSummary,
  type SectionWeather,
} from '@athlete-panel/contracts';
import { forecastHost, forecastQueryFields, forecastSource } from './forecast-source';

/** Exactly what leaves the browser, in the sentence beside the checkbox. */
export const forecastPrivacyNotice = (point: { latitude: number; longitude: number } | null) =>
  `While this is on, this browser requests the hour-by-hour forecast directly from ${forecastHost}. That request carries your IP address, your browser's user agent and one point of the course${
    point
      ? ` (${point.latitude.toFixed(2)}, ${point.longitude.toFixed(2)}, rounded to about a kilometre)`
      : ''
  }. It carries no cookie of this application, no name and no date. Nothing is requested while this is off, and the server of this instance never makes the request itself.`;

export const forecastAttribution = `${forecastSource.attribution} · ${forecastSource.licenceName}`;
export const forecastFieldWords = `temperature, wind speed, wind direction and rain probability (${forecastQueryFields.join(', ')})`;

/** Head or tail, in words and not by sign alone. */
export function windWords(section: Pick<SectionWeather, 'headwindKmh' | 'crosswindKmh'>) {
  const along = Math.abs(section.headwindKmh);
  const direction = section.headwindKmh >= 0 ? 'head' : 'tail';
  const alongWords =
    along < 1 ? 'No wind along the way' : `${along.toFixed(0)} km/h ${direction}wind`;
  return section.crosswindKmh >= 5
    ? `${alongWords}, ${section.crosswindKmh.toFixed(0)} km/h across`
    : alongWords;
}

/** The finish with the forecast against the finish without it, in figures and in words. */
export function finishDifference(
  weather: Pick<RaceWeather, 'secondsWithWeather' | 'secondsWithoutWeather'>,
) {
  const seconds = Math.round(weather.secondsWithWeather - weather.secondsWithoutWeather);
  const minutes = Math.round(Math.abs(seconds) / 60);
  if (minutes === 0) return { seconds, words: 'the same finish as still air at 15 °C' };
  return {
    seconds,
    words: `${minutes} min ${seconds > 0 ? 'slower' : 'faster'} than still air at 15 °C`,
  };
}

/**
 * When the forecast was read, and whether it should be read again. Staleness is advice for a
 * race still to come: telling the owner to read a fresher forecast for a race already ridden
 * would ask them to replace the very reading the plan was solved with. On a race that has
 * come, the reading is dated in full instead, since its hour alone no longer places it.
 */
export function staleWords(weather: Pick<RaceWeather, 'stale' | 'reading' | 'started'>) {
  if (weather.stale && !weather.started)
    return `Read more than ${weatherStaleHours} hours ago. Read it again before you ride on it.`;
  const read = new Date(weather.reading.readAt).toISOString();
  const when = weather.started ? `${read.slice(0, 10)} ${read.slice(11, 16)}` : read.slice(11, 16);
  return `Read ${when} UTC from ${weatherProviderNames[weather.reading.provider]}.`;
}

/**
 * Staleness is only worth marking where it can still be acted on, and `started` is the
 * server's own judgement from the race start instant. A calendar-date comparison in the
 * browser turned true at midnight, so an afternoon race looked started all morning and the
 * refresh prompt vanished while it was still exactly the thing to do.
 */
export const staleNow = (weather: Pick<RaceWeather, 'stale' | 'started'>) =>
  weather.stale && !weather.started;

/** How many sections the forecast actually covers, said plainly rather than assumed. */
export const coverageWords = (weather: Pick<RaceWeather, 'sections'>, sectionCount: number) =>
  weather.sections.length === sectionCount
    ? `All ${sectionCount} sections carry a forecast hour.`
    : `${weather.sections.length} of ${sectionCount} sections carry a forecast hour; the rest are planned in still air at 15 °C.`;

/**
 * Whether this forecast predicted the race or merely describes it. Said in words, because a
 * forecast read after the gun looks exactly like one read the night before.
 *
 * Said only where it distinguishes anything.
 * Before the race there is no other possibility, so the affirmation would be noise; once the
 * race has been ridden it is evidence about the plan, and the warning always speaks.
 */
export const predictionWords = (
  weather: Pick<RaceWeather | RaceWeatherSummary, 'prediction' | 'started'>,
) =>
  weather.prediction
    ? weather.started
      ? 'Read before the start, so it is a forecast of this race.'
      : null
    : 'Read after the start: this describes weather already met, not a prediction of the race.';

/** The forecast in one sentence, for a screen that does not show the plan itself. */
export function summaryWords(summary: RaceWeatherSummary) {
  const seconds = Math.round(summary.secondsWithWeather - summary.secondsWithoutWeather);
  const minutes = Math.round(Math.abs(seconds) / 60);
  const effect =
    minutes === 0
      ? 'the same finish as still air at 15 °C'
      : `${minutes} min ${seconds > 0 ? 'slower' : 'faster'} than still air at 15 °C`;
  const coverage =
    summary.sectionsCovered === summary.sectionCount
      ? `all ${summary.sectionCount} sections`
      : `${summary.sectionsCovered} of ${summary.sectionCount} sections`;
  return `${effect}, over ${coverage}.`;
}

/**
 * Why the forecast cannot be read at this moment, or null when it can.
 *
 * Reading one replans the **saved** settings and rewrites the stored reading, so doing it
 * over unsaved entries used to end with the reload discarding them silently. The entries now
 * survive a reload, and the read waits for them to be saved or discarded.
 */
export const forecastReadBlock = ({
  hasPoint,
  draftPending,
}: {
  hasPoint: boolean;
  draftPending: boolean;
}) => {
  if (!hasPoint) return 'Upload a course before reading a forecast for it.';
  return draftPending
    ? 'Save or discard the entries above first. A forecast is applied to the saved plan, so reading one now would describe a plan you are no longer looking at.'
    : null;
};

/**
 * The unsaved work a race switch would drop, written as a sentence: "course changes and
 * preparation" for two, "course changes, preparation and pacing entries" for three. The
 * owner is asked to approve dropping it, so the list has to read like English however long
 * it is — joining every item with a comma made the two-item case read like a form field.
 */
export function unsavedEditsSentence(parts: readonly (string | false | null | undefined)[]) {
  const named = parts.filter((part): part is string => !!part);
  if (named.length < 2) return named[0] ?? '';
  return `${named.slice(0, -1).join(', ')} and ${named.at(-1)}`;
}
