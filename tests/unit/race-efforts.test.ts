import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  activitySchema,
  agentCommandsSchema,
  canReadActivityDate,
  readableActivityDates,
  grantScopeSchema,
  agentProposalCommandsSchema,
  hasRunningOrHikingGarminRoute,
  hasRunningOrHikingRoute,
  isRunningOrHiking,
  raceEffortOutcomeSchema,
  storedAgentProposalCommandsSchema,
  type Activity,
  type RaceEffortOutcome,
} from '@athlete-panel/contracts';
import { RaceEffortOutcomes } from '../../plugins/agent-bridge/proposal-race-efforts';
import {
  raceEffortCommandsWithIds,
  routeActivitiesOf,
  splitRaceEffortCommands,
} from '../../plugins/agent-bridge/race-efforts';

vi.mock('@athlete-panel/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@athlete-panel/ui')>()),
  useWorkspace: () => ({ data: { profile: { units: 'metric' } } }),
}));

const raceId = '00000000-0000-4000-8000-000000000001';
const activityId = '00000000-0000-4000-8000-000000000002';
const effortId = '00000000-0000-4000-8000-000000000003';
const create = (values: Record<string, unknown> = {}) => ({
  action: 'raceEffort.create',
  values: {
    eventId: raceId,
    activityId,
    title: 'Ridge run',
    movingSeconds: 5400,
    terrain: 3,
    ...values,
  },
});
const accepted = (command: unknown) => agentProposalCommandsSchema.safeParse([command]).success;

describe('past effort commands', () => {
  it('accepts a create and a delete', () => {
    expect(accepted(create())).toBe(true);
    expect(accepted(create({ movingSeconds: null, id: effortId }))).toBe(true);
    expect(accepted({ action: 'raceEffort.delete', id: effortId })).toBe(true);
    expect(storedAgentProposalCommandsSchema.safeParse([create()]).success).toBe(true);
  });

  it.each([
    ['a terrain below 1', create({ terrain: 0 })],
    ['a terrain above 5', create({ terrain: 6 })],
    ['a fractional terrain', create({ terrain: 2.5 })],
    ['a moving time of zero', create({ movingSeconds: 0 })],
    ['a fractional moving time', create({ movingSeconds: 5400.5 })],
    ['a moving time of more than 30 days', create({ movingSeconds: 30 * 86400 + 1 })],
    ['a missing moving time', create({ movingSeconds: undefined })],
    ['a blank title', create({ title: '   ' })],
    ['a title of 161 characters', create({ title: 'a'.repeat(161) })],
    ['a missing activity', create({ activityId: undefined })],
    ['an activity id that is not a UUID', create({ activityId: 'run' })],
    ['coordinates', create({ points: [[1, 2]] })],
    ['a delete without an id', { action: 'raceEffort.delete' }],
    [
      'a delete with a revision',
      { action: 'raceEffort.delete', id: effortId, expectedRevision: 1 },
    ],
  ])('refuses %s', (_label, command) => {
    expect(accepted(command)).toBe(false);
  });

  it('is not part of the training commands', () => {
    expect(agentCommandsSchema.safeParse([create()]).success).toBe(false);
  });

  it('describes every number in the published schema and lists both commands', () => {
    const published = JSON.stringify(
      z.toJSONSchema(agentProposalCommandsSchema, { unrepresentable: 'any' }),
    );
    expect(published).toContain('raceEffort.create');
    expect(published).toContain('raceEffort.delete');
    const effortSchema = z.toJSONSchema(agentProposalCommandsSchema, { unrepresentable: 'any' });
    const options = (effortSchema.items as { oneOf: { properties: Record<string, unknown> }[] })
      .oneOf;
    const createSchema = options.find((option) =>
      JSON.stringify(option.properties.action).includes('raceEffort.create'),
    ) as unknown as {
      properties: { values: { properties: Record<string, { description?: string }> } };
    };
    for (const field of ['movingSeconds', 'terrain', 'activityId', 'eventId', 'title'])
      expect(createSchema.properties.values.properties[field]!.description).toBeTruthy();
  });
});

