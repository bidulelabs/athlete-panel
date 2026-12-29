import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import {
  agentRoleSchema,
  pairingRoleSchema,
  proposalSubmissionSchema,
  roleScopeSchema,
  submissionCommandList,
  type AgentRole,
  type GrantScope,
} from '@athlete-panel/contracts';
import {
  agentCommandCatalog,
  type AgentOperationId,
  type AgentCapability,
} from '../../packages/contracts/src/agent-operations';
import {
  approvedRole,
  projectRole,
  requireRoleProposal,
  roleAllows,
} from '../../plugins/agent-bridge/role-policy';
import { availableCapabilities } from '../../plugins/agent-bridge/discovery';
import { savedRole } from '../fixtures/agent-roles';
import { legacyAgentGrants } from '../fixtures/legacy-agent-grants';

const plugins = { race: true, garmin: true, activities: true };
const roles = ['Analyse', 'Plan', 'Full coaching'] as const;
const full = savedRole('Full coaching');
const demo = roleScopeSchema.parse({ ...savedRole('Analyse'), role: 'Full coaching', demo: true });

it('requires a current private approval with a known role, matching mode and valid selections', () => {
  expect([...agentRoleSchema.options].sort()).toEqual([...roles].sort());
  for (const role of roles) expect(approvedRole(savedRole(role))).toEqual(savedRole(role));
  for (const change of [
    { terms: 2 },
    { version: 3 },
    { version: 5 },
    { demo: undefined },
    { demo: true },
    { decisionId: undefined },
    { role: undefined },
    { role: 'Log workout' },
    { allowWorkoutLogs: true },
    { role: 'Plan' },
    { planning: { allowStrengthLogs: true } },
    { recordings: undefined },
    { files: [] },
    { workoutDates: undefined },
    { pastRaces: { ...full.pastRaces, to: '2026-11-01' } },
    { injuries: { from: full.approvedOn, to: '2026-11-01' } },
  ])
    expect(roleScopeSchema.safeParse({ ...full, ...change }).success).toBe(false);
  for (const grant of [undefined, null, {}, demo, ...Object.values(legacyAgentGrants)])
    expect(() => approvedRole(grant)).toThrow('Connect again');
});

// The expected operation groups come from the approval terms. A new command
// or a new action needs a deliberate entry even when Full coaching allows it.
const basic = { 'weekly-review': 'weekly', 'strength-history': 'strength' } as const;
const coaching = {
  ...basic,
  'file-library': 'library',
  'effort-conditions': 'conditions',
  'training-outcome': 'outcomes',
  objectives: 'objectives',
  benchmarks: 'benchmarks',
} as const;
const recordings = {
  'activity-samples': 'samples',
  'activity-comparison-options': 'comparisonOptions',
  'activity-comparison': 'comparisons',
} as const;
const races = {
  'race-comparison-options': 'raceComparison',
  'race-comparison': 'raceComparison',
  'race-overview': 'raceOverview',
  'past-races': 'pastRaces',
  'race-history': 'raceHistory',
  'race-import-check': 'raceImport',
  'race-import': 'raceImport',
  'race-import-status': 'raceImportStatus',
  'race-proposals': 'raceProposals',
  'fueling-review': 'fueling',
} as const;
const all = {
  ...coaching,
  ...recordings,
  ...races,
  'race-splits': 'raceSplits',
  'race-intervals': 'raceIntervals',
  'race-recording': 'raceAnalysis',
} as const satisfies Record<AgentOperationId, AgentCapability>;

