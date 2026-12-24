import { seedProviders } from '../support/providers';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { type CommandInput } from '@athlete-panel/contracts';
import { isolatedDatabaseUrl } from '../support/test-database';
import { closeDatabase, connection } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { loadWorkspace } from '../../instance/services';
import { readWorkspaceResponse } from '../../instance/workspace-response';
import { mutate } from '../../plugins/training/service';
import {
  applyProposal,
  contextForToken,
  createGrant,
  proposalDetails,
  rejectProposal,
  reviewProposal,
  submitProposal,
  undoChange,
} from '../../plugins/agent-bridge/service';
import { summarizeProposal } from '../../plugins/agent-bridge/proposal-weeks';
import { pastProposalsPage } from '../../plugins/agent-bridge/workspace-lists';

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

const event = (values: Record<string, unknown> = {}) => ({
  action: 'event.create',
  values: { title: 'Winter race', date: '2027-01-31', kind: 'race', ...values },
});
const access = (permission: boolean | undefined = true, includeNotes = false) =>
  createGrant({
    label: 'Synthetic event planning',
    version: 2,
    history: null,
    planning: {
      ...range,
      includeNotes,
      ...(permission === undefined ? {} : { allowEventCreation: permission }),
    },
  });
async function draft(token: string, commands: unknown[] = [event()]) {
  const context = await contextForToken(token);
  const body = {
    commands,
    summary: 'Add race and prepare',
    contextDigest: context.contextDigest,
    idempotencyKey: randomUUID(),
  };
  const result = await submitProposal(token, body);
  return { body, result, submitted: { id: result.id, digest: result.digest } };
}
const owner = (commands: CommandInput[]) => mutate({ commands, idempotencyKey: randomUUID() });

async function grantWithoutEventPermission(permission: boolean | string) {
  if (permission === 'legacy') return createGrant({ label: 'Legacy', ...range });
  if (permission === 'history')
    return createGrant({
      label: 'History',
      version: 2,
      planning: null,
      history: { ...range, categories: ['context'], weekStartsOn: 1 },
    });
  if (permission === 'logging')
    return createGrant({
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
    });
  if (permission === 'absent')
    return createGrant({ label: 'Old modern', version: 2, history: null, planning: range });
  return access(false);
}
const eventChange = (id: string, revision: number, values: Record<string, unknown>) => ({
  action: 'event.update',
  id,
  expectedRevision: revision,
  values,
});
async function savedRace(values: Record<string, unknown> = {}) {
  await owner([event(values) as CommandInput]);
  const saved = (await loadWorkspace()).events.find(
    (candidate) => candidate.title === (values.title ?? 'Winter race'),
  );
  return saved!;
}

