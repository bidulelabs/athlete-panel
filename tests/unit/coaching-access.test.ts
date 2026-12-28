import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import {
  describeAgentDates,
  effectiveAgentAccess,
  planningWindowSchema,
  describeAgentAccess,
  agentAccessSchema,
  emptyEquipmentPreferences,
  emptyWorkspace,
  workoutSchema,
  MAX_INJURY_PROGRESS,
  injurySchema,
  agentCommandsSchema,
} from '@athlete-panel/contracts';
import { applyCommands } from '../../plugins/training/engine';
import {
  boundedContext,
  assertBounded,
  assertReadableSources,
} from '../../plugins/agent-bridge/proposal-validation';
import { availableCapabilities } from '../../plugins/agent-bridge/discovery';
import { projectRole } from '../../plugins/agent-bridge/role-policy';
import { savedRole } from '../fixtures/agent-roles';

const plugins = { race: true, garmin: true, activities: true };
const today = '2025-01-30',
  history = { from: '2025-01-01', to: today },
  planning = { from: today, to: '2025-03-30' };
const full = savedRole('Full coaching', today);
const coach = projectRole(full, plugins);
const plan = projectRole(savedRole('Plan', today), plugins);

it('keeps new race creation within approved, fully shared past dates only', () => {
  const jan = '2025-01-01';
  const approval = savedRole('Full coaching', jan);
  expect(projectRole(approval, plugins).history?.raceHistory?.managePastRaces).toBeUndefined();
  const prior = { from: '2024-01-01', to: '2024-12-31' };
  const pastRaces = { ...prior, raceIds: 'all' as const };
  const priorSeason = projectRole({ ...approval, pastRaces }, plugins);
  expect(priorSeason.history?.raceHistory?.managePastRaces).toEqual(prior);
  expect(coach.history?.raceHistory?.managePastRaces).toEqual({
    from: history.from,
    to: '2025-01-29',
  });
  expect(effectiveAgentAccess(coach, '2025-02-02').history?.raceHistory).toEqual(
    coach.history?.raceHistory,
  );
});

it('rejects contradictory recording or race access even inside a projected scope', () => {
  const h = coach.history!;
  for (const change of [
    { categories: ['training'] },
    { activityComparisons: { recordings: 'all', sensors: [], heartRateReadings: true } },
    { raceHistory: { ...h.raceHistory, raceAnalysis: undefined } },
    { raceHistory: { ...h.raceHistory, raceIds: [randomUUID()] } },
  ])
    expect(agentAccessSchema.safeParse({ ...coach, history: { ...h, ...change } }).success).toBe(
      false,
    );
});

it('limits injury management to the prior year including leap day', () => {
  const day = '2024-02-29';
  const access = projectRole(savedRole('Full coaching', day), plugins);
  expect(access.planning?.injuryManagement).toMatchObject({ from: '2023-03-01', to: day });
  expect(access.history?.from).toBeNull();
  expect(access.planning?.to).toBeNull();
});

it('allows planning edits in both roles while reserving workout and strength logs for Full coaching', () => {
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
  for (const scope of [plan, coach])
    expect(() => assertReadableSources(create, s0, scope.planning!)).not.toThrow();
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
  const completion = agentCommandsSchema.parse([
    {
      action: 'workout.complete',
      id,
      expectedRevision: 1,
      values: { status: 'completed', performedDate: today },
    },
  ]);
  for (const commands of [loads, completion]) {
    expect(() =>
      assertReadableSources(commands, s0, coach.planning!, undefined, coach.history),
    ).not.toThrow();
    expect(() =>
      assertReadableSources(commands, s0, plan.planning!, undefined, plan.history),
    ).toThrow('permission for the requested workout log');
  }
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
  const old = boundedContext(s, plan.planning!);
  expect(old.injuries[0]?.progress).toBeUndefined();
  const context = boundedContext(
    s,
    projectRole(
      {
        ...savedRole('Full coaching', '2025-02-01'),
        injuries: { from: '2025-02-01', to: '2025-02-01' },
      },
      plugins,
    ).planning!,
  );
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
  const read = (scope: typeof coach) =>
    boundedContext(state, scope.planning!, scope.history).workouts[0]?.completion;
  expect(read(coach)?.feedback).toEqual(feedback);
  expect(read(plan)).not.toHaveProperty('feedback');
  const later = projectRole({ ...full, workoutDates: { from: '2025-02-01', to: null } }, plugins);
  expect(read(effectiveAgentAccess(later, planning.to))).toBeUndefined();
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
  const coachingScope = coach.planning!;
  const checkSources = (scope: typeof coachingScope) =>
    assertReadableSources([command], before, scope);
  const checkChanges = (scope: typeof coachingScope) =>
    assertBounded(result.changes, before, result.state, scope, [command]);

  for (const check of [checkSources, checkChanges]) {
    expect(() => check(coachingScope)).not.toThrow();
    expect(() => check(plan.planning!)).toThrow('Equipment updates require permission.');
  }
});

