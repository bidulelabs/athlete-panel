import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { z } from 'zod';
import {
  assistantAccess,
  describeAgentDates,
  effectiveAgentAccess,
  planningWindowSchema,
  describeRaceHistory,
  describeAgentAccess,
  historyProposalLabel,
  intersectPastRaceRange,
  recommendedPermissions,
  effectiveProfile,
  agentAccessSchema,
  historyCategorySchema,
  emptyEquipmentPreferences,
  emptyWorkspace,
  workoutSchema,
  MAX_INJURY_PROGRESS,
  injurySchema,
  agentCommandsSchema,
  type AssistantProfile,
} from '@athlete-panel/contracts';
import { applyCommands } from '../../plugins/training/engine';
import {
  boundedContext,
  assertBounded,
  assertReadableSources,
} from '../../plugins/agent-bridge/proposal-validation';
const today = '2025-01-30',
  history = { from: '2025-01-01', to: today },
  planning = { from: today, to: '2025-03-30' };
function options(profile: AssistantProfile) {
  return {
    profile,
    rights: recommendedPermissions(profile),
    today,
    planning,
    history,
    categories: ['activities', 'health', 'training', 'context'] as (
      'activities' | 'health' | 'training' | 'context'
    )[],
    weekStartsOn: 1 as const,
  };
}
it('enables every available permission on a new private Full coaching connection', () => {
  const full = options('Full coaching');
  for (const [name, enabled] of Object.entries(full.rights)) expect(enabled, name).toBe(true);

  // Exercise conditional permissions too. A new field must be wired into the
  // preset explicitly. Saved grants are never expanded from this schema.
  const scope = agentAccessSchema.parse(
    assistantAccess({
      ...full,
      races: { raceIds: [randomUUID()] },
    }),
  );
  expect(scope.history?.categories).toEqual(historyCategorySchema.options);
  function checkPermissions(schema: z.core.JSONSchema.JSONSchema, path: string[]) {
    if (schema.type === 'boolean') expect(scope).toHaveProperty(path, true);
    for (const [key, value] of Object.entries(schema.properties ?? {})) {
      if (typeof value === 'object') checkPermissions(value, [...path, key]);
    }
    for (const branch of schema.anyOf ?? []) checkPermissions(branch, path);
  }
  checkPermissions(z.toJSONSchema(agentAccessSchema), []);
});
it('limits management to selected files and respects opt-outs and existing grants', () => {
  const full = options('Full coaching');
  const sharedFiles = [{ id: randomUUID(), revision: 2 }];
  const withFiles = { ...full, sharedFiles };
  expect(assistantAccess(withFiles).planning?.workoutFiles).toEqual({
    shared: sharedFiles,
    manage: true,
  });
  expect(assistantAccess(full).planning?.workoutFiles).toEqual({
    shared: [],
    library: true,
    manage: true,
  });
  const optedOut = assistantAccess({ ...withFiles, manageFiles: false });
  expect(optedOut.planning?.workoutFiles).toEqual({ shared: sharedFiles });
  expect(agentAccessSchema.parse(optedOut)).toEqual(optedOut);
  const plan = options('Plan');
  expect(
    assistantAccess({ ...plan, sharedFiles, rights: { ...plan.rights, workoutFiles: true } })
      .planning?.workoutFiles,
  ).toEqual({ shared: sharedFiles });
  expect(
    assistantAccess({ ...withFiles, logOnly: 'workout.complete' }).planning?.workoutFiles,
  ).toEqual({ shared: sharedFiles });
  expect(
    assistantAccess({ ...withFiles, rights: recommendedPermissions('Full coaching', true) })
      .planning?.workoutFiles,
  ).toBeUndefined();
});
it('never upgrades earlier grants or broadens a file opt-out or a logging connection', () => {
  const full = options('Full coaching');
  const narrow = assistantAccess({ ...full, rights: { ...full.rights, fileLibrary: false } });
  expect(narrow.planning?.workoutFiles).toEqual({ shared: [] });
  expect(agentAccessSchema.parse(narrow)).toEqual(narrow);
  expect(effectiveProfile(narrow)).toBe('Customized');
  const read = assistantAccess({ ...full, manageFiles: false });
  expect(read.planning?.workoutFiles).toEqual({ library: true, shared: [] });
  expect(effectiveProfile(read)).toBe('Customized');
  const log = assistantAccess({ ...full, logOnly: 'workout.complete', sharedFiles: [] });
  expect(log.planning?.workoutFiles).toEqual({ shared: [] });
  for (const [scope, workoutFiles] of [
    [log, { shared: [], library: true }],
    [narrow, { shared: [], manage: true }],
    [narrow, { shared: [{ id: randomUUID(), revision: 1 }], library: true }],
  ] as const) {
    expect(
      agentAccessSchema.safeParse({ ...scope, planning: { ...scope.planning, workoutFiles } })
        .success,
    ).toBe(false);
  }
  expect(recommendedPermissions('Full coaching', true).fileLibrary).toBe(false);
  expect(recommendedPermissions('Plan').fileLibrary).toBe(false);
});
it.each(['Analyse', 'Plan', 'Full coaching'] as const)(
  'expands and recognizes the recommended %s permissions',
  (profile) => {
    const scope = agentAccessSchema.parse(assistantAccess(options(profile)));
    expect(effectiveProfile(scope)).toBe(profile);
    const full = profile === 'Full coaching';
    expect(scope.history?.raceMatching).toEqual(
      full ? { raceIds: 'all', propose: true, importRoutes: true } : undefined,
    );
    expect(scope.history?.raceHistory).toEqual(
      full
        ? {
            ...history,
            read: true,
            raceIds: 'all',
            raceIntake: { read: true },
            raceFeedback: { read: true, propose: true },
            raceResults: { read: true, structured: true, published: true, propose: true },
            managePastRaces: { from: history.from, to: '2025-01-29' },
            raceLessons: { propose: true },
            raceAnalysis: { read: true, intervals: true, splits: true },
            raceSensors: { read: true, intervals: true, splits: true },
          }
        : undefined,
    );
    expect(scope.history?.includeNotes).toBe(full);
    expect(scope.planning?.includeNotes).toBe(profile === 'Analyse' ? undefined : full);
    expect(scope.planning?.workoutFiles).toEqual(
      full ? { shared: [], library: true, manage: true } : undefined,
    );
    for (const key of [
      'raceIds',
      'includeRaceLessons',
      'includeRehearsals',
      'allowNutritionChanges',
      'allowRaceScenarios',
    ])
      expect(scope.planning ?? {}).not.toHaveProperty(key);
    expect(!!scope.planning?.injuryManagement).toBe(profile === 'Full coaching');
    expect(!!scope.planning).toBe(profile !== 'Analyse');
  },
);
it('honors matching opt-outs, selected races, unavailable plugins and saved approvals', () => {
  const full = options('Full coaching');
  for (const key of ['allPastRaces', 'raceLinks', 'recordedRoutes'] as const) {
    const customized = assistantAccess({ ...full, rights: { ...full.rights, [key]: false } });
    expect(effectiveProfile(customized)).toBe('Customized');
    expect(customized.history?.raceMatching?.importRoutes).toBeFalsy();
  }
  const id = randomUUID();
  const selected = assistantAccess({
    ...full,
    rights: { ...full.rights, allPastRaces: false },
    pastRaceIds: [id],
  });
  expect(selected.history?.raceMatching).toEqual({
    raceIds: [id],
    propose: true,
    importRoutes: true,
  });
  expect(effectiveProfile(selected)).toBe('Customized');
  expect(
    assistantAccess({ ...full, categories: ['training'] }).history?.raceMatching,
  ).toBeUndefined();
  expect(assistantAccess({ ...full, history: null }).history).toBeNull();
  const disabled = assistantAccess({
    ...full,
    rights: recommendedPermissions('Full coaching', false, false),
  });
  expect(disabled.history?.raceMatching).toBeUndefined();
  expect(disabled.history?.raceHistory).toBeUndefined();
  expect(effectiveProfile(disabled, false, false)).toBe('Full coaching');
  const legacy = agentAccessSchema.parse(disabled);
  expect(legacy.history).not.toHaveProperty('raceMatching');
  expect(effectiveProfile(legacy)).toBe('Customized');
  const demo = assistantAccess({ ...full, rights: recommendedPermissions('Full coaching', true) });
  expect(demo.history?.raceMatching).toBeUndefined();
  expect(demo.history?.raceHistory).toBeUndefined();
});
it('bounds result defaults by the approval year and preserves narrower or older grants', () => {
  const full = options('Full coaching');
  for (const from of [null, '2022-10-01', '2025-01-15']) {
    const scope = assistantAccess({ ...full, history: { from, to: today } });
    expect(scope.history?.raceHistory).toMatchObject({
      from: from === '2025-01-15' ? from : '2025-01-01',
      to: today,
    });
    expect(effectiveProfile(scope)).toBe('Full coaching');
  }
  const read = { ...history, read: true, raceIds: 'all' } as const;
  const results = { ...read, raceResults: { read: true, structured: true } } as const;
  const recommended = assistantAccess(full).history!.raceHistory!;
  const restricted = assistantAccess({ ...full, categories: ['training'] });
  expect(restricted.history?.raceHistory?.raceAnalysis).toBeUndefined();
  expect(restricted.history?.raceHistory?.raceSensors).toBeUndefined();
  expect(() =>
    agentAccessSchema.parse({
      ...restricted,
      history: { ...restricted.history, raceHistory: recommended },
    }),
  ).toThrow();
  expect(() =>
    agentAccessSchema.parse(
      assistantAccess({ ...full, raceHistory: { ...recommended, raceAnalysis: undefined } }),
    ),
  ).toThrow();
  for (const raceHistory of [
    null,
    read,
    { ...read, raceResults: { read: true } } as const,
    results,
    { ...results, raceResults: recommended.raceResults },
    { ...recommended, raceAnalysis: { read: true }, raceSensors: { read: true } } as const,
    { ...recommended, raceSensors: { read: true, intervals: true } } as const,
    {
      ...recommended,
      raceAnalysis: { read: true, intervals: true },
      raceSensors: { read: true, intervals: true },
    } as const,
    { ...recommended, raceSensors: { read: true } } as const,
    { ...recommended, raceSensors: undefined },
    { ...recommended, raceIntake: undefined },
    { ...recommended, raceFeedback: undefined },
    { ...recommended, raceFeedback: { read: true as const } },
    { ...recommended, raceResults: { ...recommended.raceResults!, published: undefined } },
    { ...recommended, raceAnalysis: undefined, raceSensors: undefined },
    { ...recommended, managePastRaces: undefined },
    { ...recommended, raceIds: [randomUUID()], managePastRaces: undefined },
    {
      ...recommended,
      from: '2025-01-02',
      managePastRaces: { from: '2025-01-02', to: '2025-01-29' },
    },
    { ...recommended, to: '2025-01-28', managePastRaces: { from: '2025-01-01', to: '2025-01-28' } },
  ]) {
    const saved = agentAccessSchema.parse(assistantAccess({ ...full, raceHistory }));
    expect(saved.history?.raceHistory).toEqual(raceHistory ?? undefined);
    expect(effectiveProfile(saved)).toBe('Customized');
  }
  for (const profile of ['Plan', 'Analyse'] as const) {
    expect(effectiveProfile(assistantAccess({ ...options(profile), raceHistory: read }))).toBe(
      'Customized',
    );
  }
});
it('never expands a narrower creation window when race-history dates change', () => {
  const limited = { from: '2025-08-01', to: '2025-08-15' };
  const wide = { from: '2025-06-01', to: '2025-12-31' };
  const end = '2025-12-31';
  expect(intersectPastRaceRange(limited, wide, end)).toEqual(limited);
  expect(intersectPastRaceRange({ ...limited, from: '' }, wide, end)).toBeUndefined();
  expect(intersectPastRaceRange({ ...limited, to: '' }, wide, end)).toBeUndefined();
  expect(intersectPastRaceRange({ ...limited, from: '2025-08-16' }, wide, end)).toBeUndefined();
  expect(intersectPastRaceRange(limited, { ...wide, from: '2025-08-10' }, end)).toEqual({
    ...limited,
    from: '2025-08-10',
  });
  expect(intersectPastRaceRange(limited, { ...wide, to: '2025-07-31' }, end)).toBeUndefined();
  expect(intersectPastRaceRange(undefined, wide, end)).toBeUndefined();
  const full = options('Full coaching');
  const jan = '2025-01-01';
  const scope = assistantAccess({ ...full, today: jan, history: { from: null, to: jan } });
  expect(scope.history?.raceHistory?.managePastRaces).toBeUndefined();
  const custom = {
    ...scope.history!.raceHistory!,
    from: '2024-01-01',
    managePastRaces: { from: '2024-01-01', to: '2024-12-31' },
  };
  expect(
    assistantAccess({ ...full, today: jan, history: { from: null, to: jan }, raceHistory: custom })
      .history?.raceHistory?.managePastRaces,
  ).toEqual(custom.managePastRaces);
  expect(
    assistantAccess({ ...full, raceHistory: { ...custom, raceIds: [randomUUID()] } }).history
      ?.raceHistory?.managePastRaces,
  ).toBeUndefined();
  expect(
    assistantAccess({ ...full, rights: { ...full.rights, managePastRaces: false } }).history
      ?.raceHistory?.managePastRaces,
  ).toBeUndefined();
  expect(
    agentAccessSchema.safeParse({
      ...scope,
      history: { ...scope.history, raceHistory: { ...custom, raceIds: [randomUUID()] } },
    }).success,
  ).toBe(false);
});
it('only includes advanced race permissions for selected races and honors each opt-out', () => {
  const full = options('Full coaching');
  const races = { raceIds: [randomUUID()] };
  const withRaces = agentAccessSchema.parse(assistantAccess({ ...full, races }));
  expect(effectiveProfile(withRaces)).toBe('Full coaching');
  expect(withRaces.planning).toMatchObject({
    ...races,
    includeRehearsals: true,
    includeRaceLessons: true,
    allowNutritionChanges: true,
    allowRaceScenarios: true,
  });
  const plan = assistantAccess({ ...options('Plan'), races });
  for (const key of [
    'includeRaceLessons',
    'allowNutritionChanges',
    'allowRaceScenarios',
  ] as const) {
    const customized = assistantAccess({
      ...full,
      races,
      rights: { ...full.rights, [key]: false },
    });
    expect(customized.planning).not.toHaveProperty(key);
    expect(effectiveProfile(customized)).toBe('Customized');
    expect(plan.planning).not.toHaveProperty(key);
  }
  expect(assistantAccess({ ...full, races: { raceIds: [] } })).toEqual(assistantAccess(full));
});
it('distinguishes Full coaching from older grants, opt-outs and the public demo', () => {
  const full = options('Full coaching');
  for (const key of ['historyNotes', 'planningNotes', 'workoutFiles'] as const) {
    const scope = assistantAccess({ ...full, rights: { ...full.rights, [key]: false } });
    expect(effectiveProfile(scope)).toBe('Customized');
  }
  const old = assistantAccess({
    ...full,
    rights: { ...full.rights, historyNotes: false, planningNotes: false, workoutFiles: false },
  });
  const saved = agentAccessSchema.parse(old);
  expect(saved).toEqual(old);
  expect(effectiveProfile(saved)).toBe('Customized');
  const demo = assistantAccess({ ...full, rights: recommendedPermissions('Full coaching', true) });
  expect(demo.planning).not.toHaveProperty('workoutFiles');
  expect(effectiveProfile(demo, true)).toBe('Full coaching');
});
it('never adds general permissions to a single workout request', () => {
  for (const logOnly of ['workout.complete', 'workout.logStrengthLoads'] as const) {
    const scope = agentAccessSchema.parse(
      assistantAccess({ ...options('Full coaching'), logOnly }),
    );
    expect(scope.history).toBeNull();
    expect(scope.planning?.includeNotes).toBe(false);
    expect(scope.planning).not.toHaveProperty('workoutFiles');
    expect(effectiveProfile(scope)).toBe('Workout logging');
  }
});
it('lets only Full coaching change goals and heart rate settings, and shows a grant without it as customized', () => {
  for (const profile of ['Plan', 'Full coaching'] as const)
    expect(assistantAccess(options(profile)).planning?.allowProfileChanges).toBe(
      profile === 'Full coaching',
    );
  const full = options('Full coaching');
  expect(
    effectiveProfile(assistantAccess({ ...full, rights: { ...full.rights, editProfile: false } })),
  ).toBe('Customized');
  const plan = options('Plan');
  expect(
    effectiveProfile(assistantAccess({ ...plan, rights: { ...plan.rights, editProfile: true } })),
  ).toBe('Customized');
  const logging = {
    ...planning,
    includeNotes: false,
    logOnly: 'workout.complete' as const,
    allowWorkoutLogs: true,
    allowStrengthLogs: true,
  };
  const parseLogging = (extra: object) =>
    agentAccessSchema.safeParse({ version: 2, history: null, planning: { ...logging, ...extra } });
  expect(parseLogging({}).success).toBe(true);
  expect(parseLogging({ allowProfileChanges: true }).success).toBe(false);
});
it('keeps the usual injury management dates when the entire history is shared', () => {
  const day = '2024-02-29';
  const access = agentAccessSchema.parse(
    assistantAccess({
      ...options('Full coaching'),
      today: day,
      history: { from: null, to: day },
      planning: { from: day, to: null },
    }),
  );
  expect(effectiveProfile(access)).toBe('Full coaching');
  expect(access.planning?.injuryManagement).toMatchObject({ from: '2023-03-01', to: day });
  expect(access.history?.from).toBeNull();
  expect(access.planning?.to).toBeNull();
});
it('caps management and removes dependent rights', () => {
  const full = options('Full coaching');
  expect(assistantAccess({ ...full, history: planning }).planning?.injuryManagement?.to).toBe(
    today,
  );
  expect(assistantAccess({ ...full, history: null }).planning?.injuryManagement).toBeUndefined();
  expect(
    assistantAccess({ ...full, history: null, injuries: history }).planning?.injuryManagement
      ?.delete,
  ).toBe(true);
  const s = assistantAccess({ ...full, rights: { ...full.rights, followUp: false } });
  expect(s.planning?.allowFeedback).toBe(false);
  expect(s.planning?.injuryManagement).toBeUndefined();
  expect(
    effectiveProfile(assistantAccess({ ...full, rights: { ...full.rights, delete: false } })),
  ).toBe('Customized');
  const special = assistantAccess({ ...full, logOnly: 'workout.logStrengthLoads' });
  expect(special.history).toBeNull();
  expect(special.planning?.allowWorkoutLogs).toBe(false);
  const id = randomUUID();
  const workout = {
    id,
    title: 'Strength',
    sport: 'fitness_equipment',
    sportSubgroup: 'strength_training',
    schedule: { kind: 'independent', date: today },
  };
  const create = agentCommandsSchema.parse([{ action: 'workout.create', values: workout }]);
  const s0 = emptyWorkspace();
  expect(() => assertReadableSources(create, s0, special.planning!)).toThrow(
    'workout logging connection',
  );
  expect(() => assertReadableSources(create, s0, assistantAccess(full).planning!)).not.toThrow();
  s0.workouts.push(
    workoutSchema.parse({
      ...workout,
      revision: 1,
      order: 1,
      exercises: [{ name: 'Squat', sets: 3, repetitions: '8' }],
      completion: { status: 'completed', performedDate: today, source: 'manual', activityId: null },
    }),
  );
  const loads = agentCommandsSchema.parse([
    {
      action: 'workout.logStrengthLoads',
      id,
      expectedRevision: 1,
      loads: [{ exerciseId: 'slot-1', exerciseName: 'Squat', load: { weightKg: 16 } }],
    },
  ]);
  expect(() => assertReadableSources(loads, s0, special.planning!)).not.toThrow();
});
it('recomputes the latest report on a backdated correction and filters progress separately', () => {
  const id = randomUUID(),
    progressId = randomUUID();
  const s = applyCommands(
    emptyWorkspace(),
    [
      { action: 'injury.create', values: { id, bodyPart: 'Knee', startDate: history.from } },
      {
        action: 'injury.addProgress',
        id,
        expectedRevision: 1,
        values: { id: progressId, date: today, status: 'improving', notes: 'private' },
      },
      {
        action: 'injury.addProgress',
        id,
        expectedRevision: 1,
        values: { id: randomUUID(), date: '2025-01-20', status: 'stable' },
      },
    ],
    { actor: 'owner' },
  ).state;
  // Correcting the first report onto the date of the later entry must
  // leave the second report in charge, despite its backdated insertion.
  const tied = applyCommands(
    s,
    [
      {
        action: 'injury.updateProgress',
        id,
        progressId,
        expectedRevision: 1,
        values: { date: '2025-01-20', status: 'resolved' },
      },
    ],
    { actor: 'owner' },
  ).state.injuries[0]!;
  expect(tied.progress!.map((point) => point.status)).toEqual(['resolved', 'stable']);
  expect(tied.endDate).toBeNull();
  const corrected = applyCommands(
    s,
    [
      {
        action: 'injury.updateProgress',
        id,
        progressId,
        expectedRevision: 1,
        values: { date: '2025-01-10' },
      },
    ],
    { actor: 'owner' },
  ).state;
  expect(corrected.injuries[0]!.progress!.at(-1)?.status).toBe('stable');
  const old = boundedContext(s, { ...planning, includeNotes: false });
  expect(old.injuries[0]?.progress).toBeUndefined();
  const context = boundedContext(s, {
    from: '2025-02-01',
    to: planning.to,
    includeNotes: false,
    includeFollowUp: true,
  });
  expect(context.injuries[0]).not.toHaveProperty('progressEntryOrder');
  expect(context.injuries[0]?.progress).toEqual([
    { id: progressId, date: today, status: 'improving' },
  ]);
});
it('distinguishes no answer from no discomfort and keeps feedback during edits', () => {
  const s = emptyWorkspace(),
    id = randomUUID();
  s.workouts.push(
    workoutSchema.parse({
      id,
      revision: 1,
      title: 'Easy',
      sport: 'running',
      schedule: { kind: 'independent', date: today },
      order: 1,
    }),
  );
  const log = {
    action: 'workout.complete',
    id,
    expectedRevision: 1,
    values: { status: 'completed', performedDate: today },
  } as const;
  const complete = (commands: Parameters<typeof applyCommands>[1]) =>
    applyCommands(s, commands, { actor: 'owner' }).state.workouts[0]?.completion;
  expect(complete([log])?.feedback).toBeUndefined();
  expect(
    complete([{ ...log, values: { ...log.values, feedback: { discomfort: 'none' } } }, log])
      ?.feedback?.discomfort,
  ).toBe('none');
});

