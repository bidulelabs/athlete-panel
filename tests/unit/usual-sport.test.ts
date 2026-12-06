import { describe, expect, it } from 'vitest';
import type { Workout } from '@athlete-panel/contracts';
import { usualSport } from '../../plugins/training/usual-sport';

const workout = (date: string, sport: string | null, kind: 'workout' | 'rest' = 'workout') =>
  ({
    kind,
    sport,
    schedule: { kind: 'independent', date },
  }) as unknown as Workout;
const today = '2026-12-05';

describe('usualSport', () => {
  it('is the sport of most workouts in the last eight weeks', () => {
    expect(
      usualSport(
        [
          workout('2026-12-01', 'running'),
          workout('2026-11-20', 'running'),
          workout('2026-11-10', 'swimming'),
        ],
        [],
        today,
      ),
    ).toBe('running');
  });
  it('ignores rest days, workouts older than eight weeks and workouts to come', () => {
    expect(
      usualSport(
        [
          workout('2026-12-01', null, 'rest'),
          workout('2026-12-02', null, 'rest'),
          workout('2026-10-01', 'running'),
          workout('2026-10-02', 'running'),
          workout('2026-12-20', 'running'),
          workout('2026-11-15', 'swimming'),
        ],
        [],
        today,
      ),
    ).toBe('swimming');
  });
  it('counts the day exactly eight weeks back and today', () => {
    expect(usualSport([workout('2026-10-10', 'running')], [], today)).toBe('running');
    expect(usualSport([workout('2026-10-09', 'running')], [], today)).toBe('cycling');
    expect(usualSport([workout(today, 'running')], [], today)).toBe('running');
  });
  it('keeps the sport met first when two sports tie', () => {
    const swimFirst = [workout('2026-12-01', 'swimming'), workout('2026-12-02', 'running')];
    expect(usualSport(swimFirst, [], today)).toBe('swimming');
    expect(usualSport([...swimFirst].reverse(), [], today)).toBe('running');
  });
  it('falls back to cycling with no workout', () => {
    expect(usualSport([], [], today)).toBe('cycling');
  });
});
