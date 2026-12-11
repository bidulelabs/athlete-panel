import { describe, expect, it } from 'vitest';
import {
  eventSchema,
  periodSchema,
  planSchema,
  workoutSchema,
  type EntityChange,
} from '@athlete-panel/contracts';
import { proposalRows } from '../../plugins/agent-bridge/proposal-diff';
import { editedWeekFacts, matchesChange } from '../../plugins/agent-bridge/proposal-presentation';
import {
  groupChangesByWeek,
  groupChangesByMonth,
  namesById,
  noProposalNames,
  planTitlesById,
  summarizeProposal,
  withPlanScheduleDates,
  isPerformedDateChange,
} from '../../plugins/agent-bridge/proposal-weeks';

const plan = planSchema.parse({
  id: '00000000-0000-4000-8000-000000000010',
  revision: 1,
  title: 'Base block',
  startDate: '2026-11-03',
});
const workout = (id: number, title: string) =>
  workoutSchema.parse({
    id: `00000000-0000-4000-8000-${String(id).padStart(12, '0')}`,
    revision: 1,
    title,
    sport: 'running',
    schedule: { kind: 'independent', date: '2026-11-01' },
  });
const created = (id: number, title: string, date: string): EntityChange => ({
  entity: 'workout',
  id: workout(id, title).id,
  before: null,
  after: workout(id, title),
  beforeEffectiveDate: null,
  afterEffectiveDate: date,
});
const titlesByWeek = (changes: EntityChange[], weekStartsOn: 0 | 1) =>
  groupChangesByWeek(changes, weekStartsOn).map((week) => ({
    weekStart: week.weekStart,
    titles: week.changes
      .map((change) => (change.after ?? change.before) as { title: string })
      .map((record) => record.title),
  }));

