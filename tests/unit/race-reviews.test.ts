import { describe, expect, it } from 'vitest';
import {
  emptyWorkspace,
  proposalContextSchema,
  workspaceStateSchema,
  type CommandInput,
  type RaceReview,
  type WorkspaceState,
} from '@athlete-panel/contracts';
import { applyCommands, validateWorkspace } from '../../plugins/training/engine';
import { eventDeleteQuestion } from '../../plugins/training/delete-questions';
import { recordName } from '../../plugins/training/history-summary';

const id = (number: number) => `00000000-0000-4000-8000-${number.toString().padStart(12, '0')}`;
const raceId = id(1);
const goalId = id(2);
const raceWithoutPlanId = id(3);
const otherRaceId = id(4);
const reviewId = id(10);
const [firstStationId, lastStationId, thirdStationId] = [id(21), id(22), id(23)];
const fuelingId = id(31);
const pastDate = '2025-08-30';
const today = new Date().toISOString().slice(0, 10);
const run = (state: WorkspaceState, commands: CommandInput[], actor: 'owner' | 'agent' = 'owner') =>
  applyCommands(state, commands, { actor });

const station = (stationId: string, name: string, distanceMeters: number, stopSeconds: number) => ({
  id: stationId,
  name,
  distanceMeters,
  cutoff: { dayOffset: 0, time: '14:00' },
  stopSeconds,
  water: true,
  food: '',
  dropBag: [],
  action: '',
});
const racePlanCommand = (eventId: string, planId: string): CommandInput => ({
  action: 'racePlan.create',
  values: {
    id: planId,
    eventId,
    courseId: id(50),
    startTime: '06:00',
    finishCutoff: { dayOffset: 0, time: '20:00' },
    effortPercent: 5,
    weatherPercent: 2,
    stations: [
      station(firstStationId, 'La Combe', 10000, 300),
      station(lastStationId, 'Col du Midi', 20000, 600),
      station(thirdStationId, 'Lac Bleu', 30000, 0),
    ],
  },
});
const training = (raceDate = pastDate) =>
  run(emptyWorkspace(), [
    {
      action: 'event.create',
      values: { id: raceId, title: 'Alpine Trail 42', kind: 'race', date: raceDate },
    },
    {
      action: 'event.create',
      values: { id: goalId, title: 'Sub 4h', kind: 'goal', date: pastDate },
    },
    {
      action: 'event.create',
      values: { id: raceWithoutPlanId, title: 'Lake Trail', kind: 'race', date: pastDate },
    },
    {
      action: 'event.create',
      values: { id: otherRaceId, title: 'Hill Trail', kind: 'race', date: pastDate },
    },
    racePlanCommand(raceId, id(40)),
    racePlanCommand(otherRaceId, id(41)),
  ]).state;

const range = { seconds: 40000, lowSeconds: 39000, highSeconds: 41000 };
const plannedFor = (
  state: WorkspaceState,
  eventId = raceId,
): NonNullable<RaceReview['planned']> => {
  const plan = state.racePlans.find((candidate) => candidate.eventId === eventId)!;
  return {
    frozenAt: new Date().toISOString(),
    planRevision: plan.revision,
    courseId: plan.writtenFor.courseId,
    startTime: plan.startTime,
    finishCutoff: plan.finishCutoff,
    effortPercent: plan.effortPercent,
    weatherPercent: plan.weatherPercent,
    estimate: { seconds: 30000, lowSeconds: 29000, highSeconds: 31000 },
    finish: range,
    stations: plan.stations.map((item) => ({
      id: item.id,
      name: item.name,
      distanceMeters: item.distanceMeters,
      cutoff: item.cutoff,
      stopSeconds: item.stopSeconds,
      beyondCourse: false,
      arrival: range,
    })),
    fueling: [
      {
        id: fuelingId,
        productName: 'Gel',
        carbohydrateGrams: 25,
        fluidMillilitres: null,
        plannedServings: 8,
      },
    ],
  };
};
const createReview = (
  state: WorkspaceState,
  values: Record<string, unknown> = {},
  eventId = raceId,
): CommandInput =>
  ({
    action: 'raceReview.create',
    values: {
      id: reviewId,
      eventId,
      raceDate: pastDate,
      planned: 'planned' in values ? values.planned : plannedFor(state, eventId),
      ...values,
    },
  }) as CommandInput;
const withReview = (values: Record<string, unknown> = {}, state = training()) =>
  run(state, [createReview(state, values)]).state;
