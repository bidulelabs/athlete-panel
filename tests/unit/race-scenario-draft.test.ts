import { describe, expect, it } from 'vitest';
import {
  agentCommandSchema,
  emptyWorkspace,
  storedAgentCommandSchema,
  type RacePlan,
} from '@athlete-panel/contracts';
import { applyCommands } from '../../plugins/training/engine';
import { raceScenarioCreateFromDraft } from '../../plugins/agent-bridge/race-scenario-drafts';
import { scenarioBasedOn } from '../../plugins/race-analysis/scenarios';

const id = (number: number) => `00000000-0000-4000-8000-${number.toString().padStart(12, '0')}`;
const raceId = id(1);
const courseId = id(2);
const huts = [id(3), id(4), id(5)];
const racePlan = (): RacePlan =>
  applyCommands(
    emptyWorkspace(),
    [
      {
        action: 'event.create',
        values: { id: raceId, title: 'Alpine Trail 42', kind: 'race', date: '2027-08-29' },
      },
      { action: 'racePlan.create', values: { id: id(6), eventId: raceId } },
    ],
    { actor: 'owner' },
  ).state.racePlans[0]!;
const planWithHuts = (): RacePlan => ({
  ...racePlan(),
  stations: huts.map((hut, index) => ({
    id: hut,
    name: `Hut ${index + 1}`,
    distanceMeters: 8000 * (index + 1),
    cutoff: null,
    stopSeconds: 120 * (index + 1),
    water: true,
    food: '',
    dropBag: [],
    action: '',
    verified: false,
    source: '',
  })),
});
const draftValues = {
  eventId: raceId,
  courseId,
  name: 'Hot afternoon',
  effortPercent: 4,
  weatherPercent: 8,
  weatherNote: 'Heat from noon',
  weatherSource: { name: 'Synthetic forecast', readAt: '2027-08-26T06:00:00.000Z' },
  stops: [{ stationId: huts[1]!, stopSeconds: 900 }],
};
const draft = (values: Record<string, unknown> = {}) => ({
  action: 'raceScenario.create',
  values: { ...draftValues, ...values },
});

describe('the race scenario command of an assistant', () => {
  it('accepts a draft with a course, inputs and only the stops that differ', () => {
    expect(agentCommandSchema.parse(draft()).action).toBe('raceScenario.create');
    expect(
      agentCommandSchema.safeParse(draft({ stops: [], weatherSource: undefined })).success,
    ).toBe(true);
  });

  it.each([
    ['what only the server writes', { basedOn: { courseId, stations: [] } }],
    ['an outcome', { finishSeconds: 21000 }],
    ['no course id', { courseId: undefined }],
    ['a blank name after trimming', { name: '   ' }],
    ['a name over 80 characters', { name: 'a'.repeat(81) }],
    ['a note over 300 characters', { weatherNote: 'a'.repeat(301) }],
    ['an effort between half steps', { effortPercent: 4.25 }],
    ['an effort out of range', { effortPercent: 51 }],
    ['a weather out of range', { weatherPercent: -21 }],
    [
      'a station twice',
      { stops: [huts[0], huts[0]].map((stationId) => ({ stationId, stopSeconds: 60 })) },
    ],
    ['a null stop', { stops: [null] }],
    ['a stop without seconds', { stops: [{ stationId: huts[0] }] }],
    [
      'more than 60 stops',
      {
        stops: Array.from({ length: 61 }, (_, index) => ({
          stationId: id(100 + index),
          stopSeconds: 60,
        })),
      },
    ],
    [
      'a blank weather source name',
      { weatherSource: { name: ' ', readAt: '2027-08-26T06:00:00.000Z' } },
    ],
    [
      'a weather source name over 80 characters',
      { weatherSource: { name: 'a'.repeat(81), readAt: '2027-08-26T06:00:00.000Z' } },
    ],
    ['a weather source without a time', { weatherSource: { name: 'Synthetic forecast' } }],
    [
      'a weather source with a link',
      {
        weatherSource: {
          name: 'Synthetic forecast',
          readAt: '2027-08-26T06:00:00.000Z',
          url: 'https://example.test',
        },
      },
    ],
    [
      'a weather source name cut in an emoji',
      { weatherSource: { name: `${'a'.repeat(79)}\ud83d`, readAt: '2027-08-26T06:00:00.000Z' } },
    ],
  ])('refuses a draft with %s', (_label, values) => {
    expect(agentCommandSchema.safeParse(draft(values)).success).toBe(false);
  });

  it('keeps the stored form for the server: it has what the server writes and no course id', () => {
    const { courseId: _courseId, ...stored } = draftValues;
    const withBasedOn = {
      action: 'raceScenario.create',
      values: { ...stored, basedOn: { courseId, stations: [] } },
    };
    expect(storedAgentCommandSchema.safeParse(withBasedOn).success).toBe(true);
    expect(agentCommandSchema.safeParse(withBasedOn).success).toBe(false);
    expect(storedAgentCommandSchema.safeParse(draft()).success).toBe(false);
  });
});