describe('splitting a proposal', () => {
  it('separates past effort commands from the others', () => {
    const racePlan = { action: 'plan.delete', id: effortId, expectedRevision: 1 } as never;
    const commands = [create(), racePlan, { action: 'raceEffort.delete', id: effortId }] as never[];
    const { raceEffortCommands, trainingCommands } = splitRaceEffortCommands(commands);
    expect(raceEffortCommands.map((command) => command.action)).toEqual([
      'raceEffort.create',
      'raceEffort.delete',
    ]);
    expect(trainingCommands).toEqual([racePlan]);
  });

  it('gives an id to a create that has none and keeps the one it has', () => {
    const [withoutId, withId, removal] = raceEffortCommandsWithIds([
      agentProposalCommandsSchema.parse([create()])[0],
      agentProposalCommandsSchema.parse([create({ id: effortId })])[0],
      { action: 'raceEffort.delete', id: effortId },
    ] as never);
    expect(z.uuid().safeParse((withoutId as { values: { id: string } }).values.id).success).toBe(
      true,
    );
    expect((withId as { values: { id: string } }).values.id).toBe(effortId);
    expect(removal).toEqual({ action: 'raceEffort.delete', id: effortId });
  });
});

const activity = (overrides: Record<string, unknown> = {}): Activity =>
  activitySchema.parse({
    id: crypto.randomUUID(),
    revision: 1,
    provider: 'apple-health',
    externalId: 'synthetic',
    sport: 'running',
    title: 'Synthetic run',
    startedAt: '2026-11-20T07:00:00Z',
    localDate: '2026-11-20',
    dateSource: 'provider',
    durationSeconds: 5400,
    distanceMeters: 12000,
    elevationMeters: 300,
    averageHeartRateBpm: null,
    appleHealth: {
      recordingSource: 'Synthetic Watch',
      workoutType: 'running',
      routeAvailable: true,
      estimatedElevationMeters: 300,
    },
    ...overrides,
  });