const at = (time: string, dayOffset = 0) => ({ dayOffset, time });
const entered = (
  stationId: string,
  arrivedAt: ReturnType<typeof at> | null,
  stopSeconds: number | null = null,
) => ({
  stationId,
  arrivedAt,
  stopSeconds,
});
const update = (state: WorkspaceState, values: Record<string, unknown>) =>
  run(state, [
    {
      action: 'raceReview.update',
      id: reviewId,
      expectedRevision: state.raceReviews[0]!.revision,
      values,
    },
  ] as CommandInput[]);

describe('creating a race review', () => {
  it('stores the frozen plan with empty facts', () => {
    const state = withReview();
    expect(state.raceReviews).toMatchObject([
      {
        id: reviewId,
        revision: 1,
        eventId: raceId,
        raceDate: pastDate,
        activity: null,
        outcome: null,
        outcomeStationId: null,
        startedAt: null,
        finishedAt: null,
        stations: [],
        fueling: [],
        explanation: '',
        lessons: [],
      },
    ]);
    expect(state.raceReviews[0]!.planned!.stations).toHaveLength(3);
  });

  it('copies the profile timezone, or UTC without a profile', () => {
    expect(withReview().raceReviews[0]!.timezone).toBe('UTC');
    const state = run(training(), [
      { action: 'profile.set', expectedRevision: null, values: { timezone: 'Europe/Paris' } },
    ]).state;
    expect(withReview({}, state).raceReviews[0]!.timezone).toBe('Europe/Paris');
  });

  it('refuses a timezone sent by the client', () => {
    const state = training();
    expect(() => run(state, [createReview(state, { timezone: 'Asia/Tokyo' })])).toThrow();
  });

  it('refuses a race that is still to come and accepts a race held today', () => {
    expect(() => withReview({ raceDate: '2999-01-01' }, training('2999-01-01'))).toThrow(
      'Review a race on its day or after.',
    );
    const state = training(today);
    expect(withReview({ raceDate: today }, state).raceReviews).toHaveLength(1);
  });

  it('refuses a goal and an unknown race', () => {
    const state = training();
    expect(() => run(state, [createReview(state, { planned: null }, goalId)])).toThrow(
      'A race review needs a race.',
    );
    expect(() => run(state, [createReview(state, { eventId: id(99) })])).toThrow(
      'A race review needs a race.',
    );
  });

  it('refuses a race date different from the race', () => {
    expect(() => withReview({ raceDate: '2025-08-31' })).toThrow(
      'The race date differs from the race.',
    );
  });

  it('refuses a second review for the same race and accepts one for another race', () => {
    const state = withReview();
    expect(() => run(state, [createReview(state, { id: id(11) })])).toThrow(
      'This race already has a review.',
    );
    expect(
      run(state, [createReview(state, { id: id(11) }, otherRaceId)]).state.raceReviews,
    ).toHaveLength(2);
  });

  it('accepts no plan for a race without a plan and refuses it for a race with one', () => {
    const state = training();
    const withoutPlan = createReview(state, { planned: null }, raceWithoutPlanId);
    expect(run(state, [withoutPlan]).state.raceReviews[0]!.planned).toBeNull();
    expect(() => run(state, [createReview(state, { planned: null })])).toThrow(
      'Start the review from the saved plan.',
    );
    expect(() =>
      run(state, [createReview(state, { planned: plannedFor(state) }, raceWithoutPlanId)]),
    ).toThrow('This race has no saved plan.');
  });

  describe('against the saved plan', () => {
    const changeStation =
      (field: string, value: unknown) => (planned: NonNullable<RaceReview['planned']>) => ({
        ...planned,
        stations: planned.stations.map((item, index) =>
          index === 0 ? { ...item, [field]: value } : item,
        ),
      });
    it.each([
      [
        'plan revision',
        (p: NonNullable<RaceReview['planned']>) => ({ ...p, planRevision: p.planRevision + 1 }),
        'The plan changed since this review started: review the plan again',
      ],
      [
        'course',
        (p: NonNullable<RaceReview['planned']>) => ({ ...p, courseId: id(51) }),
        'Course differs from the saved plan: review the plan again',
      ],
      [
        'start time',
        (p: NonNullable<RaceReview['planned']>) => ({ ...p, startTime: '07:00' }),
        'Start time differs from the saved plan: review the plan again',
      ],
      [
        'finish cutoff',
        (p: NonNullable<RaceReview['planned']>) => ({ ...p, finishCutoff: at('21:00') }),
        'Finish cutoff differs from the saved plan: review the plan again',
      ],
      [
        'effort',
        (p: NonNullable<RaceReview['planned']>) => ({ ...p, effortPercent: 0 }),
        'Effort differs from the saved plan: review the plan again',
      ],
      [
        'weather',
        (p: NonNullable<RaceReview['planned']>) => ({ ...p, weatherPercent: 0 }),
        'Weather differs from the saved plan: review the plan again',
      ],
      [
        'a missing station',
        (p: NonNullable<RaceReview['planned']>) => ({ ...p, stations: p.stations.slice(1) }),
        'The aid stations differ from the saved plan: review the plan again',
      ],
      [
        'a station id',
        changeStation('id', id(98)),
        'The aid stations differ from the saved plan: review the plan again',
      ],
      [
        'a station name',
        changeStation('name', 'Elsewhere'),
        'Station La Combe name differs from the saved plan: review the plan again',
      ],
      [
        'a station distance',
        changeStation('distanceMeters', 10001),
        'Station La Combe distance differs from the saved plan: review the plan again',
      ],
      [
        'a station cutoff',
        changeStation('cutoff', at('15:00')),
        'Station La Combe cutoff differs from the saved plan: review the plan again',
      ],
      [
        'a station stop',
        changeStation('stopSeconds', 301),
        'Station La Combe stop differs from the saved plan: review the plan again',
      ],
    ])('refuses a different %s', (_label, change, message) => {
      const state = training();
      expect(() =>
        run(state, [createReview(state, { planned: change(plannedFor(state)) })]),
      ).toThrow(message);
    });

    it('accepts times and fueling that only the client knows', () => {
      const state = training();
      const planned = plannedFor(state);
      const changed = {
        ...planned,
        estimate: null,
        finish: null,
        stations: planned.stations.map((item) => ({ ...item, arrival: null, beyondCourse: true })),
      };
      expect(
        run(state, [createReview(state, { planned: changed })]).state.raceReviews,
      ).toHaveLength(1);
    });

    it('refuses a plan frozen more than a minute ahead and accepts 30 seconds ahead', () => {
      const state = training();
      const frozenAt = (milliseconds: number) =>
        createReview(state, {
          planned: {
            ...plannedFor(state),
            frozenAt: new Date(Date.now() + milliseconds).toISOString(),
          },
        });
      expect(() => run(state, [frozenAt(120_000)])).toThrow(
        'The plan cannot be frozen in the future.',
      );
      expect(run(state, [frozenAt(30_000)]).state.raceReviews).toHaveLength(1);
    });
  });
});