describe('storing a draft as the scenario an owner would save', () => {
  const stored = (
    values: Record<string, unknown> = {},
    course: Parameters<typeof raceScenarioCreateFromDraft>[2] = { courseId, estimate: null },
  ) =>
    raceScenarioCreateFromDraft(
      agentCommandSchema.parse(draft(values)) as Parameters<typeof raceScenarioCreateFromDraft>[0],
      planWithHuts(),
      course,
    );

  it('adds the stop of the plan for every station the draft leaves out, in plan order', () => {
    expect(stored().values.stops).toEqual([
      { stationId: huts[0], stopSeconds: 120 },
      { stationId: huts[1], stopSeconds: 900 },
      { stationId: huts[2], stopSeconds: 360 },
    ]);
  });

  it('writes what the scenario was made from the same way the Scenarios tab does', () => {
    const estimate = {
      source: 'past-efforts' as const,
      seconds: 21000,
      lowSeconds: 19000,
      highSeconds: 23000,
      paceSecondsPerKm: 500,
      climbSecondsPer100m: 20,
      fatiguePerHour: 0.02,
      referenceCount: 3,
      harderTerrainSeconds: null,
      sectionSeconds: [],
      explanations: [],
    };
    expect(stored({}, { courseId, estimate }).values.basedOn).toEqual(
      scenarioBasedOn(planWithHuts(), courseId, estimate),
    );
    expect(stored({ courseId: null }, null).values.basedOn).toEqual(
      scenarioBasedOn(planWithHuts(), null, null),
    );
  });

  it('keeps the inputs and the weather source, and drops the course id', () => {
    const { values } = stored();
    expect(values).toMatchObject({
      eventId: raceId,
      name: 'Hot afternoon',
      effortPercent: 4,
      weatherPercent: 8,
      weatherNote: 'Heat from noon',
      weatherSource: draftValues.weatherSource,
    });
    expect(values).not.toHaveProperty('courseId');
  });

  it('refuses a draft written for another course than the race has now', () => {
    expect(() => stored({ courseId: id(99) })).toThrow('The race course changed');
    expect(() => stored({}, null)).toThrow('The race course changed');
  });

  it('refuses a stop at a station the plan does not have', () => {
    expect(() => stored({ stops: [{ stationId: id(99), stopSeconds: 60 }] })).toThrow(
      'Each stop must name an aid station of the race plan',
    );
  });

  it('is accepted by the engine as the owner form', () => {
    const state = applyCommands(
      emptyWorkspace(),
      [
        {
          action: 'event.create',
          values: { id: raceId, title: 'Alpine Trail 42', kind: 'race', date: '2027-08-29' },
        },
        { action: 'racePlan.create', values: { id: id(6), eventId: raceId } },
      ],
      { actor: 'owner' },
    ).state;
    expect(
      applyCommands(state, [{ ...stored(), values: { ...stored().values, id: id(50) } }], {
        actor: 'agent',
      }).state.raceScenarios,
    ).toHaveLength(1);
  });
});
