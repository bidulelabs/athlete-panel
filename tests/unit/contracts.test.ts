import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  activitySchema,
  operationContracts,
  agentCommandSchema,
  agentCommandsSchema,
  pairingRoleSchema,
  agentAccessSchema,
  planningScopeSchema,
  commandSchema,
  completionSchema,
  dateSchema,
  profileValuesSchema,
  thresholdSourceText,
  workoutStepSchema,
} from '@athlete-panel/contracts';

const id = '00000000-0000-4000-8000-000000000001';
const create = (durationSeconds: unknown) => ({
  action: 'workout.create',
  values: {
    title: 'Ride',
    sport: 'cycling',
    schedule: { kind: 'independent', date: '2026-10-24' },
    durationSeconds,
  },
});

describe('versioned domain contracts', () => {
  const setRow = (reps: (number | null)[]) => ({
    exerciseId: 'slot-1',
    exerciseName: 'Squat',
    sets: { reps },
  });
  it.each([
    ['duplicate exercises', [setRow([8]), setRow([6])], ['exerciseSets']],
    ['empty sets', [setRow([])], ['exerciseSets', 0, 'sets', 'reps']],
    ['zero reps', [setRow([0])], ['exerciseSets', 0, 'sets', 'reps', 0]],
    ['101 sets', [setRow(Array(101).fill(8))], ['exerciseSets', 0, 'sets', 'reps']],
  ] as const)('rejects %s in an agent workout log', (_, exerciseSets, path) => {
    const result = agentCommandSchema.safeParse({
      action: 'workout.complete',
      id,
      expectedRevision: 1,
      values: { status: 'completed', performedDate: '2025-03-17' },
      exerciseSets,
    });
    expect(result.error?.issues.map((issue) => issue.path)).toContainEqual(path);
  });
  it('requires real floating dates, including valid leap days', () => {
    expect(dateSchema.parse('2028-02-29')).toBe('2028-02-29');
    for (const date of [
      '2026-02-29',
      '2026-04-31',
      '2026-1-01',
      '2026-10-24T00:00:00Z',
      'not a date',
    ])
      expect(dateSchema.safeParse(date).success).toBe(false);
  });
  it('accepts known zero and unknown null but rejects coercion/nonfinite/negative units', () => {
    for (const value of [0, null, 3600, 12.5])
      expect(commandSchema.safeParse(create(value)).success).toBe(true);
    for (const value of [-1, NaN, Infinity, '3600', ''])
      expect(commandSchema.safeParse(create(value)).success).toBe(false);
  });
  it('reads activities imported before elevation loss, max heart rate and zones were kept', () => {
    const imported = {
      id,
      revision: 1,
      provider: 'garmin',
      externalId: '1',
      title: 'Ride',
      sport: 'cycling',
      startedAt: '2026-10-24T06:00:00.000Z',
      localDate: '2026-10-24',
      dateSource: 'provider',
      durationSeconds: 3600,
      distanceMeters: null,
      elevationMeters: null,
      averageHeartRateBpm: null,
    };
    expect(activitySchema.safeParse(imported).success).toBe(true);
    for (const heartRateZoneSeconds of [null, [0, 0, 0, 0, 0], [60, null, null, null, null]])
      expect(activitySchema.safeParse({ ...imported, heartRateZoneSeconds }).success).toBe(true);
    for (const heartRateZoneSeconds of [
      [],
      [60, 60, 60, 60],
      [60, 60, 60, 60, 60, 60],
      [-1, 0, 0, 0, 0],
    ])
      expect(activitySchema.safeParse({ ...imported, heartRateZoneSeconds }).success).toBe(false);
    for (const field of ['elevationLossMeters', 'maxHeartRateBpm']) {
      expect(activitySchema.safeParse({ ...imported, [field]: 0 }).success).toBe(true);
      expect(activitySchema.safeParse({ ...imported, [field]: -1 }).success).toBe(false);
    }
  });
  it('prohibits conflicting scheduling representations', () => {
    expect(
      commandSchema.safeParse({
        action: 'workout.create',
        values: { title: 'Ride', sport: 'cycling', schedule: { kind: 'plan', planId: id, day: 0 } },
      }).success,
    ).toBe(false);
    expect(
      commandSchema.safeParse({
        action: 'workout.create',
        values: {
          title: 'Ride',
          sport: 'cycling',
          schedule: { kind: 'plan', planId: id, day: 1, date: '2026-10-24' },
        },
      }).success,
    ).toBe(false);
  });
  it('does not inject create defaults into a patch', () => {
    expect(
      commandSchema.parse({
        action: 'workout.update',
        id,
        expectedRevision: 1,
        values: { title: 'Changed' },
      }),
    ).toEqual({ action: 'workout.update', id, expectedRevision: 1, values: { title: 'Changed' } });
    expect(
      commandSchema.safeParse({ action: 'workout.update', id, expectedRevision: 1, values: {} })
        .success,
    ).toBe(false);
    expect(
      commandSchema.safeParse({
        action: 'workout.update',
        id,
        expectedRevision: 1,
        values: { completion: null },
      }).success,
    ).toBe(false);
  });
  it('validates bounded repeat structures without nested repeats', () => {
    const step = {
      kind: 'work',
      durationSeconds: 120,
      target: { kind: 'powerWatts', min: 200, max: 250 },
    };
    expect(
      workoutStepSchema.safeParse({
        kind: 'repeat',
        times: 5,
        steps: [step, { kind: 'recovery', durationSeconds: 60 }],
      }).success,
    ).toBe(true);
    for (const invalid of [
      { kind: 'work', durationSeconds: 0 },
      { kind: 'work', durationSeconds: 30, distanceMeters: 100 },
      { kind: 'work', durationSeconds: 30, target: { kind: 'rpe', min: 8, max: 11 } },
      { kind: 'work', durationSeconds: 30, target: { kind: 'powerWatts', min: 250, max: 200 } },
      { kind: 'repeat', times: 2, steps: [{ kind: 'repeat', times: 2, steps: [step] }] },
    ])
      expect(workoutStepSchema.safeParse(invalid).success).toBe(false);
  });
  it('accepts a step that ends on the lap button and keeps older steps readable', () => {
    expect(workoutStepSchema.parse({ kind: 'warmup', endsOnLapButton: true })).toMatchObject({
      durationSeconds: null,
      distanceMeters: null,
      endsOnLapButton: true,
    });
    expect(workoutStepSchema.parse({ kind: 'work', durationSeconds: 60 })).not.toHaveProperty(
      'endsOnLapButton',
    );
  });
  it('refuses a lap button end together with a duration or a distance, and a step with no end', () => {
    for (const invalid of [
      { kind: 'warmup', endsOnLapButton: true, durationSeconds: 600 },
      { kind: 'warmup', endsOnLapButton: true, distanceMeters: 1000 },
      { kind: 'warmup', endsOnLapButton: false },
      { kind: 'warmup' },
    ])
      expect(workoutStepSchema.safeParse(invalid).success).toBe(false);
  });
  it('requires provenance-consistent completion and a partial reason', () => {
    const values = {
      status: 'completed',
      performedDate: '2026-10-24',
      source: 'manual',
      activityId: null,
    };
    expect(completionSchema.safeParse(values).success).toBe(true);
    expect(completionSchema.safeParse({ ...values, source: 'garmin' }).success).toBe(false);
    expect(completionSchema.safeParse({ ...values, activityId: id }).success).toBe(false);
    expect(completionSchema.safeParse({ ...values, status: 'partial' }).success).toBe(false);
    expect(
      completionSchema.safeParse({ ...values, status: 'skipped', durationSeconds: 60 }).success,
    ).toBe(false);
  });
  it('reads a completion saved without elevation gain unchanged and refuses a negative or skipped one', () => {
    const values = {
      status: 'completed',
      performedDate: '2026-10-24',
      source: 'manual',
      activityId: null,
    };
    expect(completionSchema.parse(values)).not.toHaveProperty('elevationGainMeters');
    expect(completionSchema.safeParse({ ...values, status: 'skipped' }).success).toBe(true);
    expect(
      completionSchema.parse({ ...values, elevationGainMeters: 600 }).elevationGainMeters,
    ).toBe(600);
    expect(completionSchema.safeParse({ ...values, elevationGainMeters: -1 }).success).toBe(false);
    expect(
      completionSchema.safeParse({ ...values, status: 'skipped', elevationGainMeters: 600 })
        .success,
    ).toBe(false);
  });
  it.each(['manual', 'automatic'] as const)(
    'restricts %s linking provenance to Garmin completions',
    (linkMethod) => {
      const values = {
        status: 'completed',
        performedDate: '2026-10-24',
        source: 'manual',
        activityId: null,
        linkMethod,
      };
      const result = completionSchema.safeParse(values);
      expect(result.success).toBe(false);
      if (!result.success)
        expect(result.error.issues).toContainEqual(
          expect.objectContaining({ path: ['linkMethod'] }),
        );
      expect(
        completionSchema.safeParse({ ...values, source: 'garmin', activityId: id }).success,
      ).toBe(true);
    },
  );
  it('validates timezone and ascending sport zone upper bounds', () => {
    expect(
      profileValuesSchema.safeParse({
        timezone: 'Europe/Paris',
        heartRateZones: { running: [120, 140, 160, 180], cycling: [] },
      }).success,
    ).toBe(true);
    expect(profileValuesSchema.safeParse({ timezone: 'Invented/Place' }).success).toBe(false);
    expect(
      profileValuesSchema.safeParse({ heartRateZones: { running: [140, 130], cycling: [] } })
        .success,
    ).toBe(false);
    expect(
      profileValuesSchema.safeParse({ heartRateZones: { running: [140, 140], cycling: [] } })
        .success,
    ).toBe(false);
    expect(profileValuesSchema.safeParse({ weeklyAvailability: { monday: 90000 } }).success).toBe(
      false,
    );
  });
});