it.each([false, 'absent', 'legacy', 'history', 'logging'])(
  'denies event creation with %s permission',
  async (permission) => {
    const { token } = await grantWithoutEventPermission(permission);
    const contextDigest =
      permission === 'history' ? 'a'.repeat(64) : (await contextForToken(token)).contextDigest;
    await expect(
      submitProposal(token, {
        commands: [event()],
        summary: 'Denied',
        contextDigest,
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    expect(await connection()`select id from host.proposals`).toHaveLength(0);
    expect((await loadWorkspace()).events).toHaveLength(0);
  },
);

it.each([false, 'absent', 'legacy', 'history', 'logging'])(
  'denies a change of an existing race with %s permission',
  async (permission) => {
    const race = await savedRace();
    const { token } = await grantWithoutEventPermission(permission);
    const contextDigest =
      permission === 'history' ? 'a'.repeat(64) : (await contextForToken(token)).contextDigest;
    await expect(
      submitProposal(token, {
        commands: [eventChange(race.id, race.revision, { raceType: 'road' })],
        summary: 'Denied',
        contextDigest,
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    expect(await connection()`select id from host.proposals`).toHaveLength(0);
    expect((await loadWorkspace()).events[0]).not.toHaveProperty('raceType');
  },
);

it('preserves a modern proposal whose saved scope predates event permission', async () => {
  const { token, grant } = await createGrant({
    label: 'Existing modern',
    version: 2,
    history: null,
    planning: range,
  });
  const { submitted } = await draft(token, [
    { action: 'plan.create', values: { title: 'Existing proposal', startDate: range.from } },
  ]);
  const [saved] = await connection()`select context from host.proposals where id=${submitted.id}`;
  expect(saved!.context.version).toBe(3);
  expect(saved!.context.scope).not.toHaveProperty('allowEventCreation');
  expect((await contextForToken(token)).scope).not.toHaveProperty('allowEventCreation');
  expect((await reviewProposal(submitted)).applicability).toBe('ready');
  await applyProposal({ ...submitted, idempotencyKey: randomUUID() });
  const [after] = await connection()`select scope from host.grants where id=${grant.id}`;
  expect(after!.scope.planning).not.toHaveProperty('allowEventCreation');
});

it.each([
  { kind: 'race', date: range.from },
  { kind: 'goal', date: range.to },
])('reviews an event-only $kind at the inclusive boundary $date', async (values) => {
  const { token } = await access();
  const { body, result, submitted } = await draft(token, [event(values)]);
  expect(await submitProposal(token, body)).toEqual(result);
  expect((await loadWorkspace()).events).toHaveLength(0);
  const details = await proposalDetails({ id: submitted.id });
  const list = await readWorkspaceResponse(range);
  expect(list.proposals.find((p) => p.id === submitted.id)?.dateBounds).toEqual({
    from: values.date,
    to: values.date,
  });
  expect(summarizeProposal(details.changes)).toMatchObject({
    from: values.date,
    to: values.date,
    added: 1,
  });
  expect(details.changes[0]).not.toHaveProperty('afterEffectiveDate');
  const applied = await applyProposal({ ...submitted, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).events).toMatchObject([
    { ...values, title: 'Winter race', notes: '' },
  ]);
  await undoChange({ id: applied.id, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).events).toHaveLength(0);
});

it.each(['2026-10-31', '2027-02-01'])(
  'rejects event date %s outside proposal access',
  async (date) => {
    const { token } = await access();
    await expect(draft(token, [event({ date })])).rejects.toMatchObject({ code: 'out_of_scope' });
  },
);

it('enforces notes permission and preserves allowed notes through review and apply', async () => {
  const denied = await access();
  await expect(draft(denied.token, [event({ notes: 'Target description' })])).rejects.toMatchObject(
    { code: 'forbidden' },
  );
  const allowed = await access(true, true);
  const { submitted } = await draft(allowed.token, [event({ notes: 'Target description' })]);
  expect((await proposalDetails({ id: submitted.id })).changes[0]?.after).toMatchObject({
    notes: 'Target description',
  });
  await applyProposal({ ...submitted, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).events[0]?.notes).toBe('Target description');
  expect((await contextForToken(denied.token)).context.events[0]?.notes).toBe('');
});

it('rejects unsupported kinds, fields and deletion before storing a proposal', async () => {
  const race = await savedRace();
  const { token } = await access();
  for (const command of [
    event({ kind: 'other' }),
    eventChange(race.id, race.revision, { kind: 'other' }),
    eventChange(race.id, race.revision, {}),
    eventChange(race.id, race.revision, { target: 'Under 4 hours' }),
    eventChange(race.id, race.revision, { revision: 5 }),
    { action: 'event.delete', id: race.id, expectedRevision: race.revision },
  ])
    await expect(draft(token, [command])).rejects.toThrow();
  expect(await connection()`select id from host.proposals`).toHaveLength(0);
  expect((await loadWorkspace()).events).toEqual([race]);
});

it('reviews, applies and undoes a race created with a priority, and shows it to the assistant', async () => {
  const { token } = await access();
  const { submitted } = await draft(token, [event({ priority: 'B' })]);
  expect((await proposalDetails({ id: submitted.id })).changes[0]?.after).toMatchObject({
    priority: 'B',
  });
  const applied = await applyProposal({ ...submitted, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).events[0]).toMatchObject({ kind: 'race', priority: 'B' });
  expect((await contextForToken(token)).context.events[0]?.priority).toBe('B');
  await undoChange({ id: applied.id, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).events).toHaveLength(0);
});

it('reviews, applies and undoes a race created as a road race, and shows the type to the assistant', async () => {
  const { token } = await access();
  const { submitted } = await draft(token, [event({ raceType: 'road' })]);
  expect((await proposalDetails({ id: submitted.id })).changes[0]?.after).toMatchObject({
    raceType: 'road',
  });
  const applied = await applyProposal({ ...submitted, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).events[0]).toMatchObject({ kind: 'race', raceType: 'road' });
  expect((await contextForToken(token)).context.events[0]?.raceType).toBe('road');
  await undoChange({ id: applied.id, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).events).toHaveLength(0);
});

it('stores no race type for a race created without one, which reads as a trail race', async () => {
  const { token } = await access();
  const { submitted } = await draft(token, [event()]);
  await applyProposal({ ...submitted, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).events[0]).not.toHaveProperty('raceType');
  expect((await contextForToken(token)).context.events[0]).not.toHaveProperty('raceType');
});

it('rejects a race type on a goal, created or changed, before storing a proposal', async () => {
  const goal = await savedRace({ title: 'Winter goal', kind: 'goal' });
  const { token } = await access();
  for (const command of [
    event({ kind: 'goal', raceType: 'road' }),
    eventChange(goal.id, goal.revision, { raceType: 'road' }),
  ])
    await expect(draft(token, [command])).rejects.toThrow();
  expect(await connection()`select id from host.proposals`).toHaveLength(0);
});

it('stores and shows no priority for a race created without one', async () => {
  const { token } = await access();
  const { submitted } = await draft(token, [event()]);
  await applyProposal({ ...submitted, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).events[0]).not.toHaveProperty('priority');
  expect((await contextForToken(token)).context.events[0]).not.toHaveProperty('priority');
});

it('rejects a priority on a goal before storing a proposal', async () => {
  const { token } = await access();
  await expect(draft(token, [event({ kind: 'goal', priority: 'A' })])).rejects.toThrow();
  expect(await connection()`select id from host.proposals`).toHaveLength(0);
});

it('lets the owner turn a race into a goal, which clears its priority, and undo brings it back', async () => {
  await owner([event({ priority: 'A' }) as CommandInput]);
  const [race] = (await loadWorkspace()).events;
  const turned = await owner([
    {
      action: 'event.update',
      id: race!.id,
      expectedRevision: race!.revision,
      values: { kind: 'goal' },
    },
  ]);
  expect((await loadWorkspace()).events[0]).not.toHaveProperty('priority');
  await undoChange({ id: turned.id, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).events[0]).toMatchObject({ kind: 'race', priority: 'A' });
});

it('reviews, applies and undoes a change of race type, and shows it to the assistant', async () => {
  const race = await savedRace();
  const { token } = await access();
  expect((await contextForToken(token)).context.events[0]).not.toHaveProperty('raceType');
  const { submitted } = await draft(token, [
    eventChange(race.id, race.revision, { raceType: 'road' }),
  ]);
  expect((await proposalDetails({ id: submitted.id })).changes[0]).toMatchObject({
    entity: 'event',
    before: { title: 'Winter race' },
    after: { title: 'Winter race', raceType: 'road' },
  });
  const applied = await applyProposal({ ...submitted, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).events[0]).toMatchObject({ raceType: 'road', revision: 2 });
  expect((await contextForToken(token)).context.events[0]?.raceType).toBe('road');
  await undoChange({ id: applied.id, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).events[0]).not.toHaveProperty('raceType');
});

it('reviews, applies and undoes a change of title, date, notes and priority', async () => {
  const race = await savedRace({ priority: 'C', notes: 'Hilly' });
  const { token } = await access(true, true);
  const { submitted } = await draft(token, [
    eventChange(race.id, race.revision, {
      title: 'Spring race',
      date: '2027-01-15',
      notes: 'Flat',
      priority: 'A',
    }),
  ]);
  expect((await proposalDetails({ id: submitted.id })).changes[0]).toMatchObject({
    before: { title: 'Winter race', date: '2027-01-31', notes: 'Hilly', priority: 'C' },
    after: { title: 'Spring race', date: '2027-01-15', notes: 'Flat', priority: 'A' },
  });
  const applied = await applyProposal({ ...submitted, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).events).toMatchObject([
    { title: 'Spring race', date: '2027-01-15', notes: 'Flat', priority: 'A' },
  ]);
  await undoChange({ id: applied.id, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).events).toMatchObject([
    { title: 'Winter race', date: '2027-01-31', notes: 'Hilly', priority: 'C' },
  ]);
});

it('turns a race into a goal, which drops its priority and type, and a goal into a race', async () => {
  const race = await savedRace({ priority: 'A', raceType: 'road' });
  const { token } = await access();
  const toGoal = await draft(token, [eventChange(race.id, race.revision, { kind: 'goal' })]);
  await applyProposal({ ...toGoal.submitted, idempotencyKey: randomUUID() });
  const goal = (await loadWorkspace()).events[0]!;
  expect(goal).toMatchObject({ kind: 'goal' });
  expect(goal).not.toHaveProperty('priority');
  expect(goal).not.toHaveProperty('raceType');
  const toRace = await draft(token, [
    eventChange(goal.id, goal.revision, { kind: 'race', raceType: 'road', priority: 'B' }),
  ]);
  await applyProposal({ ...toRace.submitted, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).events[0]).toMatchObject({
    kind: 'race',
    raceType: 'road',
    priority: 'B',
  });
});

it('changes the date at both inclusive bounds and refuses a date or a race outside the proposal dates', async () => {
  const race = await savedRace();
  const { token } = await access();
  for (const date of [range.from, range.to])
    await draft(token, [eventChange(race.id, race.revision, { date })]);
  for (const date of ['2026-10-31', '2027-02-01'])
    await expect(
      draft(token, [eventChange(race.id, race.revision, { date })]),
    ).rejects.toMatchObject({ code: 'out_of_scope' });
  const outside = await savedRace({ title: 'Spring race', date: '2027-02-01' });
  await expect(
    draft(token, [eventChange(outside.id, outside.revision, { title: 'Renamed' })]),
  ).rejects.toMatchObject({ code: 'out_of_scope' });
  expect(await connection()`select id from host.proposals`).toHaveLength(2);
  expect((await loadWorkspace()).events.map((saved) => saved.date).sort()).toEqual([
    '2027-01-31',
    '2027-02-01',
  ]);
});

it('refuses to change an event that is neither a race nor a goal, even into one', async () => {
  const other = await savedRace({ title: 'Club day', kind: 'other' });
  const { token } = await access();
  for (const values of [{ title: 'Club party' }, { kind: 'race' }, { kind: 'goal' }])
    await expect(
      draft(token, [eventChange(other.id, other.revision, values)]),
    ).rejects.toMatchObject({
      code: 'forbidden',
    });
  expect(await connection()`select id from host.proposals`).toHaveLength(0);
});

it('refuses to change notes without notes access and keeps hidden notes through other changes', async () => {
  const race = await savedRace({ notes: 'Private note' });
  const { token } = await access();
  await expect(
    draft(token, [eventChange(race.id, race.revision, { notes: 'Replaced' })]),
  ).rejects.toMatchObject({ code: 'forbidden' });
  await expect(
    draft(token, [eventChange(race.id, race.revision, { notes: '' })]),
  ).rejects.toMatchObject({ code: 'forbidden' });
  const { submitted } = await draft(token, [
    eventChange(race.id, race.revision, { priority: 'B', raceType: 'road' }),
  ]);
  await applyProposal({ ...submitted, idempotencyKey: randomUUID() });
  expect((await loadWorkspace()).events[0]).toMatchObject({
    notes: 'Private note',
    priority: 'B',
    raceType: 'road',
  });
});

it('blocks a rename or a move onto another event, and keeps changing an event that already has a twin', async () => {
  const race = await savedRace();
  const other = await savedRace({ title: 'Spring race', date: '2027-01-15' });
  const { token } = await access();
  await expect(
    draft(token, [
      eventChange(other.id, other.revision, { title: ' WINTER  race ', date: race.date }),
    ]),
  ).rejects.toMatchObject({ code: 'duplicate_event' });
  await expect(
    draft(token, [eventChange(other.id, other.revision, { date: race.date, title: race.title })]),
  ).rejects.toMatchObject({ code: 'duplicate_event' });
  expect(await connection()`select id from host.proposals`).toHaveLength(0);
  await owner([event({ title: 'Twin', date: '2027-01-20' }) as CommandInput]);
  await owner([event({ title: 'Twin', date: '2027-01-20' }) as CommandInput]);
  const twin = (await loadWorkspace()).events.find((saved) => saved.title === 'Twin')!;
  await draft(token, [eventChange(twin.id, twin.revision, { priority: 'C' })]);
});

it('asks for a new proposal when the owner changed the race after the assistant read it', async () => {
  const race = await savedRace();
  const { token } = await access();
  const { submitted } = await draft(token, [
    eventChange(race.id, race.revision, { raceType: 'road' }),
  ]);
  await owner([
    {
      action: 'event.update',
      id: race.id,
      expectedRevision: race.revision,
      values: { priority: 'A' },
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
  expect((await loadWorkspace()).events[0]).not.toHaveProperty('raceType');
});

it('blocks normalized duplicates across kinds and within the same batch', async () => {
  await owner([
    {
      action: 'event.create',
      values: { title: '  WINTER   race ', date: range.to, kind: 'other' },
    },
  ]);
  const { token } = await access();
  await expect(draft(token)).rejects.toMatchObject({ code: 'duplicate_event' });
  await expect(
    draft(token, [event({ title: 'New goal', kind: 'goal' }), event({ title: ' NEW\tGOAL ' })]),
  ).rejects.toMatchObject({ code: 'duplicate_event' });
  expect(await connection()`select id from host.proposals`).toHaveLength(0);
  // Distinct names on one date and the same name on a different date remain valid.
  await draft(token, [event({ title: 'Different target' }), event({ date: range.from })]);
});

it.each([
  ['composed', 'Trail des Écrins', 'Trail des E\u0301crins'],
  ['decomposed', 'Trail des E\u0301crins', 'Trail des Écrins'],
])('blocks Unicode-equivalent titles with a %s existing title', async (_, stored, proposed) => {
  await owner([
    { action: 'event.create', values: { title: stored, date: range.to, kind: 'other' } },
  ]);
  const { token } = await access();
  await expect(draft(token, [event({ title: proposed })])).rejects.toMatchObject({
    code: 'duplicate_event',
  });
  await expect(
    draft(token, [
      event({ title: stored, date: range.from }),
      event({ title: proposed, date: range.from, kind: 'goal' }),
    ]),
  ).rejects.toMatchObject({ code: 'duplicate_event' });
  expect(await connection()`select id from host.proposals`).toHaveLength(0);
  expect((await loadWorkspace()).events).toMatchObject([{ title: stored }]);
  // Canonical equivalence does not remove meaningful accents or merge different dates.
  await draft(token, [
    event({ title: 'Trail des Ecrins' }),
    event({ title: proposed, date: range.from }),
  ]);
});

const program = (title = 'Winter race'): CommandInput[] => {
  const planId = randomUUID();
  return [
    { action: 'event.create', values: { title, date: range.to, kind: 'race' } },
    {
      action: 'plan.create',
      values: { id: planId, title: 'Race preparation', startDate: range.from },
    },
    {
      action: 'workout.create',
      values: { title: 'Easy run', sport: 'running', schedule: { kind: 'plan', planId, day: 1 } },
    },
  ];
};
it.each([
  ['Winter race', 'WINTER RACE'],
  ['Trail des Écrins', 'Trail des E\u0301crins'],
  ['Trail des E\u0301crins', 'Trail des Écrins'],
])('blocks a later duplicate of %s even with context acknowledgement', async (title, duplicate) => {
  const { token } = await access();
  const { submitted } = await draft(token, program(title));
  await owner([
    { action: 'event.create', values: { title: duplicate, date: range.to, kind: 'goal' } },
  ]);
  const review = await reviewProposal(submitted);
  expect(review.applicability).toBe('conflict');
  expect(review.conflicts).toMatchObject([{ code: 'duplicate_event' }]);
  await expect(
    applyProposal({
      ...submitted,
      reviewedContextDigest: review.currentContextDigest,
      idempotencyKey: randomUUID(),
    }),
  ).rejects.toMatchObject({ code: 'duplicate_event' });
  const state = await loadWorkspace();
  expect(state.events).toHaveLength(1);
  expect(state.plans).toHaveLength(0);
  expect(state.workouts).toHaveLength(0);
});

it.each([false, true])(
  'applies a mixed proposal atomically and handles undo with later event edit=%s',
  async (laterEdit) => {
    const { token } = await access();
    const { submitted } = await draft(token, program());
    const before = await loadWorkspace();
    expect([before.events.length, before.plans.length, before.workouts.length]).toEqual([0, 0, 0]);
    const request = { ...submitted, idempotencyKey: randomUUID() };
    const applied = await applyProposal(request);
    expect(await applyProposal(request)).toEqual(applied);
    const state = await loadWorkspace();
    expect([state.events.length, state.plans.length, state.workouts.length]).toEqual([1, 1, 1]);
    if (laterEdit) {
      await owner([
        {
          action: 'event.update',
          id: state.events[0]!.id,
          expectedRevision: 1,
          values: { title: 'Owner corrected race' },
        },
      ]);
      await expect(
        undoChange({ id: applied.id, idempotencyKey: randomUUID() }),
      ).rejects.toMatchObject({ code: 'undo_conflict' });
      expect((await loadWorkspace()).workouts).toHaveLength(1);
    } else {
      await undoChange({ id: applied.id, idempotencyKey: randomUUID() });
      const undone = await loadWorkspace();
      expect([undone.events.length, undone.plans.length, undone.workouts.length]).toEqual([
        0, 0, 0,
      ]);
    }
  },
);

it('rolls back event, plan, workout, audit and application when persistence fails', async () => {
  const { token } = await access();
  const { submitted } = await draft(token, program());
  const sql = connection();
  await sql`create function host.reject_event_test() returns trigger language plpgsql as 'begin raise exception ''synthetic event audit failure''; end'`;
  await sql`create trigger reject_event_test before insert on host.changes for each row execute function host.reject_event_test()`;
  const key = randomUUID();
  try {
    await expect(applyProposal({ ...submitted, idempotencyKey: key })).rejects.toThrow(
      'synthetic event audit failure',
    );
    const state = await loadWorkspace();
    expect([state.events.length, state.plans.length, state.workouts.length]).toEqual([0, 0, 0]);
    expect(await sql`select id from host.changes`).toHaveLength(0);
    expect(await sql`select key from host.idempotency where key=${key}`).toHaveLength(0);
    expect((await reviewProposal(submitted)).applicability).toBe('ready');
  } finally {
    await sql`drop trigger reject_event_test on host.changes`;
    await sql`drop function host.reject_event_test()`;
  }
});

it('marks only an undone proposal as undone in the past proposals and its details', async () => {
  const { token } = await access();
  const undone = (await draft(token, [event({ title: 'Undone race' })])).submitted;
  const appliedUndone = await applyProposal({ ...undone, idempotencyKey: randomUUID() });
  const kept = (await draft(token, [event({ title: 'Kept race' })])).submitted;
  await applyProposal({ ...kept, idempotencyKey: randomUUID() });
  const rejected = (await draft(token, [event({ title: 'Rejected race' })])).submitted;
  await rejectProposal({ id: rejected.id });
  const undoneAt = async () => {
    const workspace = await readWorkspaceResponse(range);
    const olderPage = await pastProposalsPage({ before: rejected.id });
    return {
      list: Object.fromEntries(workspace.proposals.map((item) => [item.id, item.undoneAt])),
      olderPage: Object.fromEntries(olderPage.items.map((item) => [item.id, item.undoneAt])),
      details: [
        (await proposalDetails({ id: undone.id })).undoneAt,
        (await proposalDetails({ id: kept.id })).undoneAt,
      ],
    };
  };
  expect(await undoneAt()).toEqual({
    list: { [undone.id]: undefined, [kept.id]: undefined, [rejected.id]: undefined },
    olderPage: { [undone.id]: undefined, [kept.id]: undefined },
    details: [undefined, undefined],
  });
  await undoChange({ id: appliedUndone.id, idempotencyKey: randomUUID() });
  const [change] =
    await connection()`select undone_at from host.changes where id=${appliedUndone.id}`;
  const undoneTime = change!.undone_at.toISOString();
  expect(await undoneAt()).toEqual({
    list: { [undone.id]: undoneTime, [kept.id]: undefined, [rejected.id]: undefined },
    olderPage: { [undone.id]: undoneTime, [kept.id]: undefined },
    details: [undoneTime, undefined],
  });
  expect(
    (await readWorkspaceResponse(range)).proposals.find((item) => item.id === undone.id)?.status,
  ).toBe('applied');
});