describe('proposal review weeks', () => {
  it('groups event dates and includes them in mixed summaries without derived date fields', () => {
    const event = eventSchema.parse({
      id: plan.id,
      revision: 1,
      title: 'Race target',
      kind: 'race',
      date: '2027-01-03',
    });
    const change: EntityChange = { entity: 'event', id: event.id, before: null, after: event };
    expect(summarizeProposal([change])).toMatchObject({
      from: event.date,
      to: event.date,
      added: 1,
    });
    expect(groupChangesByWeek([change], 1)[0]?.weekStart).toBe('2026-12-28');
    expect(groupChangesByWeek([change], 0)[0]?.weekStart).toBe('2027-01-03');
    expect(groupChangesByMonth([change])[0]?.month).toBe('2027-01');
    expect(summarizeProposal([created(2, 'Preparation', '2026-11-08'), change])).toMatchObject({
      from: '2026-11-08',
      to: event.date,
      added: 2,
    });
    expect(proposalRows(change)).toContainEqual({
      field: 'Type',
      before: 'Not present',
      after: 'Race',
    });
    expect(proposalRows(change)).toContainEqual({
      field: 'Date',
      before: 'Not present',
      after: event.date,
    });
    const moved: EntityChange = {
      ...change,
      before: event,
      after: { ...event, revision: 2, date: '2027-02-01' },
    };
    expect(summarizeProposal([moved])).toMatchObject({ from: event.date, to: '2027-02-01' });
    expect(groupChangesByMonth([moved])[0]?.month).toBe('2027-02');
    expect(groupChangesByMonth([{ ...change, before: event, after: null }])[0]?.month).toBe(
      '2027-01',
    );
  });
  it.each(['2026-12-03', '2026-12-04'])(
    'keeps the calendar move visible when the workout was performed on %s',
    (performedDate) => {
      const originalDay = '2026-12-01',
        newDay = '2026-12-03';
      const original = workoutSchema.parse({
        ...workout(1, 'Trail run'),
        schedule: { kind: 'plan', planId: plan.id, day: 1 },
      });
      const logged = workoutSchema.parse({
        ...original,
        revision: 2,
        completion: {
          status: 'completed',
          source: 'manual',
          activityId: null,
          performedDate,
        },
      });
      const changes = withPlanScheduleDates([
        {
          entity: 'workout',
          id: original.id,
          before: original,
          after: logged,
          beforeEffectiveDate: originalDay,
          afterEffectiveDate: performedDate,
        },
        {
          entity: 'plan',
          id: plan.id,
          before: { ...plan, startDate: originalDay },
          after: { ...plan, revision: 2, startDate: newDay },
        },
      ]);
      const change = changes[0]!;
      expect(isPerformedDateChange(change)).toBe(false);
      expect(proposalRows(change)).toContainEqual({
        field: 'Calendar date',
        before: originalDay,
        after: newDay,
      });
      expect(proposalRows(change)).toContainEqual(
        expect.objectContaining({
          field: expect.stringMatching(/performed date/i),
          after: performedDate,
        }),
      );
      expect(matchesChange(change, newDay, 'workout', '')).toBe(true);
      expect(summarizeProposal(changes)).toMatchObject({ from: originalDay, to: performedDate });
    },
  );

  it('splits a Sunday and the next Monday only when weeks start on Monday', () => {
    const changes = [
      created(1, 'Monday run', '2026-11-02'),
      created(2, 'Sunday run', '2026-11-01'),
    ];
    expect(titlesByWeek(changes, 1)).toEqual([
      { weekStart: '2026-10-26', titles: ['Sunday run'] },
      { weekStart: '2026-11-02', titles: ['Monday run'] },
    ]);
    expect(titlesByWeek(changes, 0)).toEqual([
      { weekStart: '2026-11-01', titles: ['Sunday run', 'Monday run'] },
    ]);
  });

  it('puts plan records first, then weeks in date order', () => {
    const planCreated: EntityChange = { entity: 'plan', id: plan.id, before: null, after: plan };
    const changes = [
      created(1, 'Later run', '2026-11-12'),
      planCreated,
      created(3, 'Earlier run', '2026-11-04'),
    ];
    expect(titlesByWeek(changes, 1)).toEqual([
      { weekStart: null, titles: ['Base block'] },
      { weekStart: '2026-11-02', titles: ['Earlier run'] },
      { weekStart: '2026-11-09', titles: ['Later run'] },
    ]);
  });

  it('keeps a deleted workout in the week it leaves', () => {
    const removed = workout(1, 'Removed run');
    expect(
      titlesByWeek(
        [
          {
            entity: 'workout',
            id: removed.id,
            before: removed,
            after: null,
            beforeEffectiveDate: '2026-11-05',
            afterEffectiveDate: null,
          },
        ],
        1,
      ),
    ).toEqual([{ weekStart: '2026-11-02', titles: ['Removed run'] }]);
  });

  it('shows a workout moved to another week only in its new week', () => {
    const moved = workout(1, 'Moved run');
    const change: EntityChange = {
      entity: 'workout',
      id: moved.id,
      before: moved,
      after: { ...moved, revision: 2 },
      beforeEffectiveDate: '2026-11-03',
      afterEffectiveDate: '2026-11-10',
    };
    expect(titlesByWeek([change], 1)).toEqual([{ weekStart: '2026-11-09', titles: ['Moved run'] }]);
  });
});

describe('proposal review plan names', () => {
  it.each([
    { before: null, after: plan, from: '2026-11-03', to: '2026-11-03' },
    { before: plan, after: null, from: '2026-11-03', to: '2026-11-03' },
    {
      before: plan,
      after: { ...plan, startDate: '2026-12-01' },
      from: '2026-11-03',
      to: '2026-12-01',
    },
    {
      before: plan,
      after: { ...plan, startDate: '2026-01-01' },
      from: '2026-01-01',
      to: '2026-11-03',
    },
    { before: null, after: { ...plan, startDate: null }, from: undefined, to: undefined },
  ])(
    'includes plan dates in the overview without changing grouping: $from through $to',
    ({ before, after, from, to }) => {
      const change: EntityChange = { entity: 'plan', id: plan.id, before, after };
      expect(summarizeProposal([change])).toMatchObject({ from, to });
      expect(groupChangesByWeek([change], 1)[0]?.weekStart).toBeNull();
    },
  );
  it('names a plan created by the same proposal instead of showing its id', () => {
    const planWorkout = workoutSchema.parse({
      ...workout(1, 'Plan run'),
      schedule: { kind: 'plan', planId: plan.id, day: 1 },
    });
    const changes: EntityChange[] = [
      { entity: 'plan', id: plan.id, before: null, after: plan },
      { entity: 'workout', id: planWorkout.id, before: null, after: planWorkout },
    ];
    const titles = planTitlesById([{ id: 'existing', title: 'Existing plan' }], changes);
    expect(titles).toEqual({ existing: 'Existing plan', [plan.id]: 'Base block' });
    expect(
      proposalRows(changes[1]!, 'metric', { ...noProposalNames, records: titles }),
    ).toContainEqual({
      field: 'Schedule · Plan',
      before: 'Not present',
      after: 'Base block',
    });
    expect(proposalRows(changes[1]!, 'metric', noProposalNames)).toContainEqual({
      field: 'Schedule · Plan',
      before: 'Not present',
      after: plan.id,
    });
  });
});

