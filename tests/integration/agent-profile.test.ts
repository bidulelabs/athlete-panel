import { seedProviders } from '../support/providers';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  assistantAccess,
  recommendedPermissions,
  type CommandInput,
} from '@athlete-panel/contracts';
import { isolatedDatabaseUrl } from '../support/test-database';
import { closeDatabase, connection } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { loadWorkspace } from '../../instance/services';
import { mutate } from '../../plugins/training/service';
import {
  applyProposal,
  contextForToken,
  createGrant,
  proposalDetails,
  reviewProposal,
  submitProposal,
  undoChange,
} from '../../plugins/agent-bridge/service';
import { proposalRows } from '../../plugins/agent-bridge/proposal-diff';

const url = isolatedDatabaseUrl();
const range = { from: '2026-11-01', to: '2027-01-31' };
beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = url;
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  await migrate();
  await seedProviders('garmin');
});
beforeEach(async () => {
  await connection()`truncate agent_bridge.proposal_files,agent_bridge.coaching_decisions,host.proposals,agent_bridge.planning_reads,host.grants,host.changes,host.idempotency,host.jobs,athlete.records,training.records,activity_records.records,garmin.coverage`;
  await connection()`delete from host.settings where key in ('maintenance','garmin','onboarding','worker','lastBackup','backupAttempt','backupSchedule')`;
});
afterAll(closeDatabase);

const owner = (commands: CommandInput[]) => mutate({ commands, idempotencyKey: randomUUID() });
const savedProfileValues = {
  displayName: 'Synthetic athlete',
  units: 'imperial' as const,
  goals: 'Finish the Valley Trail 30 in April.',
  heartRateZones: { cycling: [120, 140, 160], running: [130, 150, 165] },
  restingHeartRateBpm: 50,
  maxHeartRateBpm: 190,
  ftpWatts: 250,
};
async function saveProfile() {
  await owner([{ action: 'profile.set', expectedRevision: null, values: savedProfileValues }]);
  return (await loadWorkspace()).profile!;
}
const access = (permission = true) =>
  createGrant({
    label: 'Synthetic profile planning',
    version: 2,
    history: null,
    planning: { ...range, includeNotes: false, allowProfileChanges: permission },
  });
const profileChange = (expectedRevision: number, values: Record<string, unknown>) => ({
  action: 'profile.set',
  expectedRevision,
  values,
});
async function draft(token: string, commands: unknown[]) {
  const context = await contextForToken(token);
  const result = await submitProposal(token, {
    commands,
    summary: 'Update goals and heart rate settings',
    contextDigest: context.contextDigest,
    idempotencyKey: randomUUID(),
  });
  return { id: result.id, digest: result.digest };
}
const today = '2026-12-01';
const accessOf = (preset: 'Plan' | 'Full coaching') =>
  createGrant({
    label: preset,
    ...assistantAccess({
      profile: preset,
      rights: recommendedPermissions(preset),
      today,
      planning: { from: today, to: null },
      history: null,
      categories: ['activities', 'health', 'training', 'context'],
      weekStartsOn: 1,
    }),
  });

it('reviews, applies and undoes a change of goals, zones and heart rates, and shows them to the assistant', async () => {
  const saved = await saveProfile();
  const { token } = await access();
  expect((await contextForToken(token)).context.profile).toMatchObject({
    goals: savedProfileValues.goals,
    revision: saved.revision,
  });
  const submitted = await draft(token, [
    profileChange(saved.revision, {
      goals: 'Run the Coastal Road 50 in June.',
      heartRateZones: { cycling: [120, 140, 160], running: [135, 155, 170] },
      restingHeartRateBpm: 48,
      maxHeartRateBpm: null,
    }),
  ]);
  expect((await proposalDetails({ id: submitted.id })).changes[0]).toMatchObject({
    entity: 'profile',
    before: {
      goals: savedProfileValues.goals,
      restingHeartRateBpm: 50,
      maxHeartRateBpm: 190,
    },
    after: {
      goals: 'Run the Coastal Road 50 in June.',
      heartRateZones: { running: [135, 155, 170] },
      restingHeartRateBpm: 48,
      maxHeartRateBpm: null,
    },
  });
  const applied = await applyProposal({ ...submitted, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).profile).toMatchObject({
    ...savedProfileValues,
    goals: 'Run the Coastal Road 50 in June.',
    heartRateZones: { cycling: [120, 140, 160], running: [135, 155, 170] },
    restingHeartRateBpm: 48,
    maxHeartRateBpm: null,
    revision: saved.revision + 1,
  });
  expect((await contextForToken(token)).context.profile?.goals).toBe(
    'Run the Coastal Road 50 in June.',
  );
  await undoChange({ id: applied.id, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).profile).toMatchObject(savedProfileValues);
});

