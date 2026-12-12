import { describe, expect, it } from 'vitest';
import {
  emptyRaceNutrition,
  proposalReviewSchema,
  type CourseEstimate,
  type RacePlan,
  type RaceScenario,
} from '@athlete-panel/contracts';
import { scenarioReviewOutcome } from '../../plugins/race-analysis/scenario-review';

const sections = [0, 1, 2].map((index) => ({
  index,
  fromMeters: index * 5000,
  toMeters: (index + 1) * 5000,
  ascentMeters: 300,
  descentMeters: 0,
}));
const estimate = {
  seconds: 6000,
  lowSeconds: 4800,
  highSeconds: 7200,
  sectionSeconds: [1000, 2000, 3000],
} as CourseEstimate;
const station = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Synthetic station',
  distanceMeters: 2500,
  cutoff: { dayOffset: 0, time: '07:10' },
  stopSeconds: 300,
  water: true,
  food: '',
  dropBag: [],
  action: '',
  source: '',
  verified: false,
};
const plan = {
  startTime: '07:00',
  finishCutoff: null,
  stations: [station],
  nutrition: emptyRaceNutrition,
  effortPercent: 0,
  weatherPercent: 0,
} as unknown as RacePlan;
const scenarioWith = (values: Partial<RaceScenario> = {}) =>
  ({
    id: '00000000-0000-4000-8000-000000000009',
    name: 'Synthetic hot afternoon',
    effortPercent: 0,
    weatherPercent: 0,
    weatherNote: '',
    stops: [{ stationId: station.id, stopSeconds: station.stopSeconds }],
    basedOn: {
      courseId: 'course',
      stations: [
        {
          id: station.id,
          distanceMeters: station.distanceMeters,
          stopSeconds: station.stopSeconds,
          cutoff: station.cutoff,
        },
      ],
      courseEstimate: { seconds: 6000, lowSeconds: 4800, highSeconds: 7200 },
      effortPercent: 0,
      weatherPercent: 0,
    },
    ...values,
  }) as RaceScenario;
const course = { courseId: 'course', estimate, sections };
const race = {
  id: '00000000-0000-4000-8000-0000000000aa',
  title: 'Synthetic mountain race',
  date: '2027-06-20',
};
const review = (
  scenario: RaceScenario,
  {
    planOf = plan,
    courseOf = course,
  }: { planOf?: RacePlan; courseOf?: Parameters<typeof scenarioReviewOutcome>[2] } = {},
) =>
  scenarioReviewOutcome(scenario, planOf, courseOf, race, 'metric', {
    products: [],
    carryCapacityMillilitres: null,
  });

describe('scenario review outcome', () => {
  it('compares the finish of the plan with the finish of the draft, row by row', () => {
    const outcome = review(scenarioWith({ effortPercent: 10 }));
    expect(outcome.rows.map((row) => row.label)).toEqual(
      expect.arrayContaining(['Expected finish', 'Moving · stopped']),
    );
    const finish = outcome.rows.find((row) => row.label === 'Expected finish')!;
    expect(finish.plan.main).toBe('08:45');
    expect(finish.draft.main).toBe('08:55');
    expect(finish.draft.notes).toContainEqual({ text: '10m later' });
  });

  it('names the race the draft is for', () => {
    expect(review(scenarioWith())).toMatchObject({
      eventId: race.id,
      raceTitle: 'Synthetic mountain race',
      raceDate: '2027-06-20',
    });
  });

  it('says why the draft changes, and says nothing when it matches the plan', () => {
    expect(review(scenarioWith({ effortPercent: 10 })).reasons).toEqual([
      expect.stringMatching(/^Moving time \+10 min: effort \+10\s?%$/),
    ]);
    expect(review(scenarioWith()).reasons).toEqual([]);
  });

  it('flags a cutoff the draft misses as late, and gives the notice', () => {
    const outcome = review(scenarioWith({ effortPercent: 80 }));
    const cutoffRow = outcome.rows.find((row) => row.label.startsWith('Synthetic station'))!;
    expect(cutoffRow.draft.notes?.some((note) => note.late)).toBe(true);
    expect(cutoffRow.plan.notes?.some((note) => note.late)).toBe(false);
    expect(outcome.notices.map((notice) => notice.kind)).toEqual(['missed-cutoffs']);
  });

  it('gives no notice for a draft that keeps every cutoff', () => {
    expect(review(scenarioWith()).notices).toEqual([]);
  });

  it('says where the weather came from, with the days before the race', () => {
    const outcome = review(
      scenarioWith({
        weatherSource: { name: 'Synthetic forecast', readAt: '2027-06-18T08:00:00.000Z' },
      }),
    );
    expect(outcome.weatherSource).toBe(
      'Weather from Synthetic forecast, read 2 days before the race.',
    );
    expect(review(scenarioWith()).weatherSource).toBeNull();
  });

  it('names what changed in the plan since the draft was written', () => {
    const movedStation = { ...plan, stations: [{ ...station, distanceMeters: 3000 }] } as RacePlan;
    expect(review(scenarioWith(), { planOf: movedStation }).outdatedReasons).toEqual([
      'Synthetic station was moved.',
    ]);
    expect(review(scenarioWith()).outdatedReasons).toEqual([]);
  });

  it('keeps the effort rows when the race has no course, and says it is not calculated', () => {
    const outcome = review(scenarioWith({ effortPercent: 10 }), {
      courseOf: { courseId: null, estimate: null, sections: [] },
    });
    expect(outcome.reasons).toEqual([
      expect.stringContaining('not calculated without a course estimate'),
    ]);
    expect(outcome.rows.find((row) => row.label === 'Expected finish')!.draft.main).toBe('Unknown');
  });

  it('gives what the review contract accepts', () => {
    const base = {
      id: '00000000-0000-4000-8000-000000000008',
      expiresAt: '2027-06-20T00:00:00.000Z',
      applicability: 'ready',
      currentContextDigest: null,
      contextChanges: [],
      conflicts: [],
    };
    const outcome = review(scenarioWith({ effortPercent: 80 }));
    expect(
      proposalReviewSchema.parse({ ...base, raceScenarioOutcomes: [outcome] }).raceScenarioOutcomes,
    ).toEqual([outcome]);
    expect(() =>
      proposalReviewSchema.parse({
        ...base,
        raceScenarioOutcomes: [
          { ...outcome, notices: [{ kind: 'outdated', title: 'x', body: 'y' }] },
        ],
      }),
    ).toThrow();
  });
});