it('groups month-boundary weeks without duplicating moves or deletions and summarizes exact changes', async () => {
  const { groupChangesByMonth, summarizeProposal } =
    await import('../../plugins/agent-bridge/proposal-weeks');
  const added = created(1, 'January', '2027-01-31');
  const moved = {
    ...created(2, 'Moved', '2027-02-01'),
    before: workout(2, 'Moved'),
    beforeEffectiveDate: '2026-12-01',
  };
  const deleted = {
    ...created(3, 'Deleted', '2027-02-02'),
    before: workout(3, 'Deleted'),
    after: null,
    beforeEffectiveDate: '2027-02-02',
    afterEffectiveDate: null,
  };
  const changes = [deleted, added, moved];
  const months = groupChangesByMonth(changes);
  expect(months.map((month) => [month.month, month.changes.length])).toEqual([
    ['2027-01', 1],
    ['2027-02', 2],
  ]);
  expect(new Set(months.flatMap((month) => month.changes.map((change) => change.id))).size).toBe(3);
  expect(summarizeProposal(changes)).toEqual({
    from: '2026-12-01',
    to: '2027-02-02',
    sports: ['running'],
    added: 1,
    changed: 1,
    deleted: 1,
  });
});

describe('phase in review', () => {
  const period = periodSchema.parse({
    id: '00000000-0000-4000-8000-000000000020',
    revision: 1,
    name: 'Winter base',
    role: 'base',
    startDate: '2026-11-02',
    endDate: '2027-01-31',
    weeklyDurationSeconds: {
      firstWeek: { min: 28800, max: 32400 },
      lastWeek: { min: 36000, max: 39600 },
    },
    weeklyElevationGainMeters: {
      firstWeek: { min: 1000, max: 1200 },
      lastWeek: { min: 1600, max: 1800 },
    },
  });
  const change = { entity: 'period', before: null, after: period } as EntityChange;

  it('reads targets in hours and profile units, and the role in words', () => {
    expect(proposalRows(change)).toEqual(
      expect.arrayContaining([
        { field: 'Role', before: 'Not present', after: 'Base' },
        { field: 'Weekly hours · First week · Minimum', before: 'Not present', after: '8 h' },
        {
          field: 'Weekly climbing · Last week · Maximum',
          before: 'Not present',
          after: '1800 m',
        },
      ]),
    );
    expect(proposalRows(change, 'imperial')).toContainEqual({
      field: 'Weekly climbing · First week · Minimum',
      before: 'Not present',
      after: '3280.84 ft',
    });
  });

  it('reads an edited week by its date, in hours and profile units', () => {
    const edited = periodSchema.parse({
      ...period,
      revision: 2,
      editedWeeks: {
        '2026-11-16': { weeklyDurationSeconds: { min: 21600, max: 28800 } },
        '2026-11-30': { weeklyElevationGainMeters: { min: 600, max: 800 } },
      },
    });
    expect(
      proposalRows({ entity: 'period', before: period, after: edited } as EntityChange),
    ).toEqual([
      {
        field: 'Edited weeks · Week of 2026-11-16 · Weekly hours · Minimum',
        before: 'Not present',
        after: '6 h',
      },
      {
        field: 'Edited weeks · Week of 2026-11-16 · Weekly hours · Maximum',
        before: 'Not present',
        after: '8 h',
      },
      {
        field: 'Edited weeks · Week of 2026-11-30 · Weekly climbing · Minimum',
        before: 'Not present',
        after: '600 m',
      },
      {
        field: 'Edited weeks · Week of 2026-11-30 · Weekly climbing · Maximum',
        before: 'Not present',
        after: '800 m',
      },
    ]);
  });

  it('names each edited week with its hours target in the summary', () => {
    const edited = periodSchema.parse({
      ...period,
      editedWeeks: {
        '2026-11-16': { weeklyDurationSeconds: { min: 21600, max: 28800 } },
        '2026-11-30': { weeklyElevationGainMeters: { min: 600, max: 800 } },
      },
    });
    expect(editedWeekFacts(edited)).toEqual([
      'week of Mon 16 Nov edited to 6h–8h',
      expect.stringMatching(/^week of Mon 30 Nov edited to \d+h/),
    ]);
    expect(editedWeekFacts(period)).toEqual([]);
  });

  it('dates the change from the first to the last day of the period', () => {
    expect(groupChangesByWeek([change], 1).map((week) => week.weekStart)).toEqual(['2026-11-02']);
    expect(summarizeProposal([change])).toMatchObject({ from: '2026-11-02', to: '2027-01-31' });
  });
});