describe('the source of a threshold', () => {
  const tested = { source: 'tested', date: '2026-03-12' } as const;
  const savedSources = {
    maxHeartRate: tested,
    heartRateZones: { source: 'device_estimate', date: null } as const,
  };
  const saveSources = async () => {
    const saved = await saveProfile();
    await owner([
      {
        action: 'profile.set',
        expectedRevision: saved.revision,
        values: { thresholdSources: savedSources },
      },
    ]);
    return (await loadWorkspace()).profile!;
  };

  it('is read by the assistant, and absent from a profile that has none', async () => {
    const { token } = await access();
    const bare = await saveProfile();
    expect((await contextForToken(token)).context.profile).not.toHaveProperty('thresholdSources');
    await owner([
      {
        action: 'profile.set',
        expectedRevision: bare.revision,
        values: { thresholdSources: savedSources },
      },
    ]);
    expect((await contextForToken(token)).context.profile?.thresholdSources).toEqual(savedSources);
  });

  it('is proposed with its value, reviewed as a before and after row, applied and undone', async () => {
    const saved = await saveProfile();
    const { token } = await access();
    const submitted = await draft(token, [
      profileChange(saved.revision, {
        maxHeartRateBpm: 178,
        thresholdSources: { maxHeartRate: tested },
      }),
    ]);
    expect(proposalRows((await proposalDetails({ id: submitted.id })).changes[0]!)).toEqual([
      { field: 'Maximum heart rate', before: '190 bpm', after: '178 bpm' },
      {
        field: 'Maximum heart rate source',
        before: 'Not recorded',
        after: expect.stringMatching(/^Tested on 12 Mar/),
      },
    ]);
    const applied = await applyProposal({ ...submitted, idempotencyKey: randomUUID() });
    expect((await loadWorkspace()).profile).toMatchObject({
      maxHeartRateBpm: 178,
      thresholdSources: { maxHeartRate: tested },
    });
    await undoChange({ id: applied.id, idempotencyKey: randomUUID() });
    const restored = (await loadWorkspace()).profile!;
    expect(restored).toMatchObject({ maxHeartRateBpm: 190 });
    expect(restored).not.toHaveProperty('thresholdSources');
  });

  it('drops the source of a value the assistant changes without it', async () => {
    const saved = await saveSources();
    const { token } = await access();
    const submitted = await draft(token, [profileChange(saved.revision, { maxHeartRateBpm: 181 })]);
    await applyProposal({ ...submitted, idempotencyKey: randomUUID() });
    expect((await loadWorkspace()).profile?.thresholdSources).toEqual({
      heartRateZones: savedSources.heartRateZones,
    });
  });

  it.each([
    [
      'a source for a value that is not set',
      { maxHeartRateBpm: null, thresholdSources: { maxHeartRate: tested } },
    ],
    ['an unknown source', { thresholdSources: { maxHeartRate: { source: 'guess', date: null } } }],
    [
      'an impossible date',
      { thresholdSources: { maxHeartRate: { source: 'tested', date: '2026-02-30' } } },
    ],
  ])('refuses %s', async (_label, values) => {
    const saved = await saveProfile();
    const { token } = await access();
    await expect(draft(token, [profileChange(saved.revision, values)])).rejects.toBeDefined();
    expect(await connection()`select id from host.proposals`).toHaveLength(0);
  });
});

it('changes the goals alone without the nutrition permission, and refuses nutrition in the same proposal', async () => {
  const saved = await saveProfile();
  const { token } = await access();
  const submitted = await draft(token, [profileChange(saved.revision, { goals: 'New goal.' })]);
  await applyProposal({ ...submitted, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).profile?.goals).toBe('New goal.');
  const next = (await loadWorkspace()).profile!;
  await expect(
    draft(token, [
      profileChange(next.revision, { goals: 'Another goal.' }),
      {
        action: 'nutrition.update',
        expectedRevision: next.revision,
        values: { carryCapacityMillilitres: 1000 },
      },
    ]),
  ).rejects.toMatchObject({ code: 'forbidden' });
});

