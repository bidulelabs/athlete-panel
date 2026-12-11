import type { ChartsHeartRateZoneWeek, ChartsSummary } from '@athlete-panel/contracts';
import { duration } from '@athlete-panel/ui';

export const zoneNumbers = [1, 2, 3, 4, 5] as const;

export type ZoneWeek = {
  startDate: string;
  endDate: string;
  inProgress: boolean;
  zoneHours: (number | null)[];
  zoneLabels: string[];
  sessionsLabel: string;
};

const sessionCountLabel = (count: number) => `${count} ${count === 1 ? 'session' : 'sessions'}`;

function sessionsLabel(week: ChartsHeartRateZoneWeek, upcoming: boolean) {
  const total = week.activitiesWithZones + week.activitiesWithoutZones;
  if (upcoming) return 'Upcoming';
  if (total === 0) return 'No sessions recorded';
  if (week.activitiesWithZones === 0) return `No zone data (${sessionCountLabel(total)})`;
  if (week.activitiesWithoutZones === 0) return sessionCountLabel(total);
  return `${week.activitiesWithZones} of ${sessionCountLabel(total)} with zone data`;
}

export function zoneWeeks(summary: ChartsSummary, today: string): ZoneWeek[] {
  return (summary.heartRateZoneWeeks ?? []).map((week) => {
    const hasZones = week.activitiesWithZones > 0;
    return {
      startDate: week.startDate,
      endDate: week.endDate,
      inProgress: week.startDate <= today && today <= week.endDate,
      zoneHours: week.zoneSeconds.map((seconds) => (hasZones ? seconds / 3600 : null)),
      zoneLabels: week.zoneSeconds.map((seconds) => (hasZones ? duration(seconds) : '—')),
      sessionsLabel: sessionsLabel(week, week.startDate > today),
    };
  });
}

export const hasZoneData = (summary: ChartsSummary) =>
  (summary.heartRateZoneWeeks ?? []).some((week) => week.activitiesWithZones > 0);

export function zonesHeadline(summary: ChartsSummary) {
  const weeks = summary.heartRateZoneWeeks ?? [];
  const zoneSeconds = [0, 1, 2, 3, 4].map((zone) =>
    weeks.reduce((total, week) => total + week.zoneSeconds[zone]!, 0),
  );
  const totalSeconds = zoneSeconds.reduce((total, seconds) => total + seconds, 0);
  const easyShare = Math.round(((zoneSeconds[0]! + zoneSeconds[1]!) / totalSeconds) * 100);
  const sessionsWithoutZones = weeks.reduce(
    (total, week) => total + week.activitiesWithoutZones,
    0,
  );
  const left = sessionsWithoutZones
    ? ` ${sessionCountLabel(sessionsWithoutZones)} without zone data ${sessionsWithoutZones === 1 ? 'is' : 'are'} left out.`
    : '';
  return totalSeconds
    ? `Over these ${weeks.length} weeks: ${duration(totalSeconds)} in zones, ${easyShare}% of it in zones 1 and 2.${left}`
    : `Over these ${weeks.length} weeks: no time in zones.${left}`;
}