describe('the references of a race review', () => {
  const refused = (values: Record<string, unknown>, message: string) =>
    expect(() => withReview(values)).toThrow(message);
  const accepted = (values: Record<string, unknown>) =>
    expect(withReview(values).raceReviews).toHaveLength(1);

  it('refuses an aid station, a product or an outcome station that the frozen plan does not hold', () => {
    refused(
      { stations: [entered(id(97), null)] },
      'A race review aid station must come from the frozen plan.',
    );
    refused(
      { fueling: [{ fuelingId: id(97), takenServings: 1 }] },
      'A race review product must come from the frozen plan.',
    );
    refused(
      { outcome: 'missedCutoff', outcomeStationId: id(97) },
      'The outcome aid station must come from the frozen plan.',
    );
    accepted({
      stations: [entered(firstStationId, null)],
      fueling: [{ fuelingId, takenServings: 1 }],
    });
  });

  it('refuses stations and products when the review has no plan', () => {
    const state = training();
    const without = (values: Record<string, unknown>) =>
      run(state, [createReview(state, { planned: null, ...values }, raceWithoutPlanId)]);
    expect(() => without({ stations: [entered(firstStationId, null)] })).toThrow('frozen plan');
    expect(() => without({ fueling: [{ fuelingId, takenServings: 1 }] })).toThrow('frozen plan');
    expect(
      without({ outcome: 'finished', finishedAt: at('15:00') }).state.raceReviews,
    ).toHaveLength(1);
  });

  it('refuses an id listed twice and accepts distinct ones', () => {
    refused(
      { stations: [entered(firstStationId, null), entered(firstStationId, null)] },
      'lists each aid station once',
    );
    refused(
      {
        fueling: [
          { fuelingId, takenServings: 1 },
          { fuelingId, takenServings: 2 },
        ],
      },
      'lists each product once',
    );
    const lesson = { id: id(60), kind: 'repeat', text: 'Eat early' };
    refused({ lessons: [lesson, { ...lesson, kind: 'change' }] }, 'lists each lesson once');
    accepted({ lessons: [lesson, { ...lesson, id: id(61) }] });
  });

  it('refuses a plan that lists an id twice', () => {
    const state = withReview();
    const review = state.raceReviews[0]!;
    const duplicated = (change: Partial<NonNullable<RaceReview['planned']>>) => ({
      ...state,
      raceReviews: [{ ...review, planned: { ...review.planned!, ...change } }],
    });
    const planned = review.planned!;
    expect(() =>
      validateWorkspace(duplicated({ stations: [planned.stations[0]!, planned.stations[0]!] })),
    ).toThrow('lists each planned aid station once');
    expect(() =>
      validateWorkspace(duplicated({ fueling: [planned.fueling[0]!, planned.fueling[0]!] })),
    ).toThrow('lists each planned product once');
  });

  it('keeps the outcome station for stopped at a station and missed cutoff only', () => {
    refused(
      { outcome: 'finished', outcomeStationId: firstStationId, finishedAt: at('15:00') },
      'goes with stopped at a station or missed cutoff',
    );
    refused(
      { outcomeStationId: firstStationId },
      'goes with stopped at a station or missed cutoff',
    );
    refused({ outcome: 'stoppedAtStation' }, 'Stopped at a station needs the aid station.');
    accepted({ outcome: 'stoppedAtStation', outcomeStationId: firstStationId });
    accepted({ outcome: 'missedCutoff', outcomeStationId: firstStationId });
    accepted({ outcome: 'missedCutoff' });
  });

  describe('the station where the race ended', () => {
    const beyondCourse = (state: WorkspaceState) => {
      const planned = plannedFor(state);
      return {
        ...planned,
        stations: planned.stations.map((item) =>
          item.id === thirdStationId ? { ...item, beyondCourse: true } : item,
        ),
      };
    };
    const message = 'Station Lac Bleu lies beyond the course, so the race cannot end there.';
    it.each([
      ['stopped at a station', 'stoppedAtStation'],
      ['missed a cutoff', 'missedCutoff'],
    ])(
      'refuses a station beyond the course for %s and accepts one on the course',
      (_label, outcome) => {
        const state = training();
        const create = (outcomeStationId: string) =>
          run(state, [
            createReview(state, { planned: beyondCourse(state), outcome, outcomeStationId }),
          ]);
        expect(() => create(thirdStationId)).toThrow(message);
        expect(create(lastStationId).state.raceReviews).toHaveLength(1);
      },
    );

    it('refuses it in an update too', () => {
      const state = training();
      const reviewed = run(state, [createReview(state, { planned: beyondCourse(state) })]).state;
      expect(() =>
        update(reviewed, { outcome: 'stoppedAtStation', outcomeStationId: thirdStationId }),
      ).toThrow(message);
      expect(
        update(reviewed, { outcome: 'stoppedAtStation', outcomeStationId: lastStationId }).state
          .raceReviews[0],
      ).toMatchObject({ outcomeStationId: lastStationId });
    });
  });

  it('accepts a finish time only with finished', () => {
    refused(
      { outcome: 'stoppedAtStation', outcomeStationId: firstStationId, finishedAt: at('15:00') },
      'A finish time goes with finished.',
    );
    refused({ finishedAt: at('15:00') }, 'A finish time goes with finished.');
    accepted({ outcome: 'finished', finishedAt: at('15:00') });
  });

  it('keeps a race that did not start free of times, stops and servings', () => {
    const didNotStart = { outcome: 'didNotStart' };
    const message = 'A race that did not start has no times, stops or servings.';
    refused({ ...didNotStart, startedAt: '06:00' }, message);
    refused({ ...didNotStart, stations: [entered(firstStationId, at('08:00'))] }, message);
    refused({ ...didNotStart, stations: [entered(firstStationId, null, 300)] }, message);
    refused({ ...didNotStart, fueling: [{ fuelingId, takenServings: 0 }] }, message);
    accepted({
      ...didNotStart,
      stations: [entered(firstStationId, null)],
      fueling: [{ fuelingId, takenServings: null }],
    });
  });

  it('gives no time or stop after the station of the outcome', () => {
    const stopped = { outcome: 'stoppedAtStation', outcomeStationId: lastStationId };
    refused(
      { ...stopped, stations: [entered(thirdStationId, at('12:00'))] },
      'Station Lac Bleu was not reached, so it has no time or stop.',
    );
    refused(
      { ...stopped, stations: [entered(thirdStationId, null, 60)] },
      'Station Lac Bleu was not reached, so it has no time or stop.',
    );
    accepted({
      ...stopped,
      stations: [entered(lastStationId, at('11:00'), 600), entered(thirdStationId, null)],
    });
  });

  it('gives no time or stop at a station beyond the course', () => {
    const state = training();
    const planned = plannedFor(state);
    const beyond = {
      ...planned,
      stations: planned.stations.map((item) =>
        item.id === thirdStationId ? { ...item, beyondCourse: true } : item,
      ),
    };
    const create = (stations: unknown) =>
      run(state, [createReview(state, { planned: beyond, stations })]);
    expect(() => create([entered(thirdStationId, at('12:00'))])).toThrow(
      'Station Lac Bleu was not reached',
    );
    expect(() => create([entered(thirdStationId, null, 60)])).toThrow(
      'Station Lac Bleu was not reached',
    );
    expect(create([entered(thirdStationId, null)]).state.raceReviews).toHaveLength(1);
  });

  describe('times in the order of the aid stations', () => {
    const times = (...stations: Array<ReturnType<typeof entered>>) => ({ stations });
    it('refuses a station earlier than the one before and accepts equal times', () => {
      refused(
        times(entered(firstStationId, at('09:00')), entered(lastStationId, at('08:59'))),
        'Station Col du Midi is earlier than the time before it.',
      );
      accepted(times(entered(firstStationId, at('09:00')), entered(lastStationId, at('09:00'))));
    });

    it('follows the order of the plan, not the order entered', () => {
      refused(
        times(entered(lastStationId, at('08:00')), entered(firstStationId, at('09:00'))),
        'Station Col du Midi is earlier than the time before it.',
      );
    });

    it('compares across a station without a time', () => {
      refused(
        times(
          entered(firstStationId, at('09:00')),
          entered(lastStationId, null),
          entered(thirdStationId, at('08:00')),
        ),
        'Station Lac Bleu is earlier than the time before it.',
      );
    });

    it('counts the day of a time', () => {
      accepted(times(entered(firstStationId, at('23:50')), entered(lastStationId, at('00:10', 1))));
      refused(
        times(entered(firstStationId, at('23:50')), entered(lastStationId, at('00:10'))),
        'Station Col du Midi is earlier than the time before it.',
      );
    });

    it('refuses a station before the start and accepts the start time', () => {
      refused(
        { startedAt: '09:00', ...times(entered(firstStationId, at('08:59'))) },
        'Station La Combe is earlier than the time before it.',
      );
      accepted({ startedAt: '09:00', ...times(entered(firstStationId, at('09:00'))) });
    });

    it('refuses a finish before the last station and accepts the same time', () => {
      const finished = { outcome: 'finished', ...times(entered(lastStationId, at('12:00'))) };
      refused(
        { ...finished, finishedAt: at('11:59') },
        'The finish is earlier than the departure from Col du Midi.',
      );
      accepted({ ...finished, finishedAt: at('12:00') });
    });

    it('refuses a finish inside the stop of the last station and accepts it at the departure', () => {
      const finished = {
        outcome: 'finished',
        ...times(entered(lastStationId, at('10:00'), 1800)),
      };
      refused(
        { ...finished, finishedAt: at('10:05') },
        'The finish is earlier than the departure from Col du Midi.',
      );
      accepted({ ...finished, finishedAt: at('10:30') });
    });

    it('refuses an arrival inside the stop of the station before and accepts it at the departure', () => {
      refused(
        times(entered(firstStationId, at('10:00'), 1800), entered(lastStationId, at('10:05'))),
        'Station Col du Midi is earlier than the time before it.',
      );
      accepted(
        times(entered(firstStationId, at('10:00'), 1800), entered(lastStationId, at('10:30'))),
      );
    });

    it('carries a stop across midnight', () => {
      const stop = entered(firstStationId, at('23:50'), 1800);
      refused(
        times(stop, entered(lastStationId, at('00:10', 1))),
        'Station Col du Midi is earlier than the time before it.',
      );
      accepted(times(stop, entered(lastStationId, at('00:20', 1))));
    });

    describe('across a clock change in the profile timezone', () => {
      const inParis = (date: string) =>
        run(training(date), [
          { action: 'profile.set', expectedRevision: null, values: { timezone: 'Europe/Paris' } },
        ]).state;
      const parisRefused = (date: string, values: Record<string, unknown>, message: string) =>
        expect(() => withReview({ raceDate: date, ...values }, inParis(date))).toThrow(message);
      const parisAccepted = (date: string, values: Record<string, unknown>) =>
        expect(withReview({ raceDate: date, ...values }, inParis(date)).raceReviews).toHaveLength(
          1,
        );
      const finishAfterStop = (stopSeconds: number, finishedAt: ReturnType<typeof at>) => ({
        outcome: 'finished',
        ...times(entered(firstStationId, at('01:45'), stopSeconds)),
        finishedAt,
      });

      it('counts the hour that does not exist when the clocks go forward', () => {
        const message = 'The finish is earlier than the departure from La Combe.';
        parisRefused('2026-03-29', finishAfterStop(3600, at('03:05')), message);
        parisAccepted('2026-03-29', finishAfterStop(3600, at('03:45')));
        parisRefused(
          '2026-03-29',
          times(entered(firstStationId, at('01:45'), 3600), entered(lastStationId, at('03:05'))),
          'Station Col du Midi is earlier than the time before it.',
        );
        parisAccepted(
          '2026-03-29',
          times(entered(firstStationId, at('01:45'), 3600), entered(lastStationId, at('03:45'))),
        );
      });

      it('refuses a time inside the hour the clocks skip', () => {
        const skipped = 'falls in the hour the clocks skip in Europe/Paris';
        parisRefused(
          '2026-03-29',
          { outcome: 'finished', startedAt: '01:30', finishedAt: at('02:30') },
          `The finish ${skipped}`,
        );
        parisRefused('2026-03-29', { startedAt: '02:30' }, `The start ${skipped}`);
        parisRefused(
          '2026-03-29',
          times(entered(firstStationId, at('02:15'))),
          `Station La Combe ${skipped}`,
        );
        parisAccepted('2026-03-29', {
          outcome: 'finished',
          startedAt: '01:30',
          finishedAt: at('03:30'),
        });
      });

      describe('a review saved with a skipped time by an earlier build', () => {
        const savedEarlier = () => {
          const state = withReview(
            { raceDate: '2026-03-29', outcome: 'finished', startedAt: '01:30' },
            inParis('2026-03-29'),
          );
          state.raceReviews[0]!.finishedAt = at('02:30');
          return state;
        };

        it('still loads and accepts unrelated changes', () => {
          const state = savedEarlier();
          expect(() => validateWorkspace(state)).not.toThrow();
          expect(
            run(state, [
              {
                action: 'event.create',
                values: { id: id(90), title: 'Club run', kind: 'race', date: '2026-04-12' },
              },
            ]).state.events,
          ).toHaveLength(state.events.length + 1);
          expect(
            update(state, { explanation: 'Clocks went forward.' }).state.raceReviews[0],
          ).toMatchObject({ explanation: 'Clocks went forward.', finishedAt: at('02:30') });
        });

        it('lets the owner correct the skipped time, never to another skipped one', () => {
          expect(
            update(savedEarlier(), { finishedAt: at('03:30') }).state.raceReviews[0],
          ).toMatchObject({ finishedAt: at('03:30') });
          expect(() => update(savedEarlier(), { finishedAt: at('02:45') })).toThrow(
            'The finish falls in the hour the clocks skip in Europe/Paris',
          );
        });

        it('keeps checking the order after a skipped station arrival', () => {
          const state = withReview(
            { raceDate: '2026-03-29', outcome: 'finished', startedAt: '01:30' },
            inParis('2026-03-29'),
          );
          state.raceReviews[0]!.stations = times(entered(firstStationId, at('02:30'))).stations;
          expect(() => validateWorkspace(state)).not.toThrow();
          expect(() => update(state, { finishedAt: at('01:00') })).toThrow(
            'The finish is earlier than the start.',
          );
          expect(update(state, { finishedAt: at('04:00') }).state.raceReviews[0]).toMatchObject({
            finishedAt: at('04:00'),
          });
        });
      });

      it('counts the hour that happens twice when the clocks go back', () => {
        parisAccepted('2026-10-25', finishAfterStop(7200, at('03:00')));
        parisRefused(
          '2026-10-25',
          finishAfterStop(7200, at('01:50')),
          'The finish is earlier than the departure from La Combe.',
        );
        parisAccepted(
          '2026-10-25',
          times(entered(firstStationId, at('01:45'), 7200), entered(lastStationId, at('03:00'))),
        );
      });

      describe('when the clocks show the same time twice', () => {
        const inNewYork = () =>
          run(training('2026-11-01'), [
            {
              action: 'profile.set',
              expectedRevision: null,
              values: { timezone: 'America/New_York' },
            },
          ]).state;
        const newYorkFinish = (stopSeconds: number) => ({
          raceDate: '2026-11-01',
          outcome: 'finished',
          ...times(entered(firstStationId, at('00:45'), stopSeconds)),
          finishedAt: at('01:30'),
        });

        it('accepts a time when one of its two occurrences fits', () => {
          expect(withReview(newYorkFinish(3600), inNewYork()).raceReviews).toHaveLength(1);
          expect(
            withReview(
              {
                raceDate: '2026-11-01',
                ...times(
                  entered(firstStationId, at('00:45'), 3600),
                  entered(lastStationId, at('01:30')),
                ),
              },
              inNewYork(),
            ).raceReviews,
          ).toHaveLength(1);
        });

        it('takes the earliest departure of a repeated arrival', () => {
          expect(
            withReview(
              {
                raceDate: '2026-11-01',
                outcome: 'finished',
                ...times(entered(firstStationId, at('01:30'), 3600)),
                finishedAt: at('01:45'),
              },
              inNewYork(),
            ).raceReviews,
          ).toHaveLength(1);
        });

        it('carries the reachable occurrence of a repeated arrival to the next stop', () => {
          const twoStops = (finishedAt: ReturnType<typeof at>) => ({
            raceDate: '2026-11-01',
            outcome: 'finished',
            ...times(
              entered(firstStationId, at('00:45'), 3600),
              entered(lastStationId, at('01:30'), 3600),
            ),
            finishedAt,
          });
          expect(withReview(twoStops(at('02:30')), inNewYork()).raceReviews).toHaveLength(1);
          expect(() => withReview(twoStops(at('02:00')), inNewYork())).toThrow(
            'The finish is earlier than the departure from Col du Midi.',
          );
        });

        it('refuses a time when neither occurrence fits', () => {
          expect(() => withReview(newYorkFinish(9000), inNewYork())).toThrow(
            'The finish is earlier than the departure from La Combe.',
          );
          expect(() =>
            withReview(
              {
                raceDate: '2026-11-01',
                ...times(
                  entered(firstStationId, at('00:45'), 9000),
                  entered(lastStationId, at('01:30')),
                ),
              },
              inNewYork(),
            ),
          ).toThrow('Station Col du Midi is earlier than the time before it.');
        });
      });

      it('keeps the timezone of the day the review was made when the profile changes', () => {
        const state = withReview(
          { raceDate: '2026-10-25', ...finishAfterStop(7200, at('03:00')) },
          inParis('2026-10-25'),
        );
        const profile = state.profile!;
        const changed = run(state, [
          {
            action: 'profile.set',
            expectedRevision: profile.revision,
            values: { timezone: 'UTC' },
          },
        ]).state;
        expect(changed.profile!.timezone).toBe('UTC');
        expect(changed.raceReviews[0]).toEqual(state.raceReviews[0]);
        expect(changed.raceReviews[0]!.timezone).toBe('Europe/Paris');
      });

      it('counts a start before the clock change', () => {
        parisRefused(
          '2026-03-29',
          { startedAt: '01:30', ...times(entered(firstStationId, at('01:29'))) },
          'Station La Combe is earlier than the time before it.',
        );
        parisAccepted('2026-03-29', {
          startedAt: '01:30',
          ...times(entered(firstStationId, at('03:00'))),
        });
      });
    });

    it('leaves the arrival as the departure when the stop is unknown, and ignores a stop without an arrival', () => {
      accepted(times(entered(firstStationId, at('10:00')), entered(lastStationId, at('10:00'))));
      accepted(times(entered(firstStationId, null, 1800), entered(lastStationId, at('06:30'))));
    });

    it('refuses a finish before the start and accepts the start time', () => {
      const finished = { outcome: 'finished', startedAt: '09:00' };
      refused({ ...finished, finishedAt: at('08:59') }, 'The finish is earlier than the start.');
      accepted({ ...finished, finishedAt: at('09:00') });
    });
  });
});