describe('activities a past effort can come from', () => {
  it.each([
    ['running', true],
    ['trail_running', true],
    ['hiking', true],
    ['walking', false],
    ['cycling', false],
  ])('%s is running or hiking: %s', (sport, expected) => {
    expect(isRunningOrHiking(activity({ sport }))).toBe(expected);
  });

  it('needs a route as well', () => {
    expect(hasRunningOrHikingRoute(activity())).toBe(true);
    expect(
      hasRunningOrHikingRoute(
        activity({
          appleHealth: {
            recordingSource: 'Synthetic Watch',
            workoutType: 'running',
            routeAvailable: false,
            estimatedElevationMeters: null,
          },
        }),
      ),
    ).toBe(false);
    expect(hasRunningOrHikingRoute(activity({ appleHealth: undefined }))).toBe(false);
  });

  const garminRun = (overrides = {}) =>
    activity({
      provider: 'garmin',
      appleHealth: undefined,
      garminRouteAvailable: true,
      ...overrides,
    });

  it('lists a Garmin run or hike only when Garmin has a route for it', () => {
    expect(hasRunningOrHikingGarminRoute(garminRun())).toBe(true);
    expect(hasRunningOrHikingGarminRoute(garminRun({ garminRouteAvailable: undefined }))).toBe(
      false,
    );
    expect(hasRunningOrHikingGarminRoute(garminRun({ garminRouteAvailable: false }))).toBe(false);
    expect(hasRunningOrHikingGarminRoute(garminRun({ sport: 'cycling' }))).toBe(false);
    expect(hasRunningOrHikingRoute(garminRun())).toBe(false);
  });

  it('lists saved Garmin and Apple Health runs even if Garmin no longer advertises GPS', () => {
    const listed = routeActivitiesOf(
      [
        garminRun({ id: '00000000-0000-4000-8000-0000000000a1' }),
        garminRun({ id: '00000000-0000-4000-8000-0000000000a2', garminRouteAvailable: undefined }),
        garminRun({ id: '00000000-0000-4000-8000-0000000000a5', garminRouteAvailable: false }),
        garminRun({ id: '00000000-0000-4000-8000-0000000000a3', sport: 'cycling' }),
        activity({ id: '00000000-0000-4000-8000-0000000000a4' }),
      ],
      access({ from: '2026-11-01', to: null }),
    ).map(({ id }) => id.slice(-2));
    expect(listed.sort()).toEqual(['a1', 'a2', 'a4', 'a5']);
  });

  const access = (planning: { from: string; to: string | null }, history: unknown = null) =>
    grantScopeSchema.parse({
      version: 2,
      history,
      planning: { ...planning, includeNotes: false },
    });
  const historyUntil = (to: string, from: string | null = null, categories = ['activities']) => ({
    from,
    to,
    categories,
    weekStartsOn: 1,
    includeNotes: false,
  });
  const window = access({ from: '2026-11-01', to: '2026-12-31' });
  it('keeps the dates of the connection, both ends included', () => {
    const inside = [
      activity({ localDate: '2026-11-01', startedAt: '2026-11-01T07:00:00Z' }),
      activity({ localDate: '2026-12-31', startedAt: '2026-12-31T07:00:00Z' }),
    ];
    const outside = [
      activity({ localDate: '2026-10-31', startedAt: '2026-10-31T07:00:00Z' }),
      activity({ localDate: '2027-01-01', startedAt: '2027-01-01T07:00:00Z' }),
    ];
    expect(
      routeActivitiesOf([...outside, ...inside], window).map((listed) => listed.localDate),
    ).toEqual(['2026-12-31', '2026-11-01']);
  });

  it('has no last date when the connection has no end date', () => {
    const activities = [
      activity({ localDate: '2031-01-01', startedAt: '2031-01-01T07:00:00Z' }),
      activity({ localDate: '2026-10-31', startedAt: '2026-10-31T07:00:00Z' }),
    ];
    expect(
      routeActivitiesOf(activities, access({ from: '2026-11-01', to: null })).map(
        (listed) => listed.localDate,
      ),
    ).toEqual(['2031-01-01']);
  });

  const dated = (localDate: string) => activity({ localDate, startedAt: `${localDate}T07:00:00Z` });
  const olderRun = dated('2025-06-10');
  const recentRun = dated('2026-11-20');
  const datesOf = (...args: Parameters<typeof routeActivitiesOf>) =>
    routeActivitiesOf(...args).map((listed) => listed.localDate);

  it('lists the runs of the history before the connection starts when activities are shared', () => {
    const shared = access({ from: '2026-11-01', to: null }, historyUntil('2026-10-31'));
    expect(datesOf([olderRun, recentRun], shared)).toEqual(['2026-11-20', '2025-06-10']);
    expect(datesOf([olderRun, recentRun], window)).toEqual(['2026-11-20']);
  });

  it('keeps the first and last dates of a dated history', () => {
    const shared = access(
      { from: '2026-11-01', to: null },
      historyUntil('2026-10-31', '2025-06-10'),
    );
    expect(datesOf([dated('2025-06-09'), olderRun, dated('2026-10-31')], shared)).toEqual([
      '2026-10-31',
      '2025-06-10',
    ]);
  });

  it('leaves out the history when activities are not shared', () => {
    const withoutActivities = access(
      { from: '2026-11-01', to: null },
      historyUntil('2026-10-31', null, ['health', 'training']),
    );
    expect(datesOf([olderRun, recentRun], withoutActivities)).toEqual(['2026-11-20']);
  });

  it('leaves out the dates between a dated history and the connection', () => {
    const gap = access({ from: '2026-11-01', to: null }, historyUntil('2026-01-31', '2025-01-01'));
    expect(datesOf([dated('2026-06-01'), olderRun], gap)).toEqual(['2025-06-10']);
  });

  it('answers the date question the same way for both reads and proposals', () => {
    const shared = access({ from: '2026-11-01', to: '2026-12-31' }, historyUntil('2026-10-31'));
    expect(canReadActivityDate(shared, '2020-01-01')).toBe(true);
    expect(canReadActivityDate(shared, '2026-12-31')).toBe(true);
    expect(canReadActivityDate(shared, '2027-01-01')).toBe(false);
    expect(canReadActivityDate(window, '2026-10-31')).toBe(false);
    expect(
      canReadActivityDate(
        grantScopeSchema.parse({ from: '2026-11-01', to: '2026-12-31' }),
        '2026-12-01',
      ),
    ).toBe(true);
  });

  it('names the date ranges a connection can read activities from', () => {
    const planningDates = { from: '2026-11-01', to: '2026-12-31' };
    expect(readableActivityDates(access(planningDates, historyUntil('2026-10-31')))).toEqual([
      expect.objectContaining(planningDates),
      expect.objectContaining({ from: null, to: '2026-10-31' }),
    ]);
    expect(
      readableActivityDates(
        access(planningDates, historyUntil('2026-10-31', null, ['health', 'training'])),
      ),
    ).toEqual([expect.objectContaining(planningDates)]);
    expect(readableActivityDates(window)).toEqual([expect.objectContaining(planningDates)]);
  });

  it('lists the 200 newest and nothing but the facts an agent needs', () => {
    const activities = Array.from({ length: 202 }, (_, index) =>
      activity({
        title: `Run ${index}`,
        startedAt: `2026-11-${String(1 + (index % 28)).padStart(2, '0')}T0${index % 10}:00:00Z`,
        localDate: `2026-11-${String(1 + (index % 28)).padStart(2, '0')}`,
      }),
    );
    const listed = routeActivitiesOf(activities, window);
    expect(listed).toHaveLength(200);
    expect(Object.keys(listed[0]!).sort()).toEqual(
      [
        'distanceMeters',
        'durationSeconds',
        'elevationMeters',
        'id',
        'localDate',
        'sport',
        'title',
      ].sort(),
    );
    const startedAt = listed.map(
      (item) => activities.find((candidate) => candidate.id === item.id)!.startedAt,
    );
    expect(startedAt).toEqual([...startedAt].sort().reverse());
  });
});