it('permits 200 reports and corrections at the limit, rejecting another report', () => {
  const state = emptyWorkspace(),
    id = randomUUID();
  const point = () => ({ id: randomUUID(), date: today, status: 'stable' as const });
  const injury = {
    id,
    revision: 1,
    bodyPart: 'Knee',
    startDate: history.from,
    progress: Array.from({ length: 200 }, point),
  };
  expect(MAX_INJURY_PROGRESS).toBe(200);
  state.injuries.push(injurySchema.parse(injury));
  expect(
    injurySchema.safeParse({ ...injury, progress: [...injury.progress, point()] }).success,
  ).toBe(false);
  const base = { id, expectedRevision: 1 };
  expect(() =>
    applyCommands(state, [{ ...base, action: 'injury.addProgress', values: point() }], {
      actor: 'owner',
    }),
  ).toThrow('200 updates');
  const corrected = applyCommands(
    state,
    [
      {
        ...base,
        action: 'injury.updateProgress',
        progressId: injury.progress.at(-1)!.id,
        values: { status: 'resolved' },
      },
    ],
    { actor: 'owner' },
  );
  expect(corrected.state.injuries[0]?.endDate).toBe(today);
});

it('shares planning feedback only for a permitted performed date and follow-up access', () => {
  const state = emptyWorkspace(),
    id = randomUUID();
  const feedback = { discomfort: 'none' };
  state.workouts.push(
    workoutSchema.parse({
      id,
      revision: 1,
      title: 'Easy',
      sport: 'running',
      order: 1,
      schedule: { kind: 'independent', date: planning.to },
      completion: {
        source: 'manual',
        activityId: null,
        status: 'completed',
        performedDate: today,
        feedback,
      },
    }),
  );
  const read = (includeFollowUp: boolean, from = today) =>
    boundedContext(state, { ...planning, from, includeFollowUp, includeNotes: false }).workouts[0]
      ?.completion;
  expect(read(true)?.feedback).toEqual(feedback);
  expect(read(false)).not.toHaveProperty('feedback');
  expect(read(true, '2025-02-01')).not.toHaveProperty('feedback');
});