describe('names of the records a change points to', () => {
  it('reads plans, races, sessions and products from the workspace and the change', () => {
    const race = eventSchema.parse({
      id: '00000000-0000-4000-8000-000000000020',
      revision: 1,
      title: 'Synthetic race',
      kind: 'race',
      date: '2027-06-20',
    });
    const productId = '00000000-0000-4000-8000-000000000030';
    const names = namesById(
      {
        plans: [{ id: plan.id, title: plan.title }],
        events: [{ id: race.id, title: race.title }],
        workouts: [{ id: workout(1, 'Long run').id, title: 'Long run' }],
        profile: {
          nutrition: {
            products: [
              { id: productId, name: 'Synthetic gel', kind: 'gel', carbohydrateGrams: 30 },
            ],
          },
        },
      },
      [],
    );
    expect(names.records).toEqual({
      [plan.id]: 'Base block',
      [race.id]: 'Synthetic race',
      [workout(1, 'Long run').id]: 'Long run',
    });
    expect(names.productsBefore).toEqual({ [productId]: 'Synthetic gel' });
    expect(names.productsAfter).toEqual({ [productId]: 'Synthetic gel' });
    expect(namesById({ plans: [], events: [], workouts: [] }, [])).toEqual(noProposalNames);
  });

  it('tells apart products that share a name', () => {
    const product = (id: number, kind: string, carbohydrateGrams: number | null) => ({
      id: `00000000-0000-4000-8000-0000000001${id}`,
      name: 'Orchard gel',
      kind,
      carbohydrateGrams,
    });
    const namesOf = (...products: ReturnType<typeof product>[]) =>
      Object.values(
        namesById({ plans: [], events: [], workouts: [], profile: { nutrition: { products } } }, [])
          .productsAfter,
      );
    expect(namesOf(product(1, 'gel', 30), product(2, 'gel', 45))).toEqual([
      'Orchard gel (30 g carbs)',
      'Orchard gel (45 g carbs)',
    ]);
    expect(namesOf(product(1, 'gel', 30), product(2, 'chew', 30))).toEqual([
      'Orchard gel (gel)',
      'Orchard gel (chew)',
    ]);
    expect(namesOf(product(1, 'gel', 30), product(2, 'gel', 30))).toEqual([
      'Orchard gel (1)',
      'Orchard gel (2)',
    ]);
    expect(namesOf(product(1, 'gel', null))).toEqual(['Orchard gel']);
  });
});

describe('weeks and months a workout moves out of', () => {
  const moved = created(1, 'Moved run', '2026-11-12');

  it('adds a week with no edit when the workout leaves a week the proposal has no other change in', () => {
    const weeks = groupChangesByWeek([moved], 1, ['2026-11-03']);
    expect(weeks.map((week) => [week.weekStart, week.changes.length, week.datesLeft])).toEqual([
      ['2026-11-02', 0, ['2026-11-03']],
      ['2026-11-09', 1, []],
    ]);
  });

  it('puts the date in the week of its other change, and keeps the undated group first', () => {
    const undated: EntityChange = {
      entity: 'plan',
      id: plan.id,
      before: null,
      after: plan,
    };
    const weeks = groupChangesByWeek([moved, undated], 1, ['2026-11-12', '2026-11-13']);
    expect(weeks.map((week) => [week.weekStart, week.changes.length, week.datesLeft])).toEqual([
      [null, 1, []],
      ['2026-11-09', 1, ['2026-11-12', '2026-11-13']],
    ]);
  });

  it('adds a month with no edit when the workout leaves a month the proposal has no other change in', () => {
    const months = groupChangesByMonth([moved], ['2026-10-30']);
    expect(months.map((month) => [month.month, month.changes.length, month.datesLeft])).toEqual([
      ['2026-10', 0, ['2026-10-30']],
      ['2026-11', 1, []],
    ]);
  });
});