describe('updating a race review', () => {
  it.each([
    ['raceDate', pastDate],
    ['timezone', 'UTC'],
    ['eventId', raceId],
    ['planned', null],
  ])('refuses to change %s', (field, value) => {
    const state = withReview();
    expect(() => update(state, { [field]: value })).toThrow();
  });

  it('changes the facts, and an identical update moves no revision', () => {
    const state = withReview();
    const first = update(state, {
      outcome: 'finished',
      finishedAt: at('15:00'),
      startedAt: '06:00',
    });
    expect(first.state.raceReviews[0]).toMatchObject({ revision: 2, outcome: 'finished' });
    const replay = update(first.state, {
      outcome: 'finished',
      finishedAt: at('15:00'),
      startedAt: '06:00',
    });
    expect(replay.state.raceReviews[0]!.revision).toBe(2);
    expect(replay.changes).toEqual([]);
  });

  it('refuses a stale revision', () => {
    const state = withReview();
    expect(() =>
      run(state, [
        {
          action: 'raceReview.update',
          id: reviewId,
          expectedRevision: 7,
          values: { explanation: 'x' },
        },
      ]),
    ).toThrow('This item changed. Reload before saving.');
  });

  it('checks the references after an update', () => {
    const state = withReview();
    expect(() => update(state, { outcome: 'didNotStart', startedAt: '06:00' })).toThrow(
      'did not start',
    );
  });

  it.each([
    ['an explanation', 'explanation', 'Cramps \uD83D'],
    ['an explanation', 'explanation', 'x'.repeat(4001)],
    ['a lesson', 'lessons', [{ id: id(60), kind: 'repeat', text: 'Eat \uDE00' }]],
    ['a lesson', 'lessons', [{ id: id(60), kind: 'repeat', text: 'y'.repeat(501) }]],
    ['a blank lesson', 'lessons', [{ id: id(60), kind: 'repeat', text: '  ' }]],
    ['an unknown lesson kind', 'lessons', [{ id: id(60), kind: 'other', text: 'Eat' }]],
    [
      '21 lessons',
      'lessons',
      Array.from({ length: 21 }, (_, index) => ({
        id: id(100 + index),
        kind: 'change',
        text: 'Eat',
      })),
    ],
  ])('refuses %s that is too long or holds half of an emoji', (_label, field, value) => {
    expect(() => update(withReview(), { [field]: value })).toThrow();
  });

  it('accepts text at its limits and a whole emoji', () => {
    const lessons = [{ id: id(60), kind: 'repeat', text: `${'y'.repeat(498)}👍` }];
    const state = update(withReview(), { explanation: `${'x'.repeat(3998)}👍`, lessons }).state;
    expect(state.raceReviews[0]!.lessons).toHaveLength(1);
    const twenty = Array.from({ length: 20 }, (_, index) => ({
      id: id(100 + index),
      kind: 'change',
      text: 'Eat',
    }));
    expect(update(withReview(), { lessons: twenty }).state.raceReviews[0]!.lessons).toHaveLength(
      20,
    );
  });

  it('deletes the review', () => {
    const state = withReview();
    const deleted = run(state, [
      { action: 'raceReview.delete', id: reviewId, expectedRevision: 1 },
    ]);
    expect(deleted.state.raceReviews).toEqual([]);
  });
});

