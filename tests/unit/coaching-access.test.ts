import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import {
  assistantAccess,
  recommendedPermissions,
  effectiveProfile,
  agentAccessSchema,
  emptyWorkspace,
  workoutSchema,
  type AssistantProfile,
} from '@athlete-panel/contracts';
import { applyCommands } from '../../plugins/training/engine';
import {
  boundedContext,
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
it.each(['Analyse', 'Plan', 'Full coaching'] as const)(
  'expands and recognizes %s without notes',
  (profile) => {
    const scope = agentAccessSchema.parse(assistantAccess(options(profile)));
    expect(effectiveProfile(scope)).toBe(profile);
    expect(scope.history?.includeNotes).toBe(false);
    expect(scope.planning?.includeNotes).toBe(profile === 'Analyse' ? undefined : false);
    expect(!!scope.planning?.injuryManagement).toBe(profile === 'Full coaching');
    expect(!!scope.planning).toBe(profile !== 'Analyse');
  },
);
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
  expect(() =>
    assertReadableSources(
      [{ action: 'injury.delete', id: randomUUID(), expectedRevision: 1 }],
      emptyWorkspace(),
      special.planning!,
    ),
  ).toThrow();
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

it('requires distinct explicit rights for historical actuals and coaching settings', () => {
  for (const profile of ['Analyse', 'Plan', 'Full coaching'] as const) {
    const scope = assistantAccess(options(profile));
    expect(scope.history?.includePerformedExercises).toBe(true);
    expect(!!scope.planning?.allowCoachingPreferences).toBe(profile === 'Full coaching');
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