const outcome = (overrides: Partial<RaceEffortOutcome> = {}): RaceEffortOutcome =>
  raceEffortOutcomeSchema.parse({
    eventId: raceId,
    raceTitle: 'Synthetic mountain race',
    raceDate: '2027-06-20',
    efforts: [
      {
        action: 'add',
        title: 'Ridge run in November',
        activityTitle: 'Synthetic ridge run',
        date: '2026-11-20',
        distanceMeters: 36000,
        ascentMeters: 1850,
        movingSeconds: 18720,
        terrain: 3,
      },
      {
        action: 'remove',
        title: 'Old effort',
        activityTitle: null,
        date: null,
        distanceMeters: 12000,
        ascentMeters: null,
        movingSeconds: null,
        terrain: 2,
      },
    ],
    estimateBefore: { seconds: 36000, lowSeconds: 30000, highSeconds: 42000 },
    estimateAfter: { seconds: 34200, lowSeconds: 29000, highSeconds: 39000 },
    estimateReason: null,
    ...overrides,
  });
const render = (outcomes: RaceEffortOutcome[]) =>
  renderToStaticMarkup(createElement(RaceEffortOutcomes, { outcomes }));

describe('review of proposed past efforts', () => {
  it('shows each effort with its facts and the estimate before and after', () => {
    const html = render([outcome()]);
    expect(html).toContain('Synthetic mountain race');
    expect(html).toContain('Add: Ridge run in November');
    expect(html).toContain('From Synthetic ridge run');
    expect(html).toContain('36.0 km');
    expect(html).toContain('1,850 m');
    expect(html).toContain('5h 12m');
    expect(html).toContain('3 of 5');
    expect(html).toContain('Remove: Old effort');
    expect(html).toContain('Unknown');
    expect(html).toContain('Finish estimate now: 10h (8h 20m to 11h 40m)');
    expect(html).toContain('Finish estimate after applying: 9h 30m (8h 3m to 10h 50m)');
    expect(html).not.toContain('No estimate after applying');
  });

  it('says why there is no estimate', () => {
    const html = render([
      outcome({
        estimateBefore: null,
        estimateAfter: null,
        estimateReason: 'Upload a GPX course to see its distance, profile and estimate.',
      }),
    ]);
    expect(html).toContain('Finish estimate now: No estimate');
    expect(html).toContain('No estimate after applying');
    expect(html).toContain('Upload a GPX course');
  });

  it('says that the change cannot be undone from the proposal', () => {
    expect(render([outcome()])).toContain('cannot be undone here');
  });
});
