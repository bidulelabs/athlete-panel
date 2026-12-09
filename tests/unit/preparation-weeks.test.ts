import { describe, expect, it } from 'vitest';
import { emptyWorkspace, type CommandInput } from '@athlete-panel/contracts';
import { applyCommands } from '../../plugins/training/engine';
import {
  phaseSpans,
  raceCountdown,
  racesInWeek,
  racesOnTheWay,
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

const eventId = (number: number) =>
  `00000000-0000-4000-8000-${number.toString().padStart(12, '0')}`;
const eventsOf = (...events: { title: string; date: string; kind?: string; priority?: string }[]) =>
  applyCommands(
    emptyWorkspace(),
    events.map(
      (values, index) =>
        ({
          action: 'event.create',
          values: { kind: 'race', ...values, id: eventId(index + 1) },
        }) as CommandInput,
    ),
    { actor: 'owner' },
  ).state.events;
const titlesOnTheWay = (events: ReturnType<typeof eventsOf>, today = '2030-03-04') =>
  racesOnTheWay(events, events[0]!, today).map((race) => race.title);
const targetRace = { title: 'Valley Trail 30', date: '2030-04-07' };

describe('races on the way to a race', () => {
  it('finds none when the race is the only one', () => {
    expect(titlesOnTheWay(eventsOf(targetRace))).toEqual([]);
  });

  it('leaves out a race already run, a race after race day and an event that is not a race', () => {
    const events = eventsOf(
      targetRace,
      { title: 'Already run', date: '2030-03-03' },
      { title: 'After race day', date: '2030-04-08' },
      { title: 'A goal', date: '2030-03-17', kind: 'goal' },
    );
    expect(titlesOnTheWay(events)).toEqual([]);
  });

  it('finds the one race on the way with its priority', () => {
    const events = eventsOf(targetRace, {
      title: 'Lakeside 10K',
      date: '2030-03-17',
      priority: 'C',
    });
    expect(racesOnTheWay(events, events[0]!, '2030-03-04')).toEqual([
      expect.objectContaining({ title: 'Lakeside 10K', date: '2030-03-17', priority: 'C' }),
    ]);
  });

  it('lists several races in date order whatever order they were created in', () => {
    const events = eventsOf(
      targetRace,
      { title: 'Second', date: '2030-03-24' },
      { title: 'First', date: '2030-03-10', priority: 'B' },
      { title: 'Third', date: '2030-04-01' },
    );
    expect(titlesOnTheWay(events)).toEqual(['First', 'Second', 'Third']);
  });

  it('counts a race held today and a race held on race day', () => {
    const events = eventsOf(
      targetRace,
      { title: 'Held today', date: '2030-03-04' },
      { title: 'Same day', date: '2030-04-07' },
    );
    expect(titlesOnTheWay(events)).toEqual(['Held today', 'Same day']);
    expect(titlesOnTheWay(events, '2030-03-05')).toEqual(['Same day']);
  });

  it('puts a race in the week of its date, first and last day included, and in no other', () => {
    const events = eventsOf(
      { title: 'Monday', date: '2030-03-11' },
      { title: 'Sunday', date: '2030-03-17' },
      { title: 'Next Monday', date: '2030-03-18' },
    );
    expect(racesInWeek(events, '2030-03-11').map((race) => race.title)).toEqual([
      'Monday',
      'Sunday',
    ]);
    expect(racesInWeek(events, '2030-03-18').map((race) => race.title)).toEqual(['Next Monday']);
    expect(racesInWeek(events, '2030-03-04')).toEqual([]);
  });
});
