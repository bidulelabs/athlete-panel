const zoneFields = {
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
  hourCycle: 'h23',
} as const;

const wallClockAsUtcMilliseconds = (instantMilliseconds: number, timeZone: string) => {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone, ...zoneFields })
      .formatToParts(instantMilliseconds)
      .map(({ type, value }) => [type, Number(value)]),
  );
  return Date.UTC(
    parts.year!,
    parts.month! - 1,
    parts.day!,
    parts.hour!,
    parts.minute!,
    parts.second!,
  );
};
const midnightAsUtcMilliseconds = (date: string) => Date.parse(`${date}T00:00:00Z`);

export function instantAtLocalTime(date: string, secondsAfterMidnight: number, timeZone: string) {
  const wholeSeconds = Math.floor(secondsAfterMidnight);
  const wall = midnightAsUtcMilliseconds(date) + wholeSeconds * 1000;
  const firstGuess = wall - (wallClockAsUtcMilliseconds(wall, timeZone) - wall);
  const instant = wall - (wallClockAsUtcMilliseconds(firstGuess, timeZone) - firstGuess);
  return instant + (secondsAfterMidnight - wholeSeconds) * 1000;
}

export const localSecondsAfterMidnight = (
  instantMilliseconds: number,
  date: string,
  timeZone: string,
) =>
  (wallClockAsUtcMilliseconds(instantMilliseconds, timeZone) - midnightAsUtcMilliseconds(date)) /
  1000;

const dayMilliseconds = 86400000;

export function isSkippedLocalTime(date: string, secondsAfterMidnight: number, timeZone: string) {
  const wholeSeconds = Math.floor(secondsAfterMidnight);
  const instant = instantAtLocalTime(date, wholeSeconds, timeZone);
  return localSecondsAfterMidnight(instant, date, timeZone) !== wholeSeconds;
}

export function isRepeatedLocalTime(date: string, secondsAfterMidnight: number, timeZone: string) {
  const wall = midnightAsUtcMilliseconds(date) + Math.floor(secondsAfterMidnight) * 1000;
  const nearbyOffsets = [-dayMilliseconds, 0, dayMilliseconds].map((shift) => {
    const instant = wall + shift;
    return wallClockAsUtcMilliseconds(instant, timeZone) - instant;
  });
  const instantsShowingTheTime = new Set(
    nearbyOffsets
      .map((offset) => wall - offset)
      .filter((instant) => wallClockAsUtcMilliseconds(instant, timeZone) === wall),
  );
  return instantsShowingTheTime.size > 1;
}
