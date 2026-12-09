import { describe, expect, it } from 'vitest';
import {
  emptyWorkspace,
  type CommandInput,
  type Period,
  type RacePriority,
} from '@athlete-panel/contracts';
import { applyCommands } from '../../plugins/training/engine';
import {
  daysToRaceText,
  gapBeforeRace,
  racesInSeasonBlock,
  seasonHeadline,
  seasonTimeline,
  taperAndRecoveryDays,
  taperAndRecoveryLine,
} from '../../plugins/race-analysis/race-season';

const id = (number: number) => `00000000-0000-4000-8000-${number.toString().padStart(12, '0')}`;
const today = '2030-03-01';
const stateWith = (commands: CommandInput[]) =>
  commands.length === 0
    ? emptyWorkspace()
    : applyCommands(emptyWorkspace(), commands, { actor: 'owner' }).state;
const race = (
  number: number,
  date: string,
  priority?: RacePriority,
  kind: 'race' | 'goal' = 'race',
): CommandInput => ({
  action: 'event.create',
  values: {
    id: id(number),
    title: `Synthetic race ${number}`,
    date,
    kind,
    ...(priority && { priority }),
  },
});
const phase = (
  number: number,
  role: Period['role'],
  startDate: string,
  endDate: string,
): CommandInput => ({
  action: 'period.create',
  values: { id: id(100 + number), name: `Synthetic ${role}`, role, startDate, endDate },
});
const phasesOf = (...phases: CommandInput[]) => stateWith(phases).periods;
const seasonOf = (...races: CommandInput[]) => racesInSeasonBlock(stateWith(races).events, today);

describe('which races the Season block lists', () => {
  it('lists nothing without a race', () => {
    expect(seasonOf()).toEqual([]);
  });

  it('lists nothing for a single race, and everything from the second one', () => {
    expect(seasonOf(race(1, '2030-04-07'))).toEqual([]);
    expect(seasonOf(race(2, '2030-05-05'), race(1, '2030-04-07')).map((event) => event.id)).toEqual(
      [id(1), id(2)],
    );
  });

  it('keeps several races with the same priority, A included', () => {
    expect(
      seasonOf(
        race(1, '2030-04-07', 'A'),
        race(2, '2030-09-08', 'A'),
        race(3, '2030-06-02', 'C'),
      ).map((event) => event.priority),
    ).toEqual(['A', 'C', 'A']);
  });

  it('leaves out a past race, a race after one year and an event that is not a race', () => {
    const races = seasonOf(
      race(1, '2030-02-28'),
      race(2, '2030-04-07'),
      race(3, '2030-06-02'),
      race(4, '2031-03-02'),
      race(5, '2030-05-05', undefined, 'goal'),
    );
    expect(races.map((event) => event.id)).toEqual([id(2), id(3)]);
  });

  it('counts the race of today and the race exactly one year ahead', () => {
    expect(seasonOf(race(1, '2030-03-01'), race(2, '2031-03-01')).map((event) => event.id)).toEqual(
      [id(1), id(2)],
    );
  });

  it('lists nothing when the other race falls outside the year', () => {
    expect(seasonOf(race(1, '2030-04-07'), race(2, '2031-03-02'))).toEqual([]);
    expect(seasonOf(race(1, '2030-04-07'), race(2, '2030-02-28'))).toEqual([]);
  });
});

