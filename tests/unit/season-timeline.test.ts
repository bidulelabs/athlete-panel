import { describe, expect, it } from 'vitest';
import {
  emptyWorkspace,
  type CommandInput,
  type Period,
  type Plan,
  type RacePriority,
} from '@athlete-panel/contracts';
import { applyCommands } from '../../plugins/training/engine';
import {
  activePlan,
  activePlanPhases,
  planTimelineLastDay,
  planWeekTimeline,
  seasonTimeline,
  timelineFirstDay,
} from '../../plugins/training/season-timeline-positions';

const id = (number: number) => `00000000-0000-4000-8000-${number.toString().padStart(12, '0')}`;
const today = '2030-03-06';
const weekStart = '2030-03-04';
const stateWith = (commands: CommandInput[]) =>
  applyCommands(emptyWorkspace(), commands, { actor: 'owner' }).state;
const plan = (number: number, startDate: string | null): CommandInput => ({
  action: 'plan.create',
  values: { id: id(number), title: `Synthetic plan ${number}`, startDate },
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
const raceOn = (number: number, date: string, priority?: RacePriority) => ({
  id: id(200 + number),
  title: `Synthetic race ${number}`,
  date,
  priority,
});
const plansOf = (...commands: CommandInput[]): Plan[] => stateWith(commands).plans;
const phasesOf = (...commands: CommandInput[]) => stateWith(commands).periods;

describe('the active plan', () => {
  it('is the scheduled plan that started last, whatever the order', () => {
    const plans = plansOf(plan(1, '2030-01-07'), plan(2, '2030-02-18'), plan(3, '2030-04-01'));
    expect(activePlan(plans, today)?.id).toBe(id(2));
  });

  it('counts a plan that starts today', () => {
    expect(activePlan(plansOf(plan(1, '2030-01-07'), plan(2, today)), today)?.id).toBe(id(2));
  });

  it('is nothing when no plan has started, or when plans have no start date', () => {
    expect(activePlan(plansOf(plan(1, '2030-04-01'), plan(2, null)), today)).toBeUndefined();
    expect(activePlan([], today)).toBeUndefined();
  });

  it('holds the phases of that plan only, up to the next plan', () => {
    const state = stateWith([
      plan(1, '2030-01-07'),
      plan(2, '2030-02-18'),
      plan(3, '2030-04-01'),
      phase(1, 'base', '2030-01-07', '2030-02-17'),
      phase(2, 'build', '2030-02-18', '2030-03-24'),
      phase(3, 'taper', '2030-03-25', '2030-03-31'),
      phase(4, 'build', '2030-04-01', '2030-04-30'),
    ]);
    expect(activePlanPhases(state.plans, state.periods, today).map((entry) => entry.id)).toEqual([
      id(102),
      id(103),
    ]);
  });

  it('has no phases without an active plan', () => {
    const state = stateWith([plan(1, '2030-04-01'), phase(1, 'build', '2030-04-01', '2030-04-30')]);
    expect(activePlanPhases(state.plans, state.periods, today)).toEqual([]);
  });
});

describe('the first and last day of a timeline', () => {
  const phases = phasesOf(
    phase(1, 'build', '2030-02-18', '2030-03-24'),
    phase(2, 'taper', '2030-03-25', '2030-03-31'),
  );

  it('starts on the first phase of the active plan', () => {
    expect(timelineFirstDay(phases, today)).toBe('2030-02-18');
  });

  it('starts today without phases, or when the first phase has not started', () => {
    expect(timelineFirstDay([], today)).toBe(today);
    expect(timelineFirstDay(phasesOf(phase(1, 'build', '2030-03-11', '2030-03-24')), today)).toBe(
      today,
    );
  });

  it('ends on the last phase, or today when the phases are over', () => {
    expect(planTimelineLastDay(phases, today, [])).toBe('2030-03-31');
    expect(planTimelineLastDay(phases, '2030-04-15', [])).toBe('2030-04-15');
    expect(planTimelineLastDay([], today, [])).toBe(today);
  });

  it('reaches a race on the day after the last phase, as when a taper ends the day before', () => {
    expect(planTimelineLastDay(phases, today, [{ date: '2030-04-01' }])).toBe('2030-04-01');
  });

  it('does not reach a race two days after the last phase, or a race inside it', () => {
    expect(
      planTimelineLastDay(phases, today, [{ date: '2030-04-02' }, { date: '2030-03-28' }]),
    ).toBe('2030-03-31');
  });
});

describe('the positions on a timeline', () => {
  const firstDay = '2030-02-27';
  const lastDay = '2030-03-26';
  const positions = (phases: Period[], races = [raceOn(1, '2030-03-12', 'A')]) =>
    seasonTimeline({ races, phases, firstDay, lastDay, today, weekStart });

  it('places the current week and the middle of today by day', () => {
    const { currentWeek } = positions([]);
    expect(currentWeek.left).toBeCloseTo((5 / 28) * 100);
    expect(currentWeek.width).toBeCloseTo((7 / 28) * 100);
    expect(currentWeek.todayLeft).toBeCloseTo((7.5 / 28) * 100);
  });

  it('keeps the current week inside the timeline when the week starts before the first day', () => {
    const { currentWeek } = seasonTimeline({
      races: [],
      phases: [],
      firstDay: today,
      lastDay,
      today,
      weekStart,
    });
    expect(currentWeek.left).toBe(0);
    expect(currentWeek.width).toBeCloseTo((5 / 21) * 100);
  });

  it('places a race by its day and gives its title, date and priority to the mark', () => {
    const { raceMarks } = positions([]);
    expect(raceMarks).toEqual([
      {
        id: id(201),
        title: 'Synthetic race 1',
        priority: 'A',
        date: '2030-03-12',
        left: (13.5 / 28) * 100,
      },
    ]);
  });

  it('leaves out races before the first day and after the last day, and keeps both ends', () => {
    const races = [
      raceOn(1, '2030-02-26'),
      raceOn(2, firstDay),
      raceOn(3, lastDay),
      raceOn(4, '2030-03-27'),
    ];
    expect(positions([], races).raceMarks.map((mark) => mark.id)).toEqual([id(202), id(203)]);
  });

  it('cuts a phase that started before the first day and one that goes past the last day', () => {
    const phases = phasesOf(
      phase(1, 'build', '2030-02-01', '2030-03-10'),
      phase(2, 'taper', '2030-03-11', '2030-04-30'),
    );
    expect(
      positions(phases).phaseBands.map(({ role, left, width }) => ({ role, left, width })),
    ).toEqual([
      { role: 'build', left: 0, width: (12 / 28) * 100 },
      { role: 'taper', left: (12 / 28) * 100, width: (16 / 28) * 100 },
    ]);
  });

  it('leaves out phases that end before the first day or start after the last day', () => {
    const phases = phasesOf(
      phase(1, 'build', '2030-01-01', '2030-02-26'),
      phase(2, 'build', '2030-03-27', '2030-04-30'),
    );
    expect(positions(phases).phaseBands).toEqual([]);
  });
});

describe('weeks on the training timeline', () => {
  const block = {
    phases: phasesOf(
      phase(1, 'build', '2030-02-25', '2030-03-06'),
      phase(2, 'taper', '2030-03-07', '2030-03-17'),
    ),
    races: [raceOn(1, '2030-03-04'), raceOn(2, '2030-03-18', 'A')],
    today,
    firstDay: weekStart,
    end: '2030-03-17',
    weekCount: 2,
  };

  it('aligns a midweek phase change and a race just after the taper with the same two weeks', () => {
    const { phaseBands, raceMarks } = planWeekTimeline(block);
    expect(phaseBands[0]?.left).toBe(0);
    expect(phaseBands[0]?.width).toBeCloseTo(300 / 14);
    expect(phaseBands[1]?.left).toBeCloseTo(300 / 14);
    expect(raceMarks[0]?.left).toBeCloseTo(50 / 14);
    expect(raceMarks[1]).toMatchObject({ date: '2030-03-18', left: 100 });
  });

  it('keeps dates from the next plan off the axis even when it starts midweek', () => {
    const { phaseBands, raceMarks } = planWeekTimeline({ ...block, next: '2030-03-11' });
    expect(phaseBands[1]?.width).toBeCloseTo(400 / 14);
    expect(raceMarks.map((r) => r.date)).toEqual(['2030-03-04']);
    expect(planWeekTimeline({ ...block, next: '2030-03-18' }).raceMarks).toHaveLength(1);
  });

  it('only shows the finish race on the final page', () => {
    const first = planWeekTimeline({ ...block, weekCount: 1 });
    const last = planWeekTimeline({ ...block, weekCount: 1, firstDay: '2030-03-11' });
    expect(first.raceMarks.map((r) => r.date)).toEqual(['2030-03-04']);
    expect(last.raceMarks.map((r) => r.date)).toEqual(['2030-03-18']);
    expect(last.phaseBands[0]).toMatchObject({ left: 0, width: 100 });
  });
});