it('requires distinct explicit rights for historical actuals and coaching settings', () => {
  for (const profile of ['Analyse', 'Plan', 'Full coaching'] as const) {
    const scope = assistantAccess(options(profile));
    expect(scope.history?.includePerformedExercises).toBe(true);
    expect(!!scope.planning?.allowCoachingPreferences).toBe(profile === 'Full coaching');
    delete scope.history!.includePerformedExercises;
    const saved = agentAccessSchema.parse(scope);
    expect(effectiveProfile(saved)).toBe('Customized');
    expect(saved.history?.includePerformedExercises).toBeUndefined();
  }
  const scope = assistantAccess(options('Full coaching'));
  delete scope.history!.includePerformedExercises;
  delete scope.planning!.includeCoachingPreferences;
  delete scope.planning!.allowCoachingPreferences;
  expect(effectiveProfile(scope)).toBe('Customized');
  expect(
    agentAccessSchema.safeParse({
      ...scope,
      planning: { ...scope.planning, allowCoachingPreferences: true },
    }).success,
  ).toBe(false);
});

it('prevents a logging-only approval from sharing even read-only coaching preferences', () => {
  const logging = assistantAccess({ ...options('Full coaching'), logOnly: 'workout.complete' });
  expect(agentAccessSchema.safeParse(logging).success).toBe(true);
  expect(
    agentAccessSchema.safeParse({
      ...logging,
      planning: { ...logging.planning, includeCoachingPreferences: true },
    }).success,
  ).toBe(false);
});