function expectDiscovery(
  access: GrantScope,
  expected: Partial<Record<AgentOperationId, AgentCapability>>,
) {
  const capabilities = availableCapabilities(access);
  expect(Object.keys(capabilities).sort()).toEqual([...new Set(Object.values(all))].sort());
  const commands = agentCommandCatalog().filter((c) => capabilities[c.capability]);
  expect(Object.fromEntries(commands.map((c) => [c.id, c.capability]))).toEqual(expected);
}
it.each([
  { name: 'Analyse', saved: savedRole('Analyse'), plugins, expected: basic },
  { name: 'Plan', saved: savedRole('Plan'), plugins, expected: basic },
  { name: 'Full coaching', saved: full, plugins, expected: all },
  { name: 'public demo', saved: demo, plugins, expected: basic },
  { name: 'no Garmin', saved: full, plugins: { ...plugins, garmin: false }, expected: all },
  {
    name: 'no race analysis',
    saved: full,
    plugins: { ...plugins, race: false },
    expected: { ...coaching, ...recordings },
  },
  {
    name: 'no activities',
    saved: full,
    plugins: { ...plugins, activities: false },
    expected: { ...coaching, ...races },
  },
  {
    name: 'no optional plugins',
    saved: full,
    plugins: { activities: false, garmin: false, race: false },
    expected: coaching,
  },
])('discovers exactly the operations allowed for $name', ({ saved, plugins, expected }) => {
  expectDiscovery(projectRole(saved, plugins), expected);
});

it.each(roles)('limits %s to approved history, planning, and logging', (role) => {
  const access = projectRole(savedRole(role), plugins);
  const coach = role === 'Full coaching';
  expect(access.history).toMatchObject({
    includePerformedExercises: true,
    includeNotes: coach,
    includeFollowUp: coach,
  });
  if (!coach) {
    expect(access.history).toEqual({
      from: null,
      to: full.approvedOn,
      weekStartsOn: 1,
      categories: ['activities', 'health', 'training', 'context'],
      includePerformedExercises: true,
      includeNotes: false,
      includeFollowUp: false,
    });
  }
  if (role === 'Analyse') expect(access.planning).toBeNull();
  else
    expect(access.planning).toMatchObject({
      from: full.approvedOn,
      to: null,
      allowPhaseChanges: true,
      allowEventCreation: true,
      includeNotes: coach,
      allowProfileChanges: coach,
      allowWorkoutLogs: coach,
      allowStrengthLogs: coach,
      allowFeedback: coach,
      includeFollowUp: coach,
      includeCoachingHistory: coach,
      allowCoachingDecision: coach,
      includeEquipmentPreferences: coach,
      allowEquipmentPreferences: coach,
      includeCoachingPreferences: coach,
      allowCoachingPreferences: coach,
    });
});

it('excludes private Full coaching resources from the demo and narrow roles', () => {
  const privateAccess = projectRole(full, plugins);
  expect(privateAccess.planning).toMatchObject({
    allowWorkoutActivityLinks: true,
    allowWorkoutSportCorrections: true,
    workoutFiles: { library: true, manage: true },
    objectives: { read: true, propose: true, outcomes: true },
  });
  expect(privateAccess.history).toMatchObject({
    activityComparisons: {
      recordings: 'all',
      sensors: ['power', 'heartRate', 'cadence'],
      heartRateReadings: true,
      gpsCoordinates: true,
    },
    benchmarks: { results: true, define: true, link: true, schedule: true },
    conditions: { read: true, propose: true },
  });
  for (const saved of [demo, savedRole('Plan'), savedRole('Analyse')]) {
    const access = projectRole(saved, plugins);
    for (const key of [
      'workoutDates',
      'allowWorkoutActivityLinks',
      'allowWorkoutSportCorrections',
      'workoutFiles',
      'objectives',
      'raceIds',
    ])
      expect(access.planning ?? {}).not.toHaveProperty(key);
    for (const key of [
      'activityComparisons',
      'benchmarks',
      'conditions',
      'raceHistory',
      'raceMatching',
    ])
      expect(access.history).not.toHaveProperty(key);
  }
  expect(projectRole(demo, plugins).planning).toMatchObject({
    allowWorkoutLogs: true,
    allowStrengthLogs: true,
  });
});
it('requires both Garmin and activities for matching and only activities for recording analysis', () => {
  for (const disabled of ['activities', 'garmin']) {
    const access = projectRole(full, { ...plugins, [disabled]: false });
    expect(access.planning?.allowWorkoutActivityLinks).toBeUndefined();
    expect(access.planning?.allowWorkoutSportCorrections).toBe(true);
    const available = disabled !== 'activities';
    expect(access.history?.categories.includes('activities')).toBe(available);
    expect(!!access.history?.raceMatching).toBe(available);
    expect(!!access.history?.raceHistory?.raceAnalysis).toBe(available);
    expect(!!access.history?.raceHistory?.raceSensors).toBe(available);
  }
  const off = projectRole({ ...full, races: [randomUUID()] }, { ...plugins, race: false });
  expect(off.history?.raceHistory).toBeUndefined();
  expect(off.history?.raceMatching).toBeUndefined();
  expect(off.planning?.raceIds).toBeUndefined();
  expect(off.raceProposalStatus).toBeUndefined();
});

