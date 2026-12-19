import { describe, expect, it } from 'vitest';
import { emptyWorkspace, type CommandInput, type WorkspaceState } from '@athlete-panel/contracts';
import { applyCommands } from '../../plugins/training/engine';
import { todaySession } from '../../plugins/calendar/today-sessions';

const id = (number: number) => `00000000-0000-4000-8000-${number.toString().padStart(12, '0')}`;
const today = '2026-10-22';
const weekStart = '2026-10-19';

function workspace(...commands: CommandInput[]): WorkspaceState {
  return applyCommands(emptyWorkspace(), commands, { actor: 'owner' }).state;
}
const workout = (
  number: number,
  title: string,
  values: { sport: string } & Record<string, unknown>,
  date = today,
): CommandInput => ({
  action: 'workout.create',
  values: {
    id: id(number),
    title,
    order: number,
    schedule: { kind: 'independent', date },
    ...values,
  },
});
const run = (number: number, title: string, durationSeconds: number | null, date = today) =>
  workout(number, title, { sport: 'running', durationSeconds }, date);
const restDay = (number: number, date: string): CommandInput => ({
  action: 'workout.create',
  values: {
    id: id(number),
    title: 'Day off',
    kind: 'rest',
    sport: null,
    schedule: { kind: 'independent', date },
  },
});
const title = (state: WorkspaceState, visibleWeekStart = weekStart) =>
  todaySession(state, today, visibleWeekStart)?.title;

describe('todaySession visible week', () => {
  it('returns the workout planned today when the visible week contains today', () => {
    const state = workspace(run(1, 'Intervals', 3600), run(2, 'Long run', 7200, '2026-10-25'));
    expect(title(state)).toBe('Intervals');
  });

  it('returns nothing when the visible week is before or after the week of today', () => {
    const state = workspace(run(1, 'Intervals', 3600));
    expect(title(state, '2026-10-12')).toBeUndefined();
    expect(title(state, '2026-10-15')).toBeUndefined();
    expect(title(state, '2026-10-26')).toBeUndefined();
  });

  it('counts today as visible on the first and the last day of the week', () => {
    const state = workspace(run(1, 'Intervals', 3600));
    expect(title(state, today)).toBe('Intervals');
    expect(title(state, '2026-10-16')).toBe('Intervals');
    expect(title(state, '2026-10-23')).toBeUndefined();
  });

  it('returns nothing when no workout is planned today', () => {
    const state = workspace(
      run(1, 'Yesterday run', 3600, '2026-10-21'),
      run(2, 'Tomorrow run', 3600, '2026-10-23'),
    );
    expect(title(state)).toBeUndefined();
  });

  it('keeps a workout that is already completed so its banner row can show Completed', () => {
    const state = workspace(run(1, 'Intervals', 3600), {
      action: 'workout.complete',
      id: id(1),
      expectedRevision: 1,
      values: { status: 'completed', performedDate: today, durationSeconds: 3600 },
    });
    expect(todaySession(state, today, weekStart)?.completion?.status).toBe('completed');
  });

  it('follows the date of a workout scheduled by day in a plan', () => {
    const state = workspace(
      { action: 'plan.create', values: { id: id(10), title: 'Build', startDate: '2026-10-19' } },
      {
        action: 'workout.create',
        values: {
          id: id(11),
          title: 'Thursday tempo',
          sport: 'running',
          schedule: { kind: 'plan', planId: id(10), day: 4 },
          durationSeconds: 2400,
        },
      },
    );
    expect(title(state)).toBe('Thursday tempo');
  });
});

describe('todaySession choice among the workouts of the day', () => {
  it('picks the run over a longer-listed strength and a mobility session', () => {
    const state = workspace(
      workout(1, 'Core', { sport: 'fitness_equipment', durationSeconds: 600 }),
      workout(2, 'Mobility', { sport: 'other', durationSeconds: 600 }),
      workout(3, 'Trail run', {
        sport: 'running',
        sportSubgroup: 'trail_running',
        durationSeconds: 3300,
      }),
    );
    expect(title(state)).toBe('Trail run');
  });

  it('picks the run even when a strength session lasts longer', () => {
    const state = workspace(
      workout(1, 'Gym', { sport: 'fitness_equipment', durationSeconds: 5400 }),
      run(2, 'Easy run', 1800),
    );
    expect(title(state)).toBe('Easy run');
  });

  it('picks the longest of two runs', () => {
    const state = workspace(run(1, 'Short run', 1800), run(2, 'Long run', 5400));
    expect(title(state)).toBe('Long run');
    expect(title(workspace(run(1, 'Long run', 5400), run(2, 'Short run', 1800)))).toBe('Long run');
  });

  it('picks the run with the longest distance when the durations tie', () => {
    const state = workspace(
      workout(1, 'Flat run', { sport: 'running', durationSeconds: 3600, distanceMeters: 9000 }),
      workout(2, 'Fast run', { sport: 'running', durationSeconds: 3600, distanceMeters: 12000 }),
    );
    expect(title(state)).toBe('Fast run');
  });

  it('picks a run with a duration over a run without one', () => {
    const state = workspace(run(1, 'Open run', null), run(2, 'Timed run', 1200));
    expect(title(state)).toBe('Timed run');
  });

  it('picks the first in plan order when duration and distance tie', () => {
    const state = workspace(run(2, 'Second run', 3600), run(1, 'First run', 3600));
    expect(title(state)).toBe('First run');
  });

  it('picks the bike ride over strength when there is no run', () => {
    const state = workspace(
      workout(1, 'Gym', { sport: 'fitness_equipment', durationSeconds: 5400 }),
      workout(2, 'Indoor ride', {
        sport: 'cycling',
        sportSubgroup: 'indoor_cycling',
        durationSeconds: 3600,
      }),
    );
    expect(title(state)).toBe('Indoor ride');
  });

  it('picks the longest of two bike rides', () => {
    const state = workspace(
      workout(1, 'Short ride', { sport: 'cycling', durationSeconds: 1800 }),
      workout(2, 'Long ride', { sport: 'cycling', durationSeconds: 7200 }),
    );
    expect(title(state)).toBe('Long ride');
  });

  it('picks the run over a longer bike ride', () => {
    const state = workspace(
      workout(1, 'Long ride', { sport: 'cycling', durationSeconds: 7200 }),
      run(2, 'Short run', 1800),
    );
    expect(title(state)).toBe('Short run');
  });

  it('picks the longest remaining workout on a day with neither a run nor a ride', () => {
    const state = workspace(
      workout(1, 'Mobility', { sport: 'other', durationSeconds: 600 }),
      workout(2, 'Strength', { sport: 'fitness_equipment', durationSeconds: 3000 }),
    );
    expect(title(state)).toBe('Strength');
  });

  it('shows nothing for a rest day and keeps the training session of the same day', () => {
    expect(title(workspace(restDay(1, today)))).toBeUndefined();
    expect(title(workspace(restDay(1, today), run(2, 'Easy run', 1800)))).toBe('Easy run');
  });
});
