import { describe, expect, it } from 'vitest';
import { activitySchema, emptyWorkspace } from '@athlete-panel/contracts';
import { chartsSummary } from '../../plugins/charts/summary';
import {
  hasZoneData,
  zoneWeeks,
  zonesHeadline,
} from '../../plugins/charts/weekly-heart-rate-zones';
import { activity } from '../fixtures/charts';

const selection = {
  template: 'weekly-heart-rate-zones',
  weekStart: '2029-01-08',
  weeks: 3,
} as const;
const today = '2029-01-31';

function withZones(id: number, localDate: string, heartRateZoneSeconds: (number | null)[] | null) {
  return activitySchema.parse({ ...activity(id, localDate, 3600), heartRateZoneSeconds });
}
function summaryOf(...activities: ReturnType<typeof withZones>[]) {
  return chartsSummary({ ...emptyWorkspace(), activities }, selection);
}

describe('charts weekly heart rate zones', () => {
  it('adds up the seconds of each zone per week, Monday to Sunday', () => {
    const { heartRateZoneWeeks } = summaryOf(
      withZones(1, '2029-01-08', [100, 200, 300, 400, 500]),
      withZones(2, '2029-01-14', [10, 20, 30, 40, 50]),
      withZones(3, '2029-01-15', [1, 1, 1, 1, 1]),
    );
    expect(heartRateZoneWeeks).toEqual([
      {
        startDate: '2029-01-08',
        endDate: '2029-01-14',
        zoneSeconds: [110, 220, 330, 440, 550],
        activitiesWithZones: 2,
        activitiesWithoutZones: 0,
      },
      {
        startDate: '2029-01-15',
        endDate: '2029-01-21',
        zoneSeconds: [1, 1, 1, 1, 1],
        activitiesWithZones: 1,
        activitiesWithoutZones: 0,
      },
      {
        startDate: '2029-01-22',
        endDate: '2029-01-28',
        zoneSeconds: [0, 0, 0, 0, 0],
        activitiesWithZones: 0,
        activitiesWithoutZones: 0,
      },
    ]);
  });

  it('leaves out activities without zones and says how many', () => {
    const { heartRateZoneWeeks } = summaryOf(
      withZones(1, '2029-01-09', [0, 600, 0, 0, 0]),
      withZones(2, '2029-01-10', null),
      withZones(3, '2029-01-11', [null, null, null, null, null]),
      withZones(4, '2029-01-12', [null, 300, null, null, 60]),
    );
    expect(heartRateZoneWeeks![0]).toMatchObject({
      zoneSeconds: [0, 900, 0, 0, 60],
      activitiesWithZones: 2,
      activitiesWithoutZones: 2,
    });
    const [week] = zoneWeeks(
      summaryOf(withZones(1, '2029-01-09', [0, 600, 0, 0, 0]), withZones(2, '2029-01-10', null)),
      today,
    );
    expect(week!.sessionsLabel).toBe('1 of 2 sessions with zone data');
    expect(week!.zoneLabels).toEqual(['0m', '10m', '0m', '0m', '0m']);
  });

  it('tells a week without zone data from a week without sessions and from a week at zero', () => {
    const summary = summaryOf(
      withZones(1, '2029-01-09', null),
      withZones(2, '2029-01-10', null),
      withZones(3, '2029-01-16', [0, 0, 0, 0, 0]),
    );
    const weeks = zoneWeeks(summary, today);
    expect(weeks.map((week) => week.sessionsLabel)).toEqual([
      'No zone data (2 sessions)',
      '1 session',
      'No sessions recorded',
    ]);
    expect(weeks[0]!.zoneHours).toEqual([null, null, null, null, null]);
    expect(weeks[0]!.zoneLabels).toEqual(['—', '—', '—', '—', '—']);
    expect(weeks[1]!.zoneHours).toEqual([0, 0, 0, 0, 0]);
  });

  it('has no zone data when every activity lacks zones', () => {
    expect(hasZoneData(summaryOf())).toBe(false);
    expect(hasZoneData(summaryOf(withZones(1, '2029-01-09', null)))).toBe(false);
    expect(hasZoneData(summaryOf(withZones(1, '2029-01-09', [0, 0, 0, 0, 1])))).toBe(true);
  });

  it('says the share of zones 1 and 2 and the sessions left out', () => {
    const summary = summaryOf(
      withZones(1, '2029-01-09', [1800, 5400, 1800, 0, 0]),
      withZones(2, '2029-01-10', null),
    );
    expect(zonesHeadline(summary)).toBe(
      'Over these 3 weeks: 2h 30m in zones, 80% of it in zones 1 and 2. 1 session without zone data is left out.',
    );
  });

  it('says no time in zones when every known zone is at zero, and pluralizes the sessions left out', () => {
    const summary = summaryOf(
      withZones(1, '2029-01-09', [0, 0, 0, 0, 0]),
      withZones(2, '2029-01-10', null),
      withZones(3, '2029-01-11', null),
    );
    expect(zonesHeadline(summary)).toBe(
      'Over these 3 weeks: no time in zones. 2 sessions without zone data are left out.',
    );
  });

  it('marks the week in progress and the upcoming week', () => {
    const weeks = zoneWeeks(summaryOf(withZones(1, '2029-01-09', [60, 0, 0, 0, 0])), '2029-01-17');
    expect(weeks.map((week) => week.inProgress)).toEqual([false, true, false]);
    expect(weeks[2]!.sessionsLabel).toBe('Upcoming');
  });

  it('returns no zone weeks for the other templates', () => {
    const state = {
      ...emptyWorkspace(),
      activities: [withZones(1, '2029-01-09', [60, 0, 0, 0, 0])],
    };
    expect(
      chartsSummary(state, { ...selection, template: 'volume-and-climbing' }).heartRateZoneWeeks,
    ).toBeNull();
  });
});
