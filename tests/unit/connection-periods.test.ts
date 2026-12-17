import { describe, expect, it } from 'vitest';
import { includePerformedDate, upcomingRaces } from '../../plugins/agent-bridge/connection-periods';

it('includes the requested day within the one-calendar-year maximum on either boundary', () => {
  const nextYear = { from: '2026-12-03', to: '2027-12-03' };
  expect(includePerformedDate(nextYear, '2026-12-02')).toEqual({
    from: '2026-12-02',
    to: '2027-12-02',
  });
  expect(includePerformedDate({ from: '2023-02-01', to: '2023-12-31' }, '2024-02-29')).toEqual({
    from: '2023-03-01',
    to: '2024-02-29',
  });
  expect(includePerformedDate({ from: '', to: '' }, '2026-12-02')).toEqual({
    from: '2026-12-02',
    to: '2026-12-02',
  });
});

describe('races a planning connection can prepare', () => {
  const event = (title: string, date: string, kind: 'race' | 'goal' = 'race') => ({
    id: `00000000-0000-4000-8000-${date.replaceAll('-', '').padStart(12, '0')}`,
    revision: 1,
    title,
    kind,
    date,
    notes: '',
  });

  it('keeps all upcoming races, soonest first', () => {
    const races = upcomingRaces(
      [
        event('In a year', '2027-11-16'),
        event('Yesterday', '2026-11-15'),
        event('Today', '2026-11-16'),
        event('A year and a day', '2027-11-17'),
        event('Spring goal', '2027-04-04', 'goal'),
        event('Spring race', '2027-04-05'),
      ],
      '2026-11-16',
    );
    expect(races.map((race) => race.title)).toEqual([
      'Today',
      'Spring race',
      'In a year',
      'A year and a day',
    ]);
  });
});