it.each([false, 'absent', 'legacy', 'history', 'logging', 'Plan'])(
  'denies a change of goals with %s permission',
  async (permission) => {
    const saved = await saveProfile();
    const { token } =
      permission === 'legacy'
        ? await createGrant({ label: 'Legacy', ...range })
        : permission === 'history'
          ? await createGrant({
              label: 'History',
              version: 2,
              planning: null,
              history: { ...range, categories: ['context'], weekStartsOn: 1 },
            })
          : permission === 'logging'
            ? await createGrant({
                label: 'Logging',
                version: 2,
                history: null,
                planning: {
                  ...range,
                  includeNotes: false,
                  logOnly: 'workout.complete',
                  allowWorkoutLogs: true,
                  allowStrengthLogs: true,
                },
              })
            : permission === 'Plan'
              ? await accessOf('Plan')
              : permission === 'absent'
                ? await createGrant({
                    label: 'Old modern',
                    version: 2,
                    history: null,
                    planning: { ...range, includeNotes: false },
                  })
                : await access(false);
    const contextDigest =
      permission === 'history' ? 'a'.repeat(64) : (await contextForToken(token)).contextDigest;
    await expect(
      submitProposal(token, {
        commands: [profileChange(saved.revision, { goals: 'Denied.' })],
        summary: 'Denied',
        contextDigest,
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    expect(await connection()`select id from host.proposals`).toHaveLength(0);
    expect((await loadWorkspace()).profile?.goals).toBe(savedProfileValues.goals);
  },
);

it('allows a change of goals with Full coaching', async () => {
  const saved = await saveProfile();
  const { token } = await accessOf('Full coaching');
  const submitted = await draft(token, [profileChange(saved.revision, { goals: 'Coached.' })]);
  await applyProposal({ ...submitted, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).profile?.goals).toBe('Coached.');
});

it('rejects other profile fields, an empty patch and a profile that was never saved before storing a proposal', async () => {
  const saved = await saveProfile();
  const { token } = await access();
  for (const values of [
    {},
    { displayName: 'Renamed' },
    { units: 'metric' },
    { timezone: 'Europe/Paris' },
    { ftpWatts: 300 },
    { weeklyAvailability: { monday: 3600 } },
    { nutrition: { carryCapacityMillilitres: 500 } },
    { restingHeartRateBpm: 190 },
    { maxHeartRateBpm: 45 },
    { restingHeartRateBpm: 200 },
    { restingHeartRateBpm: 110, maxHeartRateBpm: 110 },
    { restingHeartRateBpm: 115, maxHeartRateBpm: 110 },
  ])
    await expect(draft(token, [profileChange(saved.revision, values)])).rejects.toThrow();
  await expect(
    draft(token, [{ action: 'profile.set', expectedRevision: null, values: { goals: 'New.' } }]),
  ).rejects.toThrow();
  expect(await connection()`select id from host.proposals`).toHaveLength(0);
  expect((await loadWorkspace()).profile).toMatchObject(savedProfileValues);
});

it('refuses a profile change when no profile was saved yet', async () => {
  const { token } = await access();
  await expect(draft(token, [profileChange(1, { goals: 'No profile.' })])).rejects.toThrow();
  expect((await loadWorkspace()).profile).toBeNull();
});

it('asks for a new proposal when the owner changed the profile after the assistant read it', async () => {
  const saved = await saveProfile();
  const { token } = await access();
  const submitted = await draft(token, [
    profileChange(saved.revision, { goals: 'Assistant goal.' }),
  ]);
  await owner([
    {
      action: 'profile.set',
      expectedRevision: saved.revision,
      values: { restingHeartRateBpm: 49 },
    },
  ]);
  const review = await reviewProposal(submitted);
  expect(review.applicability).not.toBe('ready');
  await expect(
    applyProposal({
      ...submitted,
      reviewedContextDigest: review.currentContextDigest,
      idempotencyKey: randomUUID(),
    }),
  ).rejects.toThrow();
  expect((await loadWorkspace()).profile).toMatchObject({
    goals: savedProfileValues.goals,
    restingHeartRateBpm: 49,
  });
});
