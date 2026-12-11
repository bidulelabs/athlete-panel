import { describe, expect, it } from 'vitest';
import { planSchema } from '@athlete-panel/contracts';
import { sortPlans } from '../../plugins/training/plan-order';
import { calendarId } from '../fixtures/calendar';

const today = '2030-10-29';

function plan(n: number, title: string, startDate: string | null) {
  return planSchema.parse({ id: calendarId(n), revision: 1, title, startDate });
}

function titles(plans: ReturnType<typeof sortPlans>) {
  return plans.map((item) => item.title);
}

describe('training plan order', () => {
  it('puts upcoming plans first, soonest first, and counts a plan starting today as upcoming', () => {
    const plans = [
      plan(1, 'Later', '2031-03-03'),
      plan(2, 'Today', today),
      plan(3, 'Sooner', '2030-11-04'),
    ];
    expect(titles(sortPlans(plans, today))).toEqual(['Today', 'Sooner', 'Later']);
  });

  it('puts started plans after upcoming ones, latest start first', () => {
    const plans = [
      plan(1, 'Old', '2020-01-06'),
      plan(2, 'Upcoming', '2030-11-04'),
      plan(3, 'Recent', '2030-10-21'),
    ];
    expect(titles(sortPlans(plans, today))).toEqual(['Upcoming', 'Recent', 'Old']);
  });

  it('puts unscheduled plans last, by title', () => {
    const plans = [
      plan(1, 'Unscheduled B', null),
      plan(2, 'Started', '2030-10-21'),
      plan(3, 'Unscheduled A', null),
    ];
    expect(titles(sortPlans(plans, today))).toEqual(['Started', 'Unscheduled A', 'Unscheduled B']);
  });

  it('breaks a tie on the start date by title, then by id, whatever the input order', () => {
    const plans = [
      plan(9, 'Base', '2030-11-04'),
      plan(8, 'Base', '2030-11-04'),
      plan(7, 'Alpha', '2030-11-04'),
    ];
    const expected = [calendarId(7), calendarId(8), calendarId(9)];
    expect(sortPlans(plans, today).map((item) => item.id)).toEqual(expected);
    expect(sortPlans([...plans].reverse(), today).map((item) => item.id)).toEqual(expected);
  });

  it('does not change the list it is given', () => {
    const plans = [plan(1, 'Later', '2031-03-03'), plan(2, 'Sooner', '2030-11-04')];
    sortPlans(plans, today);
    expect(titles(plans)).toEqual(['Later', 'Sooner']);
  });
});
