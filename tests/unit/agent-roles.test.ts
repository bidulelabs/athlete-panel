import { randomUUID } from 'node:crypto';
import { pairingRoleSchema } from '@athlete-panel/contracts';
import { expect, it } from 'vitest';
import {
  agentRoleSchema,
  storedGrantScopeSchema,
  submissionCommandList,
  effectiveAgentAccess,
} from '@athlete-panel/contracts';
import { projectRole, roleAllows } from '../../plugins/agent-bridge/role-policy';
import { availableCapabilities } from '../../plugins/agent-bridge/discovery';
import { savedRole } from '../fixtures/agent-roles';
import { legacyAgentGrants } from '../fixtures/legacy-agent-grants';

const plugins = { race: true, garmin: true, activities: true };
it('fails closed on undisclosed terms, unknown versions and injected access', () => {
  const full = savedRole('Full coaching');
  for (const change of [
    { terms: 2 },
    { version: 4 },
    { role: 'Log workout' },
    { allowWorkoutLogs: true },
    { role: 'Plan' },
    { planning: { ...full.planning, allowStrengthLogs: true } },
  ])
    expect(storedGrantScopeSchema.safeParse({ ...full, ...change }).success).toBe(false);
  for (const grant of Object.values(legacyAgentGrants))
    expect(storedGrantScopeSchema.parse(grant)).toEqual(grant);
});
it.each(agentRoleSchema.options)(
  'checks every nested %s action and rejects unclassified actions',
  (role) => {
    for (const option of submissionCommandList.element.options) {
      const action = option.shape.action.value;
      const allowed =
        role === 'Full coaching' ||
        (role === 'Plan' &&
          /^(plan|period|event)\.|^workout\.(create|update|delete|duplicate|reorder)$/.test(
            action,
          ));
      expect(roleAllows(role, action), action).toBe(allowed);
    }
    for (const name of ['apply', 'renew', '__proto__', 'unlisted', 'constructor'])
      expect(roleAllows(role, name)).toBe(false);
  },
);
it('keeps new Plan and Analyse reads narrow and logging exclusive to Full coaching', () => {
  for (const role of ['Plan', 'Analyse'] as const) {
    const g = projectRole(savedRole(role), plugins)!;
    expect(g.history?.includeNotes).toBe(false);
    expect(g.history?.activityComparisons).toBeUndefined();
    expect(
      Object.entries(availableCapabilities(g))
        .filter(([, v]) => v)
        .map(([k]) => k)
        .sort(),
    ).toEqual(['strength', 'weekly']);
    if (role === 'Plan')
      expect(g.planning).toMatchObject({
        allowWorkoutLogs: false,
        allowStrengthLogs: false,
        allowFeedback: false,
        allowPhaseChanges: true,
        allowEventCreation: true,
      });
    else expect(g.planning).toBeNull();
  }
  const g = projectRole(savedRole('Full coaching'), plugins)!;
  expect(g.planning).toMatchObject({
    allowStrengthLogs: true,
    allowWorkoutLogs: true,
    allowWorkoutActivityLinks: true,
    workoutFiles: { library: true },
  });
  expect(g.history?.activityComparisons).toMatchObject({
    heartRateReadings: true,
    gpsCoordinates: true,
  });
  expect(g.history?.raceHistory?.managePastRaces?.to).toBe('2026-10-30');
  expect(effectiveAgentAccess(g, '2026-11-02')).toMatchObject({
    history: { to: '2026-11-02', raceHistory: { to: '2026-10-31' } },
    planning: { injuryManagement: { to: '2026-10-31' } },
  });
});
it('respects disabled plugins and individual race, file, recording and sensor limits', () => {
  const id = '00000000-0000-4000-8000-000000000123';
  const role = savedRole('Full coaching');
  role.files = [{ id, revision: 3 }];
  role.recordings = [{ id, sensors: [] }];
  role.pastRaces!.raceIds = [id];
  const selected = projectRole(role, plugins)!;
  expect(selected.history?.activityComparisons?.recordings).toEqual(role.recordings);
  expect(selected.history?.activityComparisons?.heartRateReadings).toBeUndefined();
  expect(selected.history?.raceMatching?.raceIds).toEqual([id]);
  expect(selected.history?.raceHistory?.managePastRaces).toBeUndefined();
  expect(selected.planning?.workoutFiles?.shared).toEqual(role.files);
  expect(selected.planning?.workoutFiles?.library).toBeUndefined();
  const off = projectRole(role, { activities: false, garmin: false, race: false })!;
  expect(off.history?.activityComparisons).toBeUndefined();
  expect(off.history?.raceMatching).toBeUndefined();
  expect(off.history?.raceHistory).toBeUndefined();
  expect(off.planning?.allowWorkoutActivityLinks).toBeUndefined();
  expect(off.history?.categories).not.toContain('activities');
});

it('preserves independent race lists without silently expanding or clipping them', () => {
  const full = savedRole('Full coaching');
  const pastRaces = { ...full.pastRaces!, raceIds: Array.from({ length: 21 }, () => randomUUID()) };
  const matchingRaceIds = [randomUUID()];
  const history = projectRole({ ...full, pastRaces, matchingRaceIds }, plugins)?.history;
  expect(history?.raceHistory?.raceIds).toEqual(pastRaces.raceIds);
  expect(history?.raceMatching?.raceIds).toEqual(matchingRaceIds);
  expect(projectRole({ ...full, pastRaces }, plugins)?.history?.raceMatching).toBeUndefined();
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
