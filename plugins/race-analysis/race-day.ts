import type { CourseEstimate, CourseSection, RacePlan } from '@athlete-panel/contracts';

export type TimedSection = Omit<CourseSection, 'id'>;

type RaceDay = Pick<RacePlan, 'startTime' | 'finishCutoff' | 'stations'>;
type Station = RacePlan['stations'][number];
type Cutoff = RacePlan['finishCutoff'];

export const secondsAfterMidnight = (time: string) =>
  Number(time.slice(0, 2)) * 3600 + Number(time.slice(3)) * 60;
export const cutoffToSeconds = (cutoff: Cutoff) =>
  cutoff && cutoff.dayOffset * 86400 + secondsAfterMidnight(cutoff.time);
const sectionFraction = (section: TimedSection, fromMeters: number, toMeters: number) =>
  Math.max(
    0,
    (Math.min(toMeters, section.toMeters) - Math.max(fromMeters, section.fromMeters)) /
      (section.toMeters - section.fromMeters),
  );
export const movingSecondsBetween = (
  estimate: CourseEstimate | null,
  sections: readonly TimedSection[],
  fromMeters: number,
  toMeters: number,
) =>
  estimate &&
  sections.reduce(
    (sum, section) =>
      sum +
      estimate.sectionSeconds[section.index]! * sectionFraction(section, fromMeters, toMeters),
    0,
  );
export const movingTimeRange = (estimate: CourseEstimate, movingSecondsFromStart: number) => ({
  seconds: movingSecondsFromStart,
  lowSeconds: (movingSecondsFromStart * estimate.lowSeconds) / estimate.seconds,
  highSeconds: (movingSecondsFromStart * estimate.highSeconds) / estimate.seconds,
});
const courseLength = (sections: readonly TimedSection[]) => sections.at(-1)?.toMeters ?? null;
const isBeyondCourse = (station: Station, sections: readonly TimedSection[]) => {
  const courseMeters = courseLength(sections);
  return courseMeters !== null && station.distanceMeters > courseMeters;
};
const stopSecondsOnCourse = (sections: readonly TimedSection[], stations: readonly Station[]) =>
  stations
    .filter((station) => !isBeyondCourse(station, sections))
    .reduce((sum, station) => sum + station.stopSeconds, 0);

export function adjustedEstimate(
  estimate: CourseEstimate | null,
  { effortPercent, weatherPercent }: Pick<RacePlan, 'effortPercent' | 'weatherPercent'>,
) {
  const factor = (1 + effortPercent / 100) * (1 + weatherPercent / 100);
  if (!estimate || factor === 1) return estimate;
  return {
    ...estimate,
    seconds: estimate.seconds * factor,
    lowSeconds: estimate.lowSeconds * factor,
    highSeconds: estimate.highSeconds * factor,
    sectionSeconds: estimate.sectionSeconds.map((seconds) => seconds * factor),
  };
}

export function stationArrivals(
  estimate: CourseEstimate | null,
  sections: readonly TimedSection[],
  { startTime, finishCutoff, stations }: RaceDay,
) {
  const courseMeters = courseLength(sections);
  const plannedStopSeconds = stopSecondsOnCourse(sections, stations);
  const stopSecondsBefore = (meters: number) =>
    stopSecondsOnCourse(
      sections,
      stations.filter((station) => station.distanceMeters < meters),
    );
  const startSeconds = startTime === null ? null : secondsAfterMidnight(startTime);
  const secondsBetween = (fromMeters: number, toMeters: number) =>
    movingSecondsBetween(estimate, sections, fromMeters, toMeters);
  const arrivalRange = (movingSecondsFromStart: number, offsetSeconds: number) => {
    const range = movingTimeRange(estimate!, movingSecondsFromStart);
    return {
      seconds: offsetSeconds + range.seconds,
      lowSeconds: offsetSeconds + range.lowSeconds,
      highSeconds: offsetSeconds + range.highSeconds,
    };
  };
  const arrival = (movingSecondsFromStart: number | null, stopSeconds: number, cutoff: Cutoff) => {
    const timeOfDay =
      movingSecondsFromStart !== null && startSeconds !== null
        ? arrivalRange(movingSecondsFromStart, startSeconds + stopSeconds)
        : null;
    const cutoffSeconds = cutoffToSeconds(cutoff);
    return {
      fromStart:
        movingSecondsFromStart === null ? null : arrivalRange(movingSecondsFromStart, stopSeconds),
      timeOfDay,
      cutoffSeconds,
      cutoffMarginSeconds:
        timeOfDay && cutoffSeconds !== null ? cutoffSeconds - timeOfDay.highSeconds : null,
    };
  };
  const legBoundaryMeters = [
    0,
    ...stations
      .filter((station) => !isBeyondCourse(station, sections))
      .map((station) => station.distanceMeters),
    ...(courseMeters === null ? [] : [courseMeters]),
  ];
  const legs = legBoundaryMeters
    .slice(1)
    .map((toMeters, index) => ({ fromMeters: legBoundaryMeters[index]!, toMeters }))
    .filter((leg) => leg.toMeters > leg.fromMeters)
    .map(({ fromMeters, toMeters }) => {
      const legSections = sections.filter(
        (section) => sectionFraction(section, fromMeters, toMeters) > 0,
      );
      return {
        fromMeters,
        toMeters,
        ascentMeters:
          legSections.length && legSections.every((section) => section.ascentMeters !== null)
            ? legSections.reduce(
                (sum, section) =>
                  sum + section.ascentMeters! * sectionFraction(section, fromMeters, toMeters),
                0,
              )
            : null,
        movingSeconds: secondsBetween(fromMeters, toMeters),
      };
    });
  return {
    stations: stations.map((station) => {
      const beyondCourse = isBeyondCourse(station, sections);
      return {
        station,
        beyondCourse,
        ...arrival(
          beyondCourse ? null : secondsBetween(0, station.distanceMeters),
          stopSecondsBefore(station.distanceMeters),
          station.cutoff,
        ),
      };
    }),
    finish: {
      distanceMeters: courseMeters,
      ...arrival(estimate?.seconds ?? null, plannedStopSeconds, finishCutoff),
    },
    legs,
    plannedStopSeconds,
    movingSeconds: estimate?.seconds ?? null,
  };
}

export type RaceDayTiming = ReturnType<typeof stationArrivals>;
export type StopArrival = Omit<RaceDayTiming['finish'], 'distanceMeters'>;