it('separates reading decisions from proposing them and leaves existing connections unchanged', () => {
  const full = assistantAccess(options('Full coaching'));
  expect(full.planning).toMatchObject({
    includeCoachingHistory: true,
    allowCoachingDecision: true,
  });
  const old = structuredClone(full);
  delete old.planning!.includeCoachingHistory;
  delete old.planning!.allowCoachingDecision;
  expect(effectiveProfile(agentAccessSchema.parse(old))).toBe('Customized');
  const plan = assistantAccess(options('Plan'));
  expect(plan.planning).toMatchObject({
    includeCoachingHistory: false,
    allowCoachingDecision: false,
  });
});

it('requires equipment access when checking both proposal sources and resulting changes', () => {
  const before = applyCommands(
    emptyWorkspace(),
    [{ action: 'profile.set', expectedRevision: null, values: { goals: 'Strength' } }],
    { actor: 'owner' },
  ).state;
  const command = {
    action: 'equipmentPreferences.update',
    expectedRevision: 1,
    values: { ...emptyEquipmentPreferences, preferences: { dumbbells: 'preferred' } },
  } as const;
  const result = applyCommands(before, [command], { actor: 'agent' });
  const full = assistantAccess(options('Full coaching')).planning!;
  const checkSources = (scope: typeof full) => assertReadableSources([command], before, scope);
  const checkChanges = (scope: typeof full) =>
    assertBounded(result.changes, before, result.state, scope, [command]);

  for (const check of [checkSources, checkChanges]) {
    expect(() => check(full)).not.toThrow();
    for (const right of ['includeEquipmentPreferences', 'allowEquipmentPreferences'] as const) {
      expect(() => check({ ...full, [right]: false })).toThrow(
        'Equipment updates require permission.',
      );
    }
  }
});