describe('days of taper and recovery read from the phases', () => {
  const raceDate = '2030-04-07';

  it('counts the taper up to the day before the race and the recovery from the day after', () => {
    const phases = phasesOf(
      phase(1, 'taper', '2030-04-01', '2030-04-06'),
      phase(2, 'recovery', '2030-04-08', '2030-04-12'),
    );
    expect(taperAndRecoveryDays(phases, raceDate)).toEqual({ taperDays: 6, recoveryDays: 5 });
    expect(taperAndRecoveryLine(phases, raceDate)).toBe(
      '6 days of taper · 5 days of recovery after',
    );
  });

  it('does not count the race day when the taper includes it', () => {
    const phases = phasesOf(
      phase(1, 'taper', '2030-04-01', '2030-04-07'),
      phase(2, 'recovery', '2030-04-08', '2030-04-11'),
    );
    expect(taperAndRecoveryDays(phases, raceDate)).toEqual({ taperDays: 6, recoveryDays: 4 });
  });

  it('does not count the race day when the recovery includes it', () => {
    const phases = phasesOf(
      phase(1, 'taper', '2030-04-01', '2030-04-06'),
      phase(2, 'recovery', '2030-04-07', '2030-04-11'),
    );
    expect(taperAndRecoveryDays(phases, raceDate)).toEqual({ taperDays: 6, recoveryDays: 4 });
  });

  it('says there is no taper phase instead of 0 days', () => {
    const phases = phasesOf(
      phase(1, 'build', '2030-03-20', '2030-04-06'),
      phase(2, 'recovery', '2030-04-08', '2030-04-11'),
    );
    expect(taperAndRecoveryLine(phases, raceDate)).toBe(
      'No taper phase · 4 days of recovery after',
    );
  });

  it('says there is no recovery phase instead of 0 days', () => {
    const phases = phasesOf(phase(1, 'taper', '2030-04-04', '2030-04-06'));
    expect(taperAndRecoveryLine(phases, raceDate)).toBe(
      '3 days of taper · No recovery phase after',
    );
  });

  it('says there is neither when no phase touches the race', () => {
    expect(taperAndRecoveryLine([], raceDate)).toBe('No taper or recovery phase yet');
  });

  it.each<[string, Period['role'], string, string]>([
    ['a taper that ends two days before the race', 'taper', '2030-04-01', '2030-04-05'],
    ['a recovery that starts two days after the race', 'recovery', '2030-04-09', '2030-04-12'],
    ['a taper that holds the race day in its middle', 'taper', '2030-04-02', '2030-04-12'],
    ['a recovery that holds the race day in its middle', 'recovery', '2030-04-02', '2030-04-12'],
    ['a build phase right before the race', 'build', '2030-04-01', '2030-04-06'],
    ['a base phase right after the race', 'base', '2030-04-08', '2030-04-12'],
  ])('ignores %s', (_name, role, startDate, endDate) => {
    const phases = phasesOf(phase(1, role, startDate, endDate));
    expect(taperAndRecoveryLine(phases, raceDate)).toBe('No taper or recovery phase yet');
  });

  it('ignores a taper phase that only holds the race day', () => {
    const phases = phasesOf(phase(1, 'taper', '2030-04-07', '2030-04-07'));
    expect(taperAndRecoveryDays(phases, raceDate)).toEqual({ taperDays: 0, recoveryDays: 0 });
  });

  it('uses the singular for one day', () => {
    const phases = phasesOf(
      phase(1, 'taper', '2030-04-06', '2030-04-06'),
      phase(2, 'recovery', '2030-04-08', '2030-04-08'),
    );
    expect(taperAndRecoveryLine(phases, raceDate)).toBe('1 day of taper · 1 day of recovery after');
  });

  it('reads each race from its own neighbours', () => {
    const phases = phasesOf(
      phase(1, 'taper', '2030-04-01', '2030-04-06'),
      phase(2, 'recovery', '2030-04-08', '2030-04-12'),
      phase(3, 'taper', '2030-05-20', '2030-06-01'),
    );
    expect(taperAndRecoveryLine(phases, '2030-06-02')).toBe(
      '13 days of taper · No recovery phase after',
    );
    expect(taperAndRecoveryLine(phases, raceDate)).toBe(
      '6 days of taper · 5 days of recovery after',
    );
  });
});

describe('a phase of the race day alone next to a taper or a recovery', () => {
  const raceDate = '2030-04-07';

  it.each([
    [
      'first',
      [
        phase(1, 'taper', '2030-04-07', '2030-04-07'),
        phase(2, 'taper', '2030-04-01', '2030-04-06'),
      ],
    ],
    [
      'last',
      [
        phase(2, 'taper', '2030-04-01', '2030-04-06'),
        phase(1, 'taper', '2030-04-07', '2030-04-07'),
      ],
    ],
  ])(
    'counts the taper before the race when a taper of the race day alone is %s',
    (_order, commands) => {
      expect(taperAndRecoveryDays(phasesOf(...commands), raceDate)).toEqual({
        taperDays: 6,
        recoveryDays: 0,
      });
    },
  );

  it.each([
    [
      'first',
      [
        phase(1, 'recovery', '2030-04-07', '2030-04-07'),
        phase(2, 'recovery', '2030-04-08', '2030-04-12'),
      ],
    ],
    [
      'last',
      [
        phase(2, 'recovery', '2030-04-08', '2030-04-12'),
        phase(1, 'recovery', '2030-04-07', '2030-04-07'),
      ],
    ],
  ])(
    'counts the recovery after the race when a recovery of the race day alone is %s',
    (_order, commands) => {
      expect(taperAndRecoveryDays(phasesOf(...commands), raceDate)).toEqual({
        taperDays: 0,
        recoveryDays: 5,
      });
    },
  );
});