describe('agent command contract', () => {
  it('refuses owner-only actions that the owner command schema accepts', () => {
    for (const command of [
      {
        action: 'workout.clearCompletion',
        id,
        expectedRevision: 1,
      },
      { action: 'event.delete', id, expectedRevision: 1 },
    ]) {
      expect(commandSchema.safeParse(command).success).toBe(true);
      expect(agentCommandSchema.safeParse(command).error?.issues).toMatchObject([
        { path: ['action'], message: expect.stringContaining("'plan.create'") },
      ]);
    }
  });

  it('accepts agent actions and refuses unknown fields', () => {
    expect(agentCommandSchema.safeParse(create(3600)).success).toBe(true);
    expect(
      agentCommandSchema.safeParse({
        action: 'workout.reorder',
        date: '2026-10-24',
        workouts: [{ id, expectedRevision: 1 }],
      }).success,
    ).toBe(true);
    const workout = create(3600);
    for (const command of [
      { ...workout, values: { ...workout.values, elevationGain: 300 } },
      { ...workout, comment: 'Easy ride' },
    ])
      expect(agentCommandSchema.safeParse(command).error?.issues).toMatchObject([
        { code: 'unrecognized_keys' },
      ]);
  });

  it('accepts an event update of the fields the owner patch has, for a race or a goal only', () => {
    const update = (values: Record<string, unknown>) =>
      agentCommandSchema.safeParse({ action: 'event.update', id, expectedRevision: 1, values });
    for (const values of [
      { title: 'Race' },
      { date: '2027-01-02' },
      { kind: 'race' },
      { kind: 'goal' },
      { notes: 'Flat course' },
      { priority: 'A' },
      { priority: null },
      { raceType: 'road' },
    ])
      expect(update(values).success).toBe(true);
    for (const values of [{}, { kind: 'other' }, { target: 'Under 4 hours' }, { revision: 2 }])
      expect(update(values).success).toBe(false);
    expect(
      agentCommandSchema.safeParse({ action: 'event.update', id, values: { title: 'Race' } })
        .success,
    ).toBe(false);
  });

  it('accepts profile.set for goals and heart rate settings only, on a saved profile', () => {
    const set = (values: Record<string, unknown>, expectedRevision: number | null = 1) =>
      agentCommandSchema.safeParse({ action: 'profile.set', expectedRevision, values });
    for (const values of [
      { goals: 'Finish a 50 km trail race in June.' },
      { heartRateZones: { cycling: [120, 140], running: [130, 150, 165] } },
      { restingHeartRateBpm: 52 },
      { maxHeartRateBpm: null },
      { goals: '', restingHeartRateBpm: null, maxHeartRateBpm: 188 },
    ])
      expect(set(values).success).toBe(true);
    for (const values of [
      {},
      { displayName: 'Synthetic' },
      { units: 'imperial' },
      { timezone: 'Europe/Paris' },
      { ftpWatts: 250 },
      { weeklyAvailability: {} },
      { nutrition: {} },
      { heartRateZones: { cycling: [140, 120], running: [] } },
      { heartRateZones: { cycling: [] } },
      { restingHeartRateBpm: 10 },
      { goals: 'x'.repeat(4001) },
    ])
      expect(set(values).success).toBe(false);
    expect(set({ goals: 'Run' }, null).success).toBe(false);
    expect(
      agentCommandSchema.safeParse({ action: 'profile.set', values: { goals: 'Run' } }).success,
    ).toBe(false);
    expect(
      commandSchema.safeParse({ action: 'profile.set', expectedRevision: null, values: {} })
        .success,
    ).toBe(true);
  });

  describe('the source of a threshold', () => {
    const tested = { source: 'tested', date: '2026-03-12' };
    const sourcesOf = (thresholdSources: unknown) => ({
      action: 'profile.set',
      expectedRevision: 1,
      values: { maxHeartRateBpm: 178, thresholdSources },
    });
    it('is accepted in an agent command and in the owner command', () => {
      for (const thresholdSources of [
        { maxHeartRate: tested },
        { maxHeartRate: tested, restingHeartRate: { source: 'entered', date: null } },
        { heartRateZones: { source: 'device_estimate', date: '2026-03-12' } },
        {},
      ]) {
        expect(agentCommandSchema.safeParse(sourcesOf(thresholdSources)).success).toBe(true);
        expect(commandSchema.safeParse(sourcesOf(thresholdSources)).success).toBe(true);
      }
    });
    it.each([
      ['an unknown source', { maxHeartRate: { source: 'guess', date: null } }],
      ['a missing source', { maxHeartRate: { date: '2026-03-12' } }],
      ['a missing date', { maxHeartRate: { source: 'tested' } }],
      ['an impossible date', { maxHeartRate: { source: 'tested', date: '2026-02-30' } }],
      ['an unknown threshold', { ftp: tested }],
      ['an unknown field', { maxHeartRate: { ...tested, note: 'step test' } }],
    ])('refuses %s', (_label, thresholdSources) => {
      expect(agentCommandSchema.safeParse(sourcesOf(thresholdSources)).success).toBe(false);
      expect(commandSchema.safeParse(sourcesOf(thresholdSources)).success).toBe(false);
    });
    it('keeps a stored profile without sources valid', () => {
      expect(profileValuesSchema.parse({}).thresholdSources).toBeUndefined();
      expect(
        profileValuesSchema.parse({ thresholdSources: { maxHeartRate: tested } }).thresholdSources,
      ).toEqual({ maxHeartRate: tested });
    });
    it('reads as the source and the day, with the year when it is not this one', () => {
      expect(thresholdSourceText({ source: 'tested', date: '2026-03-12' }, 2026)).toBe(
        'Tested on 12 Mar',
      );
      expect(thresholdSourceText({ source: 'tested', date: '2025-03-12' }, 2026)).toBe(
        'Tested on 12 Mar 2025',
      );
      expect(thresholdSourceText({ source: 'device_estimate', date: null }, 2026)).toBe(
        'Device estimate',
      );
      expect(thresholdSourceText({ source: 'entered', date: '2026-01-05' }, 2026)).toBe(
        'Entered on 5 Jan',
      );
    });
  });

  it('lets an agent propose a warm-up that ends on the lap button', () => {
    const workout = create(3600);
    expect(
      agentCommandSchema.safeParse({
        ...workout,
        values: {
          ...workout.values,
          steps: [
            { kind: 'warmup', endsOnLapButton: true },
            { kind: 'work', durationSeconds: 1200 },
          ],
        },
      }).success,
    ).toBe(true);
  });

  it('gives every number field of the agent contract a description', () => {
    const contract = z.toJSONSchema(agentCommandsSchema, { unrepresentable: 'any' });
    const isNumber = (schema: Record<string, unknown>): boolean =>
      [schema.type].flat().some((type) => type === 'number' || type === 'integer') ||
      ((schema.anyOf as Record<string, unknown>[] | undefined)?.some(isNumber) ?? false);
    const undescribed: string[] = [];
    const visit = (node: unknown, path: string) => {
      if (!node || typeof node !== 'object') return;
      for (const [key, child] of Object.entries(node)) visit(child, `${path}.${key}`);
      const properties = (node as { properties?: Record<string, Record<string, unknown>> })
        .properties;
      for (const [name, property] of Object.entries(properties ?? {}))
        if (isNumber(property) && !property.description) undescribed.push(`${path}.${name}`);
    };
    visit(contract, 'agentCommands');
    expect((contract.items as { oneOf: unknown[] }).oneOf).toHaveLength(32);
    expect(undescribed).toEqual([]);
  });
});