it('expands equipment rights only on new full approvals and allows read-only customization', () => {
  const full = assistantAccess(options('Full coaching'));
  const plan = assistantAccess(options('Plan'));
  expect(full.planning).toMatchObject({
    includeEquipmentPreferences: true,
    allowEquipmentPreferences: true,
  });
  expect(plan.planning).toMatchObject({
    includeEquipmentPreferences: false,
    allowEquipmentPreferences: false,
  });
  const read = options('Full coaching');
  read.rights.editEquipment = false;
  const readScope = assistantAccess(read);
  expect(readScope.planning).toMatchObject({
    includeEquipmentPreferences: true,
    allowEquipmentPreferences: false,
  });
  expect(effectiveProfile(readScope)).toBe('Customized');
  const old = structuredClone(full);
  delete old.planning!.includeEquipmentPreferences;
  delete old.planning!.allowEquipmentPreferences;
  const saved = agentAccessSchema.parse(old);
  expect(effectiveProfile(saved)).toBe('Customized');
  expect(saved.planning).not.toHaveProperty('includeEquipmentPreferences');
  expect(
    agentAccessSchema.safeParse({
      ...plan,
      planning: { ...plan.planning, allowEquipmentPreferences: true },
    }).success,
  ).toBe(false);
  for (const logOnly of ['workout.complete', 'workout.logStrengthLoads'] as const) {
    const log = assistantAccess({ ...options('Full coaching'), logOnly });
    expect(log.planning).not.toHaveProperty('includeEquipmentPreferences');
    expect(
      agentAccessSchema.safeParse({
        ...log,
        planning: { ...log.planning, includeEquipmentPreferences: true },
      }).success,
    ).toBe(false);
  }
});