it('limits selected recordings, sensors, file revisions, injuries and past and future races independently', () => {
  const role = savedRole('Full coaching');
  role.files = [{ id: randomUUID(), revision: 3 }];
  role.recordings = [{ id: randomUUID(), sensors: [] }];
  role.injuries = { from: '2026-10-10', to: '2026-10-15' };
  role.races = [randomUUID()];
  role.pastRaces!.raceIds = [randomUUID()];
  const selected = projectRole(approvedRole(role), plugins);
  const a = selected.history?.activityComparisons;
  expect(a?.recordings).toEqual(role.recordings);
  expect(a?.heartRateReadings).toBeUndefined();
  expect(a?.gpsCoordinates).toBe(true);
  expect(selected.history?.raceMatching?.raceIds).toEqual(role.pastRaces!.raceIds);
  expect(selected.history?.raceHistory?.raceIds).toEqual(role.pastRaces!.raceIds);
  expect(selected.history?.raceHistory?.managePastRaces).toBeUndefined();
  expect(selected.planning).toMatchObject({
    injuryManagement: role.injuries,
    raceIds: role.races,
    includeRehearsals: true,
    includeRaceLessons: true,
    allowNutritionChanges: true,
    allowRaceScenarios: true,
    workoutFiles: { shared: role.files, manage: true },
  });
  expect(selected.planning?.workoutFiles?.library).toBeUndefined();
  const expected: Partial<Record<AgentOperationId, AgentCapability>> = { ...all };
  delete expected['file-library'];
  delete expected['activity-comparison'];
  expectDiscovery(selected, expected);
  role.recordings.push({ id: randomUUID(), sensors: ['heartRate'] });
  const two = projectRole(approvedRole(role), plugins);
  expect(two.history?.activityComparisons).toMatchObject({
    recordings: role.recordings,
    heartRateReadings: true,
  });
  expect(availableCapabilities(two).comparisons).toBe(true);
});

const planningActions = [
  'plan.create',
  'plan.update',
  'plan.delete',
  'plan.duplicate',
  'workout.create',
  'workout.update',
  'workout.delete',
  'workout.duplicate',
  'workout.reorder',
  'event.create',
  'event.update',
  'period.create',
  'period.update',
  'period.delete',
];
const coachingActions = [
  'injury.create',
  'injury.addProgress',
  'injury.updateProgress',
  'injury.resolve',
  'injury.delete',
  'profile.set',
  'coachingPreferences.update',
  'equipmentPreferences.update',
  'workout.complete',
  'workout.logStrengthLoads',
  'workout.correctSport',
  'note.create',
  'note.update',
  'note.delete',
  'nutrition.update',
  'racePlan.create',
  'racePlan.update',
  'raceScenario.create',
  'raceEffort.create',
  'raceEffort.delete',
  'conditions.report',
  'objective.create',
  'objective.revise',
  'objective.retire',
  'benchmark.define',
  'benchmark.revise',
  'benchmark.attach',
  'benchmark.detach',
  'benchmark.schedule',
  'raceLink.set',
  'raceFeedback.patch',
  'raceResult.patch',
  'pastRace.create',
];
const allActions = [...planningActions, ...coachingActions];
const allowedActions: Record<AgentRole, string[]> = {
  Analyse: [],
  Plan: planningActions,
  'Full coaching': allActions,
};
it.each(roles)('classifies every nested action and rejects unlisted actions for %s', (role) => {
  const actions = submissionCommandList.element.options.map((option) => option.shape.action.value);
  expect(actions.sort()).toEqual([...allActions].sort());
  for (const action of [
    ...allActions,
    'workout.link',
    'apply',
    'renew',
    '__proto__',
    'unlisted',
    'constructor',
  ])
    expect(roleAllows(role, action), action).toBe(allowedActions[role].includes(action));
});