it('describes the approved private resources, settings and owner decisions', () => {
  const summary = describeAgentAccess(coach).join(' ');
  for (const label of [
    'Change goals and heart rate settings: permitted',
    'sport and subgroup corrections',
    'Propose Garmin links',
    'Official results and plan comparison shared',
    'Log workouts: permitted',
    'Only you can apply',
  ])
    expect(summary).toContain(label);
  const narrow = describeAgentAccess(plan).join(' ');
  expect(narrow).toContain('Change goals and heart rate settings: not permitted');
  expect(narrow).not.toContain('Log workouts: permitted');
  expect(narrow).not.toContain('Propose Garmin links');
});

it('rolls private workout history forward without expanding race and injury access', () => {
  for (const raceAnalysis of [true, false]) {
    const grant = projectRole(
      { ...full, races: raceAnalysis ? [randomUUID()] : undefined },
      { ...plugins, race: raceAnalysis },
    );
    expect(grant.planning?.workoutDates).toEqual({ from: null, to: null });
    const tomorrow = '2025-01-31';
    expect(describeAgentDates(grant, tomorrow)).toEqual({
      history: 'All history through ' + tomorrow,
      proposals: 'All past and future workouts',
      rolling: true,
    });
    const effective = effectiveAgentAccess(grant, tomorrow);
    expect(effective.history?.to).toBe(tomorrow);
    expect(effective.planning?.injuryManagement?.to).toBe(today);
    expect(grant.history!.to).toBe(today);
    expect(grant.planning!.injuryManagement?.to).toBe(today);
    expect(grant.history?.raceHistory?.to).toBe(raceAnalysis ? today : undefined);
  }
  for (const grant of [plan, projectRole(savedRole('Analyse', today), plugins)]) {
    expect(grant.planning?.workoutDates).toBeUndefined();
    expect(effectiveAgentAccess(grant, '2025-02-01')).toBe(grant);
  }
});
it('clips rolling history and race permissions, and validates inclusive requests independently of expiry', () => {
  const workoutDates = { from: '2025-01-27', to: '2025-02-02' };
  const grant = projectRole({ ...full, workoutDates }, plugins);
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

it.each([true, false])(
  'keeps race proposal discovery only for remaining race selections (planning race %s)',
  (withRace) => {
    const workoutDates = { from: '2025-02-01', to: null };
    const grant = projectRole(
      { ...full, workoutDates, races: withRace ? [randomUUID()] : undefined },
      plugins,
    );
    expect(grant.history?.raceHistory).toBeDefined();
    for (const day of [today, '2025-02-02']) {
      const effective = effectiveAgentAccess(grant, day);
      if (day === today) expect(effective.history).toBeNull();
      else expect(effective.history).toMatchObject({ from: workoutDates.from, to: day });
      expect(effective.history?.raceHistory).toBeUndefined();
      expect(effective.history?.raceMatching).toBeUndefined();
      expect(effective.raceProposalStatus).toBe(withRace ? true : undefined);
      expect(
        describeAgentAccess(grant, {}, day).some((line) => line.includes('review links')),
      ).toBe(withRace);
      expect(availableCapabilities(effective)).toMatchObject({
        raceProposals: withRace,
        raceOverview: withRace,
        pastRaces: false,
        raceHistory: false,
        raceImport: false,
        raceImportStatus: false,
      });
    }
  },
);