describe('a race review next to its race and its plan', () => {
  it('keeps the frozen plan and date when the race date or the plan changes', () => {
    const state = withReview();
    const before = structuredClone(state.raceReviews[0]);
    const moved = run(state, [
      { action: 'event.update', id: raceId, expectedRevision: 1, values: { date: '2026-01-02' } },
      {
        action: 'racePlan.update',
        id: id(40),
        expectedRevision: 1,
        values: { startTime: '07:00', effortPercent: 0 },
      },
    ]).state;
    expect(moved.raceReviews[0]).toEqual(before);
  });

  it('is deleted with its race, and the question says so', () => {
    const state = withReview();
    expect(eventDeleteQuestion(state, raceId)).toBe(
      'Delete this event, its race plan and its race review?',
    );
    const deleted = run(state, [{ action: 'event.delete', id: raceId, expectedRevision: 1 }]);
    expect(deleted.state.raceReviews).toEqual([]);
    expect(deleted.changes.map((change) => change.entity).sort()).toEqual([
      'event',
      'racePlan',
      'raceReview',
    ]);
  });

  it('refuses to turn the race of a review into a goal', () => {
    const state = training();
    const reviewed = run(state, [createReview(state, { planned: null }, raceWithoutPlanId)]).state;
    expect(() =>
      run(reviewed, [
        {
          action: 'event.update',
          id: raceWithoutPlanId,
          expectedRevision: 1,
          values: { kind: 'goal' },
        },
      ]),
    ).toThrow('A race review needs a race.');
  });

  it('keeps the review of another race when a race is deleted', () => {
    const state = withReview();
    const deleted = run(state, [{ action: 'event.delete', id: otherRaceId, expectedRevision: 1 }]);
    expect(deleted.state.raceReviews).toHaveLength(1);
  });

  it('is named race review in history', () => {
    const state = withReview();
    expect(
      recordName({
        entity: 'raceReview',
        id: reviewId,
        before: null,
        after: state.raceReviews[0]!,
      }),
    ).toBe('Race review');
  });

  it('is not available to an assistant', () => {
    const state = training();
    expect(() => run(state, [createReview(state)], 'agent')).toThrow(
      'This command is not available to the training agent.',
    );
  });

  it('reads from data stored before race reviews existed', () => {
    const { raceReviews: _raceReviews, ...stored } = emptyWorkspace();
    expect(workspaceStateSchema.parse(stored).raceReviews).toEqual([]);
    const digest = 'a'.repeat(64);
    expect(
      proposalContextSchema.parse({
        version: 2,
        scope: { from: '2026-01-01', to: '2026-02-01', includeNotes: false },
        digest,
        snapshot: stored,
      }),
    ).toMatchObject({ snapshot: { raceReviews: [] } });
  });
});