describe('agent event permissions', () => {
  it('requires an explicit supported event kind without changing owner defaults', () => {
    const event = { action: 'event.create', values: { title: 'Target', date: '2026-11-08' } };
    expect(commandSchema.safeParse(event).success).toBe(true);
    for (const kind of ['race', 'goal'])
      expect(
        agentCommandSchema.safeParse({ ...event, values: { ...event.values, kind } }).success,
      ).toBe(true);
    for (const kind of [undefined, 'other'])
      expect(
        agentCommandSchema.safeParse({ ...event, values: { ...event.values, kind } }).success,
      ).toBe(false);
  });

  it('requires versioned access and accepts event permissions only in planning', () => {
    const scope = { from: '2026-11-01', to: '2026-11-30', includeNotes: false };
    expect(planningScopeSchema.parse(scope)).toEqual(scope);
    expect(agentAccessSchema.safeParse(scope).success).toBe(false);
    for (const allowEventCreation of [true, false]) {
      expect(planningScopeSchema.parse({ ...scope, allowEventCreation })).toEqual({
        ...scope,
        allowEventCreation,
      });
      expect(
        planningScopeSchema.parse({ ...scope, allowPhaseChanges: allowEventCreation }),
      ).toEqual({ ...scope, allowPhaseChanges: allowEventCreation });
      expect(
        agentAccessSchema.safeParse({ ...scope, allowPhaseChanges: allowEventCreation }).success,
      ).toBe(false);
      expect(agentAccessSchema.safeParse({ ...scope, allowEventCreation }).success).toBe(false);
      expect(
        agentAccessSchema.safeParse({
          version: 2,
          planning: null,
          history: { ...scope, categories: ['context'], weekStartsOn: 1, allowEventCreation },
        }).success,
      ).toBe(false);
    }
  });
});

it('limits new agent approvals to the disclosed durations and rejects raw scopes', () => {
  const choice = {
    kind: 'pair',
    id,
    terms: 1,
    label: 'Coach',
    role: 'Full coaching',
    reviewedAt: new Date().toISOString(),
    weekStartsOn: 1,
    expiresInHours: 720,
  };
  for (const expiresInHours of [1, 4, 24, 168, 720])
    expect(pairingRoleSchema.safeParse({ ...choice, expiresInHours }).success).toBe(true);
  for (const extra of [
    { expiresInHours: 0 },
    { expiresInHours: 720.01 },
    { planning: null },
    { history: {} },
    { kind: 'switch' },
    { logOnly: 'workout.complete' },
    { requestedLog: { action: 'workout.complete', performedDate: '2026-10-12' } },
    { role: 'Log workout' },
    { allowWorkoutLogs: true },
    { includeNotes: false },
    { demo: false },
  ])
    expect(pairingRoleSchema.safeParse({ ...choice, ...extra }).success).toBe(false);
});

it('only issues credentials through pairing and requires a fresh pairing for role changes', () => {
  for (const removed of ['grant', 'switch-role'])
    expect(operationContracts['agent-bridge']).not.toHaveProperty(removed);
});