it('offers proposal status only on new eligible private Full coaching grants and preserves an opt-out', () => {
  const full = options('Full coaching');
  expect(assistantAccess(full).raceProposalStatus).toBe(true);
  const opted = assistantAccess({ ...full, rights: { ...full.rights, raceProposalStatus: false } });
  expect(agentAccessSchema.parse(opted)).not.toHaveProperty('raceProposalStatus');
  expect(effectiveProfile(opted)).toBe('Customized');
  for (const rights of [
    recommendedPermissions('Full coaching', true),
    recommendedPermissions('Full coaching', false, false),
    recommendedPermissions('Plan'),
    recommendedPermissions('Analyse'),
  ])
    expect(rights.raceProposalStatus).toBe(false);
  expect(assistantAccess({ ...full, logOnly: 'workout.complete' })).not.toHaveProperty(
    'raceProposalStatus',
  );
});

it('separates performed history and log corrections on full selection, opt-out and reset', () => {
  const full = options('Full coaching');
  const custom = assistantAccess({
    ...full,
    rights: { ...full.rights, loads: false, performed: false },
  });
  expect(custom.planning?.allowWorkoutLogs).toBe(true);
  expect(custom.planning?.allowStrengthLogs).toBe(false);
  expect(custom.history?.includePerformedExercises).toBe(false);
  expect(effectiveProfile(custom)).toBe('Customized');
  const reset = assistantAccess({ ...full, rights: recommendedPermissions('Full coaching') });
  expect(reset.planning?.allowStrengthLogs).toBe(true);
  expect(reset.history?.includePerformedExercises).toBe(true);
  expect(
    assistantAccess({ ...full, categories: ['health'] }).history?.includePerformedExercises,
  ).toBe(false);
  expect(assistantAccess(options('Analyse')).planning).toBeNull();
  const prior = structuredClone(reset);
  delete prior.planning!.allowStrengthLogs;
  delete prior.history!.includePerformedExercises;
  expect(agentAccessSchema.parse(prior)).toEqual(prior);
});

it('reports comparison scope without widening opt-outs or old result-only approvals', () => {
  const preset = assistantAccess(options('Full coaching')).history!.raceHistory!;
  expect(describeRaceHistory(preset, ['activities'], {})).toContain(
    'Compare selected races using only shared fields',
  );
  expect(describeRaceHistory(preset, ['activities'], {})).toContain(
    'Split heart rate and cadence averages included',
  );
  const saved = {
    ...preset,
    raceLessons: undefined,
    raceSensors: undefined,
    raceAnalysis: undefined,
    raceResults: { read: true as const },
  };
  const narrower = agentAccessSchema.parse(
    assistantAccess({ ...options('Full coaching'), raceHistory: saved }),
  );
  expect(narrower.history?.raceHistory?.raceSensors).toBeUndefined();
  expect(describeRaceHistory(narrower.history!.raceHistory!, [], {})).toContain(
    'Recording analysis excluded',
  );
  expect(assistantAccess(options('Full coaching')).history?.raceHistory?.raceSensors?.splits).toBe(
    true,
  );
});

it('defaults to all activity comparisons and sensors only on private Full coaching, independently of race analysis', () => {
  const full = options('Full coaching');
  const scope = assistantAccess({
    ...full,
    rights: recommendedPermissions('Full coaching', false, false),
  });
  expect(scope.history?.activityComparisons).toEqual({
    recordings: 'all',
    sensors: ['power', 'heartRate', 'cadence'],
  });
  expect(effectiveProfile(scope, false, false)).toBe('Full coaching');
  const narrow = assistantAccess({ ...full, rights: { ...full.rights, compareHeartRate: false } });
  expect(narrow.history?.activityComparisons?.sensors).toEqual(['power', 'cadence']);
  expect(effectiveProfile(narrow)).toBe('Customized');
  for (const args of [
    options('Analyse'),
    options('Plan'),
    { ...full, rights: recommendedPermissions('Full coaching', true) },
    { ...full, rights: { ...full.rights, activityComparisons: false } },
    { ...full, categories: [] },
  ]) {
    expect(assistantAccess(args).history?.activityComparisons).toBeUndefined();
  }
  expect(
    agentAccessSchema.safeParse({
      ...scope,
      history: { ...scope.history, categories: ['training'] },
    }).success,
  ).toBe(false);
  const legacy = { ...scope.history };
  delete legacy.activityComparisons;
  expect(
    agentAccessSchema.parse({ ...scope, history: legacy }).history?.activityComparisons,
  ).toBeUndefined();
});

it('limits benchmark permissions to eligible new approvals and preserves selections and opt-outs', () => {
  const full = options('Full coaching');
  const grant = assistantAccess(full);
  expect(grant.history?.benchmarks).toEqual({
    results: true,
    define: true,
    link: true,
    schedule: true,
  });
  for (const profile of ['Analyse', 'Plan'] as const)
    expect(assistantAccess(options(profile)).history?.benchmarks).toBeUndefined();
  expect(
    assistantAccess({ ...full, rights: recommendedPermissions('Full coaching', true) }).history
      ?.benchmarks,
  ).toBeUndefined();
  expect(
    assistantAccess({ ...full, categories: ['activities'] }).history?.benchmarks,
  ).toBeUndefined();
  expect(assistantAccess({ ...full, logOnly: 'workout.complete' }).history).toBeNull();
  const id = randomUUID();
  const limited = assistantAccess({
    ...full,
    benchmarkSport: 'cycling',
    benchmarkActivity: id,
    rights: { ...full.rights, benchmarkResults: false, benchmarkDefine: false },
  });
  expect(limited.history?.benchmarks).toEqual({
    results: false,
    link: false,
    define: false,
    schedule: true,
    sports: ['cycling'],
    activityIds: [id],
  });
  expect(effectiveProfile(limited)).toBe('Customized');
  delete grant.history!.benchmarks;
  expect(agentAccessSchema.parse(grant).history?.benchmarks).toBeUndefined();
});

