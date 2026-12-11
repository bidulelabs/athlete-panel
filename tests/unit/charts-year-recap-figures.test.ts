import { describe, expect, it } from 'vitest';
import {
  busiestDay,
  changeSincePreviousYear,
  climbParts,
  distanceParts,
  raceTime,
  everestScale,
  heatmapCells,
  yearRecapPeriod,
} from '../../plugins/charts/year-recap-figures';

describe('year recap period', () => {
  it('recaps the current year to today in December', () => {
    expect(yearRecapPeriod('2026-12-01')).toEqual({ year: 2026, lastDay: '2026-12-01' });
    expect(yearRecapPeriod('2026-12-31')).toEqual({ year: 2026, lastDay: '2026-12-31' });
  });

  it('recaps the whole previous year in January', () => {
    expect(yearRecapPeriod('2027-01-01')).toEqual({ year: 2026, lastDay: '2026-12-31' });
    expect(yearRecapPeriod('2027-01-31')).toEqual({ year: 2026, lastDay: '2026-12-31' });
  });

  it('offers no recap from February to November', () => {
    expect(yearRecapPeriod('2026-11-30')).toBeNull();
    expect(yearRecapPeriod('2027-02-01')).toBeNull();
    expect(yearRecapPeriod('2026-06-15')).toBeNull();
  });
});

describe('Everest scale', () => {
  it('counts the times Everest was climbed from one up', () => {
    expect(everestScale(8849)).toBe('1.0 times Everest in climbing');
    expect(everestScale(12390)).toBe('1.4 times Everest in climbing');
  });

  it('gives a percentage below one Everest', () => {
    expect(everestScale(4425)).toBe('50% of Everest in climbing');
    expect(everestScale(8848)).toBe('99% of Everest in climbing');
  });

  it('says nothing when the climbing is missing or under one percent', () => {
    expect(everestScale(null)).toBeNull();
    expect(everestScale(0)).toBeNull();
    expect(everestScale(88)).toBeNull();
  });
});

describe('change since the previous year', () => {
  it('reports a rise and a fall as rounded percentages', () => {
    expect(changeSincePreviousYear(109, 100)).toEqual({ direction: 'up', percent: 9 });
    expect(changeSincePreviousYear(97, 100)).toEqual({ direction: 'down', percent: 3 });
  });

  it('reports no change when the difference rounds to zero', () => {
    expect(changeSincePreviousYear(1003, 1000)).toEqual({ direction: 'same', percent: 0 });
  });

  it('reports a fall to zero when this year has no known value', () => {
    expect(changeSincePreviousYear(null, 50)).toEqual({ direction: 'down', percent: 100 });
  });

  it('shows nothing when the previous year has no value to compare', () => {
    expect(changeSincePreviousYear(50, null)).toBeNull();
    expect(changeSincePreviousYear(50, 0)).toBeNull();
  });
});

describe('race time', () => {
  it('writes hours, minutes and seconds like a race result', () => {
    expect(raceTime(17467)).toBe('4:51:07');
    expect(raceTime(3600)).toBe('1:00:00');
    expect(raceTime(59.6)).toBe('1:00');
  });

  it('leaves out the hours of a race under one hour', () => {
    expect(raceTime(2772)).toBe('46:12');
    expect(raceTime(305)).toBe('5:05');
  });
});

describe('busiest day', () => {
  const day = (date: string, durationSeconds: number) => ({ date, durationSeconds, level: 1 });

  it('picks the day with the most seconds, the first when two tie', () => {
    expect(
      busiestDay([day('2026-03-01', 600), day('2026-03-02', 900), day('2026-03-03', 900)]),
    ).toEqual(day('2026-03-02', 900));
  });

  it('picks nothing when no day recorded any time', () => {
    expect(busiestDay([day('2026-03-01', 0)])).toBeNull();
    expect(busiestDay([])).toBeNull();
  });
});

describe('totals in the athlete units', () => {
  it('rounds kilometres and metres', () => {
    expect(distanceParts(2180400, 'metric')).toEqual({ value: '2,180', unit: 'km' });
    expect(climbParts(12480.4, 'metric')).toEqual({ value: '12,480', unit: 'm' });
  });

  it('converts to miles and feet for imperial units', () => {
    expect(distanceParts(160934.4, 'imperial')).toEqual({ value: '100', unit: 'mi' });
    expect(climbParts(1000, 'imperial')).toEqual({ value: '3,281', unit: 'ft' });
  });
});

describe('heatmap cells', () => {
  it('puts each day under its weekday with Monday on the first row', () => {
    const { cells } = heatmapCells(2026, '2026-12-11', []);
    const at = (date: string) => cells.find((cell) => cell.date === date)!;
    expect(at('2026-01-01')).toMatchObject({ column: 0, row: 3 });
    expect(at('2026-01-04')).toMatchObject({ column: 0, row: 6 });
    expect(at('2026-01-05')).toMatchObject({ column: 1, row: 0 });
    expect(at('2026-12-11')).toMatchObject({ column: 49, row: 4 });
  });

  it('has one cell per day up to the last day and as many columns as weeks touched', () => {
    const upToDecember = heatmapCells(2026, '2026-12-11', []);
    expect(upToDecember.cells).toHaveLength(345);
    expect(upToDecember.columns).toBe(50);
    const leapYear = heatmapCells(2028, '2028-12-31', []);
    expect(leapYear.cells).toHaveLength(366);
    expect(leapYear.cells[0]).toMatchObject({ date: '2028-01-01', column: 0, row: 5 });
  });

  it('takes the level of recorded days and leaves the others at zero', () => {
    const { cells } = heatmapCells(2026, '2026-03-03', [
      { date: '2026-03-02', durationSeconds: 3600, level: 3 },
    ]);
    expect(cells.find((cell) => cell.date === '2026-03-02')).toMatchObject({
      durationSeconds: 3600,
      level: 3,
    });
    expect(cells.find((cell) => cell.date === '2026-03-03')).toMatchObject({
      durationSeconds: 0,
      level: 0,
    });
  });

  it('labels each month at the week its first day falls in, up to the last day', () => {
    const { months } = heatmapCells(2026, '2026-12-11', []);
    expect(months).toHaveLength(12);
    expect(months.slice(0, 3)).toEqual([
      { label: 'Jan', column: 0 },
      { label: 'Feb', column: 4 },
      { label: 'Mar', column: 8 },
    ]);
    expect(months.at(-1)).toEqual({ label: 'Dec', column: 48 });
    expect(heatmapCells(2026, '2026-03-02', []).months.map(({ label }) => label)).toEqual([
      'Jan',
      'Feb',
      'Mar',
    ]);
  });
});
