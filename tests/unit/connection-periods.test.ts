import { describe, expect, it } from 'vitest';
import { upcomingRaces } from '../../plugins/agent-bridge/connection-periods';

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