it('describes benchmark-only proposals on customized Analyse approvals and preserves read-only choices', () => {
  const analyse = options('Analyse');
  for (const [define, link, expected] of [
    [false, false, ''],
    [true, false, 'Benchmark protocols'],
    [false, true, 'Benchmark attempt links'],
    [true, true, 'Benchmark protocols · Benchmark attempt links'],
  ] as const) {
    const grant = agentAccessSchema.parse(
      assistantAccess({
        ...analyse,
        rights: {
          ...analyse.rights,
          benchmarks: true,
          benchmarkResults: link,
          benchmarkDefine: define,
          benchmarkLink: link,
        },
      }),
    );
    expect(grant.planning).toBeNull();
    expect(historyProposalLabel(grant.history)).toBe(expected);
    const description = describeAgentAccess(grant).join(' ');
    expect(description.includes('Proposal submission is not permitted.')).toBe(!expected);
    if (expected) {
      expect(description).toContain(expected);
      const mixed = agentAccessSchema.parse({
        ...grant,
        history: {
          ...grant.history,
          raceMatching: { raceIds: 'all', propose: true, importRoutes: false },
        },
      });
      expect(historyProposalLabel(mixed.history)).toBe(expected + ' · Race recording links');
      expect(describeAgentAccess(mixed).join(' ')).not.toContain('Only race');
    }
  }
});

it('separates historical condition observations from report proposals and other history', () => {
  const full = options('Full coaching');
  const grant = assistantAccess(full);
  expect(grant.history?.conditions).toEqual({ read: true, propose: true });
  expect(
    assistantAccess({ ...full, rights: { ...full.rights, proposeConditions: false } }).history
      ?.conditions,
  ).toEqual({ read: true, propose: false });
  for (const scope of [
    options('Analyse'),
    options('Plan'),
    { ...full, rights: recommendedPermissions('Full coaching', true) },
    { ...full, rights: { ...full.rights, conditions: false } },
    { ...full, history: null },
    { ...full, logOnly: 'workout.complete' as const },
  ]) {
    expect(assistantAccess(scope).history?.conditions).toBeUndefined();
  }
  delete grant.history!.conditions;
  expect(agentAccessSchema.parse(grant).history?.conditions).toBeUndefined();
  expect(
    assistantAccess({ ...full, rights: recommendedPermissions('Full coaching') }).history
      ?.conditions?.propose,
  ).toBe(true);
});

it('preserves independent race intake, effort conditions and outcome opt-outs on Full coaching', () => {
  const full = options('Full coaching');
  const defaults = assistantAccess(full);
  const history = defaults.history!.raceHistory!;
  const noIntake = agentAccessSchema.parse(
    assistantAccess({ ...full, raceHistory: { ...history, raceIntake: undefined } }),
  );
  expect(noIntake.history?.raceHistory?.raceIntake).toBeUndefined();
  expect(noIntake.history?.conditions).toEqual(defaults.history?.conditions);
  expect(noIntake.planning?.objectives?.outcomes).toBe(true);
  expect(describeAgentAccess(noIntake).join(' ')).toContain('Race intake excluded.');
  const noOutcomes = assistantAccess({ ...full, rights: { ...full.rights, outcomes: false } });
  expect(noOutcomes.planning?.objectives?.outcomes).toBeUndefined();
  expect(noOutcomes.history?.raceHistory?.raceIntake?.read).toBe(true);
  const reset = assistantAccess({ ...full, rights: recommendedPermissions('Full coaching') });
  expect(reset.history?.raceHistory?.raceIntake?.read).toBe(true);
  expect(reset.planning?.objectives?.outcomes).toBe(true);
});

it('separates phase, objective and scheduling grants on selection, opt-out and reset', () => {
  const full = options('Full coaching');
  const scope = assistantAccess(full);
  expect(scope.planning?.objectives).toEqual({ read: true, propose: true, outcomes: true });
  expect(describeAgentAccess(scope).join(' ')).toContain('outcomes in shared training history');
  for (const entry of [
    { ...full, history: null },
    { ...full, categories: ['activities'] as ['activities'] },
    { ...full, rights: { ...full.rights, outcomes: false } },
  ])
    expect(assistantAccess(entry).planning?.objectives?.outcomes).toBeUndefined();
  expect(describeAgentAccess(scope).join(' ')).toContain(
    'Propose creating, revising and retiring objectives',
  );
  const readOnly = assistantAccess({
    ...full,
    rights: { ...full.rights, proposeObjectives: false },
  });
  expect(readOnly.planning?.objectives?.propose).toBe(false);
  expect(effectiveProfile(readOnly)).toBe('Customized');
  expect(
    assistantAccess({
      ...full,
      rights: { ...full.rights, phases: false, benchmarkSchedule: false },
    }).planning?.objectives,
  ).toEqual(scope.planning?.objectives);
  for (const entry of [
    options('Analyse'),
    options('Plan'),
    { ...full, rights: { ...full.rights, objectives: false } },
    { ...full, rights: recommendedPermissions('Full coaching', true) },
    { ...full, logOnly: 'workout.complete' as const },
  ]) {
    expect(assistantAccess(entry).planning?.objectives).toBeUndefined();
  }
  expect(
    agentAccessSchema.parse({ version: 2, history: null, planning }).planning?.objectives,
  ).toBeUndefined();
  expect(
    assistantAccess({ ...full, rights: recommendedPermissions('Full coaching') }).planning
      ?.objectives,
  ).toEqual(scope.planning?.objectives);
});

