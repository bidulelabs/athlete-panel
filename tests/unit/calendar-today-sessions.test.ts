import { describe, expect, it } from 'vitest';
import { emptyWorkspace, type CommandInput, type WorkspaceState } from '@athlete-panel/contracts';
import { applyCommands } from '../../plugins/training/engine';
import { todaySessions } from '../../plugins/calendar/today-sessions';

const id = (number: number) => `00000000-0000-4000-8000-${number.toString().padStart(12, '0')}`;
const today = '2026-10-22';
const weekStart = '2026-10-19';

function workspace(...commands: CommandInput[]): WorkspaceState {
  return applyCommands(emptyWorkspace(), commands, { actor: 'owner' }).state;
}
const run = (number: number, title: string, date: string, order?: number): CommandInput => ({
  action: 'workout.create',
  values: {
    id: id(number),
    title,
    ...(order ? { order } : {}),
    sport: 'running',
    schedule: { kind: 'independent', date },
    durationSeconds: 3600,
  },
});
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
const titles = (state: WorkspaceState, visibleWeekStart = weekStart) =>
  todaySessions(state, today, visibleWeekStart).map((workout) => workout.title);

describe('todaySessions', () => {
  it('returns the workout planned today when the visible week contains today', () => {
    const state = workspace(run(1, 'Intervals', today), run(2, 'Long run', '2026-10-25'));
    expect(titles(state)).toEqual(['Intervals']);
  });

  it('returns nothing when the visible week is before or after the week of today', () => {
    const state = workspace(run(1, 'Intervals', today));
    expect(titles(state, '2026-10-12')).toEqual([]);
    expect(titles(state, '2026-10-15')).toEqual([]);
    expect(titles(state, '2026-10-26')).toEqual([]);
  });

  it('counts today as visible on the first and the last day of the week', () => {
    const state = workspace(run(1, 'Intervals', today));
    expect(todaySessions(state, today, today)).toHaveLength(1);
    expect(todaySessions(state, today, '2026-10-16')).toHaveLength(1);
    expect(todaySessions(state, today, '2026-10-23')).toHaveLength(0);
  });

  it('returns nothing when no workout is planned today', () => {
    const state = workspace(
      run(1, 'Yesterday run', '2026-10-21'),
      run(2, 'Tomorrow run', '2026-10-23'),
    );
    expect(titles(state)).toEqual([]);
  });

  it('returns every workout planned today in calendar order', () => {
    const state = workspace(run(1, 'Morning run', today, 1), run(2, 'Evening run', today, 2));
    expect(titles(state)).toEqual(['Morning run', 'Evening run']);
  });

  it('leaves out a rest day and keeps the training session of the same day', () => {
    expect(titles(workspace(restDay(1, today)))).toEqual([]);
    expect(titles(workspace(restDay(1, today), run(2, 'Easy run', today)))).toEqual(['Easy run']);
  });

  it('keeps a workout that is already completed so its banner row can show Completed', () => {
    const state = workspace(run(1, 'Intervals', today), {
      action: 'workout.complete',
      id: id(1),
      expectedRevision: 1,
      values: { status: 'completed', performedDate: today, durationSeconds: 3600 },
    });
    expect(todaySessions(state, today, weekStart)[0]!.completion?.status).toBe('completed');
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
    expect(titles(state)).toEqual(['Thursday tempo']);
  });
});