it('rejects mixed actions and special proposal fields even alongside allowed planning edits', () => {
  const workoutId = randomUUID();
  const edit = {
    action: 'workout.update',
    id: randomUUID(),
    expectedRevision: 1,
    values: { title: 'Easy run' },
  };
  const log = {
    action: 'workout.complete',
    id: workoutId,
    expectedRevision: 1,
    values: { status: 'completed', performedDate: full.approvedOn },
  };
  const base = {
    commands: [edit],
    summary: 'Easy run',
    contextDigest: 'a'.repeat(64),
    idempotencyKey: randomUUID(),
  };
  const plan = savedRole('Plan');
  const analyse = savedRole('Analyse');
  const ordinary = proposalSubmissionSchema.parse(base);
  expect(() => requireRoleProposal(plan, ordinary)).not.toThrow();
  expect(() => requireRoleProposal(analyse, ordinary)).toThrow('outside the approved role');
  for (const extra of [
    { commands: [edit, log] },
    { commands: [log, edit] },
    { workoutMatches: [{ workoutId, expectedRevision: 1, expectedActivityRevision: null }] },
    { attachments: [{ workoutId, exerciseId: null, usage: 'preparation', upload: 'guide.pdf' }] },
    { libraryRevisions: [{ id: randomUUID(), revision: 1 }] },
    { deleteUnusedFileIds: [randomUUID()] },
    { commands: [], deleteUnusedFileIds: [randomUUID()] },
    { coachingDecision: { objective: 'Base', decision: 'Run easy', rationale: 'Recovery' } },
  ]) {
    const proposal = proposalSubmissionSchema.parse({ ...base, ...extra });
    expect(() => requireRoleProposal(full, proposal)).not.toThrow();
    for (const role of [plan, analyse])
      expect(() => requireRoleProposal(role, proposal)).toThrow('outside the approved role');
  }
  expect(() => requireRoleProposal({}, ordinary)).toThrow('Connect again');
});

it('rejects legacy matching overrides and oversized race selections', () => {
  const full = savedRole('Full coaching');
  const pastRaces = { ...full.pastRaces!, raceIds: Array.from({ length: 21 }, () => randomUUID()) };
  expect(roleScopeSchema.safeParse({ ...full, pastRaces }).success).toBe(false);
  expect(roleScopeSchema.safeParse({ ...full, matchingRaceIds: [randomUUID()] }).success).toBe(
    false,
  );
  const choice = {
    kind: 'pair',
    terms: 1,
    label: 'Coach',
    id: randomUUID(),
    reviewedAt: new Date().toISOString(),
    role: 'Full coaching',
    weekStartsOn: 1,
    expiresInHours: 24,
  };
  expect(pairingRoleSchema.safeParse({ ...choice, pastRaces }).success).toBe(false);
  expect(
    pairingRoleSchema.safeParse({
      ...choice,
      pastRaces: { ...pastRaces, raceIds: pastRaces.raceIds.slice(0, 20) },
    }).success,
  ).toBe(true);
});