it('defaults new private Full coaching to all workout dates independently of selected races', () => {
  const full = {
    ...options('Full coaching'),
    history: { from: null, to: today },
    planning: { from: today, to: null },
  };
  for (const raceAnalysis of [true, false]) {
    const grant = agentAccessSchema.parse(
      assistantAccess({
        ...full,
        rights: recommendedPermissions('Full coaching', false, raceAnalysis),
        races: raceAnalysis ? { raceIds: [randomUUID()] } : undefined,
      }),
    );
    expect(grant.planning?.workoutDates).toEqual({ from: null, to: null });
    const tomorrow = '2025-01-31';
    expect(describeAgentDates(grant, tomorrow)).toEqual({
      history: 'All history through ' + tomorrow,
      proposals: 'All past and future workouts',
      rolling: true,
    });
    expect(grant.history!.to).toBe(today);
    expect(grant.planning!.injuryManagement?.to).toBe(today);
    expect(grant.history?.raceHistory?.to).toBe(raceAnalysis ? today : undefined);
  }
  for (const config of [
    options('Analyse'),
    options('Plan'),
    { ...full, rights: recommendedPermissions('Full coaching', true) },
    { ...full, history: null },
    { ...full, categories: ['activities' as const] },
    { ...full, logOnly: 'workout.complete' as const },
    { ...full, rights: { ...full.rights, workoutDates: false } },
  ]) {
    const grant = assistantAccess(config);
    expect(grant.planning?.workoutDates).toBeUndefined();
    expect(effectiveAgentAccess(grant, '2025-02-01')).toBe(grant);
  }
});
it('clips rolling history and race permissions, and validates inclusive requests independently of expiry', () => {
  const workoutDates = { from: '2025-01-27', to: '2025-02-02' };
  const grant = agentAccessSchema.parse(
    assistantAccess({ ...options('Full coaching'), workoutDates }),
  );
  const projected = effectiveAgentAccess(grant, '2025-03-01');
  expect(projected).toMatchObject({
    history: {
      ...workoutDates,
      raceHistory: {
        from: workoutDates.from,
        to: today,
        managePastRaces: { from: workoutDates.from, to: '2025-01-29' },
      },
    },
  });
  expect(describeAgentDates(grant, '2025-03-01').rolling).toBe(false);
  expect(effectiveAgentAccess(grant, '2025-01-25')).toMatchObject({ history: null });
  expect(planningWindowSchema.safeParse({ from: today, to: '2026-02-01' }).success).toBe(false);
  expect(planningWindowSchema.safeParse({ from: today, to: today }).success).toBe(true);
  expect(
    agentAccessSchema.safeParse({
      ...grant,
      planning: { ...grant.planning, workoutDates: { from: today, to: '2024-12-31' } },
    }).success,
  ).toBe(false);
});

it('grants recorded sport corrections explicitly and preserves narrower or saved access', () => {
  const full = options('Full coaching');
  const scope = assistantAccess(full);
  expect(scope.planning?.allowWorkoutSportCorrections).toBe(true);
  expect(describeAgentAccess(scope).join(' ')).toContain('sport and subgroup corrections');
  const optedOut = assistantAccess({
    ...full,
    rights: { ...full.rights, sportCorrections: false },
  });
  const old = structuredClone(scope);
  delete old.planning!.allowWorkoutSportCorrections;
  for (const restricted of [
    optedOut,
    agentAccessSchema.parse(old),
    assistantAccess(options('Plan')),
    assistantAccess(options('Analyse')),
    assistantAccess({ ...full, history: null }),
    assistantAccess({ ...full, categories: ['activities'] }),
    assistantAccess({ ...full, rights: recommendedPermissions('Full coaching', true) }),
    assistantAccess({ ...full, logOnly: 'workout.complete' }),
  ]) {
    expect(restricted.planning?.allowWorkoutSportCorrections).toBeFalsy();
    expect(describeAgentAccess(restricted).join(' ')).not.toContain(
      'sport and subgroup corrections',
    );
  }
  expect(effectiveProfile(optedOut)).toBe('Customized');
  expect(effectiveProfile(old)).toBe('Customized');
});

it('limits Garmin workout matching to new private Full coaching approvals with both evidence categories', () => {
  const full = options('Full coaching');
  const enabled = assistantAccess(full);
  expect(enabled.planning?.allowWorkoutActivityLinks).toBe(true);
  expect(describeAgentAccess(enabled).join(' ')).toContain('Propose Garmin links');
  for (const config of [
    options('Plan'),
    options('Analyse'),
    { ...full, rights: recommendedPermissions('Full coaching', true) },
    { ...full, rights: { ...full.rights, workoutDates: false } },
    { ...full, rights: { ...full.rights, workoutActivityLinks: false } },
    { ...full, categories: ['training' as const] },
    { ...full, categories: ['activities' as const] },
    { ...full, history: null },
    { ...full, logOnly: 'workout.complete' as const },
  ]) {
    const grant = assistantAccess(config);
    expect(grant.planning?.allowWorkoutActivityLinks).toBeUndefined();
    expect(describeAgentAccess(grant).join(' ')).not.toContain('Propose Garmin links');
  }
  const old = structuredClone(enabled);
  delete old.planning!.allowWorkoutActivityLinks;
  const parsed = agentAccessSchema.parse(old);
  expect(parsed.planning).not.toHaveProperty('allowWorkoutActivityLinks');
  expect(effectiveProfile(parsed)).toBe('Customized');
});

it('keeps the two recorded workout permissions independent when Garmin is unavailable or excluded', () => {
  const full = options('Full coaching');
  const disabled = assistantAccess({
    ...full,
    rights: recommendedPermissions('Full coaching', false, true, false),
  });
  expect(disabled.planning?.allowWorkoutSportCorrections).toBe(true);
  expect(disabled.planning).not.toHaveProperty('allowWorkoutActivityLinks');
  expect(effectiveProfile(disabled, false, true, false)).toBe('Full coaching');
  expect(effectiveProfile(disabled)).toBe('Customized');
  const linksOnly = assistantAccess({
    ...full,
    rights: { ...full.rights, sportCorrections: false },
  });
  expect(linksOnly.planning?.allowWorkoutActivityLinks).toBe(true);
  expect(linksOnly.planning).not.toHaveProperty('allowWorkoutSportCorrections');
  expect(effectiveProfile(linksOnly)).toBe('Customized');
});
