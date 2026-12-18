import type { HealthRecord } from '@athlete-panel/contracts';
import { dateLabel, duration } from '@athlete-panel/ui';

export type SleepNight = {
  date: string;
  seconds: number | null;
  hours: number | null;
  missingMark: 0 | null;
  label: string;
};

export function sleepNights(dates: string[], records: HealthRecord[]): SleepNight[] {
  return dates.map((date) => {
    const seconds =
      records.find(
        (record) => record.metric === 'sleepDurationSeconds' && record.localDate === date,
      )?.value ?? null;
    return {
      date,
      seconds,
      hours: seconds === null ? null : seconds / 3600,
      missingMark: seconds === null ? 0 : null,
      label: seconds === null ? 'Not recorded' : duration(seconds),
    };
  });
}

export function sleepAverageSeconds(nights: SleepNight[]) {
  const recorded = nights.flatMap((night) => night.seconds ?? []);
  return recorded.length
    ? recorded.reduce((sum, seconds) => sum + seconds, 0) / recorded.length
    : null;
}

export function sleepSentence(nights: SleepNight[], today: string) {
  const averageSeconds = sleepAverageSeconds(nights);
  if (averageSeconds === null) return null;
  const last = nights.at(-1)!;
  const opening = last.date === today ? 'Last night' : `Night of ${dateLabel(last.date)}`;
  const average = duration(averageSeconds);
  if (last.seconds === null)
    return `${opening} not recorded. The ${nights.length}-night average is ${average}.`;
  return `${opening} ${duration(last.seconds)}, against a ${nights.length}-night average of ${average}.`;
}

export const sleepNightCount = 30;

export const sleepTodayText = (nights: SleepNight[], today: string) =>
  sleepSentence(nights, today) ?? `No sleep duration recorded in the last ${nights.length} nights.`;