describe('the line under the Season title', () => {
  const races = (...commands: CommandInput[]) => seasonOf(...commands);

  it('names the main goal with its date', () => {
    expect(
      seasonHeadline(races(race(1, '2030-04-07', 'C'), race(2, '2030-05-05', 'A')), today),
    ).toBe('Main goal: Synthetic race 2 on 5 May · 2 races in the next 10 weeks');
  });

  it('names every main goal when several races are A', () => {
    expect(
      seasonHeadline(
        races(race(1, '2030-04-07', 'A'), race(2, '2030-05-05', 'B'), race(3, '2030-09-08', 'A')),
        today,
      ),
    ).toBe(
      'Main goals: Synthetic race 1 on 7 Apr, Synthetic race 3 on 8 Sept · 3 races in the next 28 weeks',
    );
  });

  it('says there is no main goal when races have a priority but none is A', () => {
    expect(seasonHeadline(races(race(1, '2030-04-07', 'B'), race(2, '2030-05-05')), today)).toBe(
      'No main goal set · 2 races in the next 10 weeks',
    );
  });

  it('asks for a priority when no race has one', () => {
    expect(seasonHeadline(races(race(1, '2030-04-07'), race(2, '2030-05-05')), today)).toBe(
      'Set a priority on a race to see how it fits the season',
    );
  });

  it('writes one week in the singular', () => {
    expect(
      seasonHeadline(races(race(1, '2030-03-02', 'A'), race(2, '2030-03-05', 'C')), today),
    ).toBe('Main goal: Synthetic race 1 on 2 Mar · 2 races in the next week');
  });
});

describe('the words around a race card', () => {
  it('says how far a race is', () => {
    expect(daysToRaceText(today, '2030-03-01')).toBe('Race day');
    expect(daysToRaceText(today, '2030-03-02')).toBe('1 day to go');
    expect(daysToRaceText(today, '2030-03-14')).toBe('13 days to go');
    expect(daysToRaceText(today, '2030-04-05')).toBe('5 weeks to go');
  });

  it('says how long after the race before it', () => {
    expect(gapBeforeRace('2030-04-07', '2030-04-07')).toBe('Same day');
    expect(gapBeforeRace('2030-04-07', '2030-04-08')).toBe('1 day later');
    expect(gapBeforeRace('2030-04-07', '2030-04-20')).toBe('13 days later');
    expect(gapBeforeRace('2030-04-07', '2030-05-05')).toBe('4 weeks later');
  });
});

describe('the season timeline', () => {
  const races = seasonOf(race(1, '2030-03-11', 'C'), race(2, '2030-03-21', 'A'));

  it('runs from today to the end of the recovery after the last race', () => {
    const phases = phasesOf(phase(1, 'recovery', '2030-03-22', '2030-03-26'));
    const timeline = seasonTimeline(races, phases, today);
    expect(timeline).toMatchObject({ firstDay: today, lastDay: '2030-03-26' });
  });

  it('ends after the recovery that follows the last race when a recovery of the race day alone comes first', () => {
    const phases = phasesOf(
      phase(1, 'recovery', '2030-03-21', '2030-03-21'),
      phase(2, 'recovery', '2030-03-22', '2030-03-26'),
    );
    expect(seasonTimeline(races, phases, today).lastDay).toBe('2030-03-26');
  });

  it('ends on the last race when no recovery follows it', () => {
    expect(seasonTimeline(races, [], today).lastDay).toBe('2030-03-21');
  });

  it('places a race by its day and gives each mark its priority', () => {
    const { raceMarks } = seasonTimeline(races, [], today);
    expect(raceMarks.map(({ id: raceId, priority }) => [raceId, priority])).toEqual([
      [id(1), 'C'],
      [id(2), 'A'],
    ]);
    expect(raceMarks[0]!.left).toBeCloseTo((10.5 / 21) * 100);
    expect(raceMarks[1]!.left).toBeCloseTo((20.5 / 21) * 100);
  });

  it('cuts a phase that started before today and one that goes past the last day', () => {
    const phases = phasesOf(
      phase(1, 'build', '2030-02-01', '2030-03-10'),
      phase(2, 'taper', '2030-03-11', '2030-03-30'),
    );
    const { phaseBands } = seasonTimeline(races, phases, today);
    expect(phaseBands.map(({ role, left, width }) => ({ role, left, width }))).toEqual([
      { role: 'build', left: 0, width: (10 / 21) * 100 },
      { role: 'taper', left: (10 / 21) * 100, width: (11 / 21) * 100 },
    ]);
  });

  it('leaves out phases that ended before today or start after the last day', () => {
    const phases = phasesOf(
      phase(1, 'build', '2030-01-01', '2030-02-28'),
      phase(2, 'build', '2030-04-01', '2030-04-30'),
    );
    expect(seasonTimeline(races, phases, today).phaseBands).toEqual([]);
  });
});
