import { expect, it } from 'vitest';
import { emptyWorkspace, type CommandInput } from '@athlete-panel/contracts';
import { applyCommands } from '../../plugins/training/engine';
import {
  phaseSpans,
  raceCountdown,
  weeksUntilRace,
} from '../../plugins/race-analysis/preparation-weeks';

const hours = (value: number) => value * 3600;
const buildPhaseAndLongRun: CommandInput[] = [
  {
    action: 'period.create',
    values: {
      name: 'Build',
      role: 'build',
      startDate: '2030-03-11',
      endDate: '2030-03-24',
      weeklyDurationSeconds: {
        firstWeek: { min: hours(6), max: hours(8) },
        lastWeek: { min: hours(8), max: hours(10) },
      },
    },
  },
  {
    action: 'workout.create',
    values: {
      title: 'Long run',
      sport: 'running',
      schedule: { kind: 'independent', date: '2030-03-16' },
      durationSeconds: hours(2),
    },
  },
];
const data = applyCommands(emptyWorkspace(), buildPhaseAndLongRun, { actor: 'owner' }).state;

it('lists each week from the current one to race week with its phase, target and planned volume', () => {
  expect(weeksUntilRace(data, '2030-03-04', '2030-03-04', '2030-03-24')).toEqual([
    {
      weekStart: '2030-03-04',
      phaseName: null,
      weeklyDurationTarget: null,
      plannedSessions: 0,
      plannedDurationSeconds: 0,
    },
    {
      weekStart: '2030-03-11',
      phaseName: 'Build',
      weeklyDurationTarget: { min: hours(6), max: hours(8) },
      plannedSessions: 1,
      plannedDurationSeconds: hours(2),
    },
    {
      weekStart: '2030-03-18',
      phaseName: 'Build',
      weeklyDurationTarget: { min: hours(8), max: hours(10) },
      plannedSessions: 0,
      plannedDurationSeconds: 0,
    },
  ]);
});

it('includes the week of a race run on its first day and no week for a race before this week', () => {
  expect(
    weeksUntilRace(data, '2030-03-11', '2030-03-11', '2030-03-18').map((week) => week.weekStart),
  ).toEqual(['2030-03-11', '2030-03-18']);
  expect(weeksUntilRace(data, '2030-03-11', '2030-03-11', '2030-03-10')).toEqual([]);
});

it('keeps race week on race day and lists nothing the day after', () => {
  expect(weeksUntilRace(data, '2030-03-11', '2030-03-11', '2030-03-11')).toHaveLength(1);
  expect(weeksUntilRace(data, '2030-03-12', '2030-03-11', '2030-03-11')).toEqual([]);
  expect(weeksUntilRace(data, '2030-03-13', '2030-03-11', '2030-03-11')).toEqual([]);
});

it('starts each week on the day the current week starts', () => {
  const [weekFromSunday, nextWeek] = weeksUntilRace(data, '2030-03-10', '2030-03-10', '2030-03-23');
  expect(weekFromSunday).toMatchObject({ weekStart: '2030-03-10', plannedSessions: 1 });
  expect(nextWeek).toMatchObject({ weekStart: '2030-03-17', plannedSessions: 0 });
});

it('counts whole weeks from fourteen days out, then days, then says race day', () => {
  expect(raceCountdown('2030-03-01', '2030-06-01')).toEqual({ amount: '13', unit: 'weeks to go' });
  expect(raceCountdown('2030-03-01', '2030-03-15')).toEqual({ amount: '2', unit: 'weeks to go' });
  expect(raceCountdown('2030-03-01', '2030-03-21')).toEqual({ amount: '2', unit: 'weeks to go' });
  expect(raceCountdown('2030-03-01', '2030-03-14')).toEqual({ amount: '13', unit: 'days to go' });
  expect(raceCountdown('2030-03-01', '2030-03-02')).toEqual({ amount: '1', unit: 'day to go' });
  expect(raceCountdown('2030-03-01', '2030-03-01')).toEqual({ amount: 'Race day', unit: null });
});

it('groups the weeks by phase and keeps a gap between two stretches of the same phase apart', () => {
  const weeks = weeksUntilRace(data, '2030-03-04', '2030-03-04', '2030-03-31');
  expect(phaseSpans(weeks)).toEqual([
    { phaseName: null, firstWeek: 0, weekCount: 1 },
    { phaseName: 'Build', firstWeek: 1, weekCount: 2 },
    { phaseName: null, firstWeek: 3, weekCount: 1 },
  ]);
});
