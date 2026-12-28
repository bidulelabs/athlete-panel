import { approveConnection } from '../support/legacy-connection';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addCalendarYears, type CommandInput } from '@athlete-panel/contracts';
import { isolatedDatabaseUrl } from '../support/test-database';
import { closeDatabase, connection } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { mutate } from '../../plugins/training/service';
import { startConnection } from '../../plugins/agent-bridge/connections';
import {
  applyProposal,
  contextForToken,
  createGrant,
  reviewProposal,
  submitProposal,
} from '../../plugins/agent-bridge/service';

const url = isolatedDatabaseUrl();
const raceIdsMigration = readFileSync('plugins/agent-bridge/migrations/004-race-ids.sql', 'utf8');
const sql = () => connection();
const runRaceIdsMigration = () => sql().unsafe(raceIdsMigration);
const owner = (commands: CommandInput[]) => mutate({ commands, idempotencyKey: randomUUID() });
const race = (id: string, title: string, date: string, kind = 'race'): CommandInput =>
  ({ action: 'event.create', values: { id, title, kind, date } }) as CommandInput;

beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = url;
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  await migrate();
});
beforeEach(async () => {
  await sql()`truncate agent_bridge.connections,agent_bridge.proposal_files,agent_bridge.coaching_decisions,host.proposals,agent_bridge.planning_reads,host.grants,host.changes,host.idempotency,host.request_budgets,athlete.records,training.records`;
});
afterAll(closeDatabase);

describe('migration 004 rewrites raceId into raceIds', () => {
  const [raceId, otherRaceId, grantWithRaceId, grantWithoutRaceId] = [1, 2, 3, 4].map(() =>
    randomUUID(),
  );
  const planning = { from: '2026-11-01', to: '2027-06-30', includeNotes: false };
  const modern = (scopePlanning: unknown) => ({
    version: 2,
    history: null,
    planning: scopePlanning,
  });
  const insertGrant = async (id: string, scope: unknown) => {
    await sql()`insert into host.grants(id,token_hash,label,scope,expires_at) values(${id},${id},'Synthetic agent',${sql().json(scope as never)},now() + interval '1 day')`;
  };
  const insertProposal = async (grantId: string, context: unknown) => {
    const id = randomUUID();
    await sql()`insert into host.proposals(id,grant_id,status,summary,commands,changes,context,digest) values(${id},${grantId},'pending','Synthetic','[]','[]',${sql().json(context as never)},'synthetic')`;
    return id;
  };
  const scopeOf = async (id: string) =>
    (await sql()`select scope from host.grants where id=${id}`)[0]!.scope;
  const contextOf = async (id: string) =>
    (await sql()`select context from host.proposals where id=${id}`)[0]!.context;
  const snapshotOfEveryRow = async () => ({
    grants: await sql()`select id,scope from host.grants order by id`,
    proposals: await sql()`select id,context from host.proposals order by id`,
    connections: await sql()`select id,approval from agent_bridge.connections order by id`,
  });

  it('rewrites the grants, waiting proposals and approvals that hold a raceId and leaves every other row as it is', async () => {
    const withRace = { ...planning, raceId, includeRehearsals: true, includeRaceLessons: true };
    await insertGrant(grantWithRaceId, modern(withRace));
    await insertGrant(grantWithoutRaceId, modern(planning));
    const legacyGrant = randomUUID();
    await insertGrant(legacyGrant, { from: '2026-10-01', to: '2026-10-31', includeNotes: false });
    const historyOnlyGrant = randomUUID();
    await insertGrant(historyOnlyGrant, {
      version: 2,
      history: {
        from: '2026-10-01',
        to: '2026-10-31',
        includeNotes: false,
        categories: ['training'],
        weekStartsOn: 1,
      },
      planning: null,
    });
    const alreadyMigratedGrant = randomUUID();
    await insertGrant(
      alreadyMigratedGrant,
      modern({ ...planning, raceIds: [raceId, otherRaceId] }),
    );
    const proposalWithRace = await insertProposal(grantWithRaceId, {
      version: 3,
      scope: withRace,
      digest: 'synthetic',
      snapshot: {},
    });
    const proposalWithRequirements = await insertProposal(grantWithRaceId, {
      version: 4,
      scope: withRace,
      digest: 'synthetic',
      snapshot: {},
      requirements: {},
    });
    const proposalWithoutRace = await insertProposal(grantWithoutRaceId, {
      version: 3,
      scope: planning,
      digest: 'synthetic',
      snapshot: {},
    });
    const legacyProposal = await insertProposal(legacyGrant, {
      scope: { from: '2026-10-01', to: '2026-10-31', includeNotes: false },
      digest: 'synthetic',
    });
    const migratedProposal = await insertProposal(alreadyMigratedGrant, {
      version: 3,
      scope: { ...planning, raceIds: [raceId, otherRaceId] },
      digest: 'synthetic',
      snapshot: {},
    });
    const approvalId = randomUUID();
    const approvalOf = (scopePlanning: unknown) => ({
      id: approvalId,
      code: 'ABCD-1234',
      label: 'Synthetic agent',
      version: 2,
      history: null,
      planning: scopePlanning,
      expiresInHours: 24,
    });
    const approvedWithRace = randomUUID();
    const pendingConnection = randomUUID();
    await sql()`insert into agent_bridge.connections(id,token_hash,code,label,status,approval) values
      (${approvedWithRace},${approvedWithRace},'ABCD-1234','Synthetic agent','approved',${sql().json(approvalOf(withRace) as never)}),
      (${pendingConnection},${pendingConnection},'ABCD-1234','Synthetic agent','pending',null)`;

    await runRaceIdsMigration();

    const { raceId: _raceId, ...withoutRaceId } = withRace;
    const migrated = { ...withoutRaceId, raceIds: [raceId] };
    expect(await scopeOf(grantWithRaceId)).toEqual(modern(migrated));
    expect(await scopeOf(grantWithoutRaceId)).toEqual(modern(planning));
    expect(await scopeOf(legacyGrant)).toEqual({
      from: '2026-10-01',
      to: '2026-10-31',
      includeNotes: false,
    });
    expect(await scopeOf(historyOnlyGrant)).toMatchObject({ version: 2, planning: null });
    expect(await scopeOf(alreadyMigratedGrant)).toEqual(
      modern({ ...planning, raceIds: [raceId, otherRaceId] }),
    );
    expect((await contextOf(proposalWithRace)).scope).toEqual(migrated);
    expect(await contextOf(proposalWithRace)).toMatchObject({ version: 3, digest: 'synthetic' });
    expect((await contextOf(proposalWithRequirements)).scope).toEqual(migrated);
    expect(await contextOf(proposalWithRequirements)).toMatchObject({
      version: 4,
      requirements: {},
    });
    expect((await contextOf(proposalWithoutRace)).scope).toEqual(planning);
    expect((await contextOf(legacyProposal)).scope).toEqual({
      from: '2026-10-01',
      to: '2026-10-31',
      includeNotes: false,
    });
    expect((await contextOf(migratedProposal)).scope).toEqual({
      ...planning,
      raceIds: [raceId, otherRaceId],
    });
    const [approved] =
      await sql()`select approval from agent_bridge.connections where id=${approvedWithRace}`;
    expect(approved!.approval).toEqual(approvalOf(migrated));
    const [pending] =
      await sql()`select approval from agent_bridge.connections where id=${pendingConnection}`;
    expect(pending!.approval).toBeNull();
  });

  it('changes nothing when it runs again', async () => {
    await insertGrant(grantWithRaceId, modern({ ...planning, raceId }));
    await insertProposal(grantWithRaceId, {
      version: 3,
      scope: { ...planning, raceId },
      digest: 'synthetic',
      snapshot: {},
    });
    await runRaceIdsMigration();
    const once = await snapshotOfEveryRow();
    await runRaceIdsMigration();
    expect(await snapshotOfEveryRow()).toEqual(once);
  });

  it('keeps the raceIds of a row that holds both', async () => {
    await insertGrant(grantWithRaceId, modern({ ...planning, raceId, raceIds: [otherRaceId] }));
    await runRaceIdsMigration();
    expect(await scopeOf(grantWithRaceId)).toEqual(
      modern({ ...planning, raceId, raceIds: [otherRaceId] }),
    );
  });

  it('keeps the context digest of a grant, so a proposal waiting before the upgrade stays ready and applies', async () => {
    const eventId = randomUUID();
    await owner([
      race(eventId, 'Synthetic mountain race', '2027-06-20'),
      {
        action: 'racePlan.create',
        values: { id: randomUUID(), eventId, target: 'Finish comfortably' },
      },
    ]);
    const { token, grant } = await createGrant({
      label: 'Synthetic race preparation',
      version: 2,
      history: null,
      planning: {
        ...planning,
        raceIds: [eventId],
        includeRehearsals: true,
        includeRaceLessons: true,
      },
    });
    const read = await contextForToken(token);
    const waiting = await submitProposal(token, {
      commands: [
        {
          action: 'workout.create',
          values: {
            title: 'Synthetic long run',
            sport: 'running',
            schedule: { kind: 'independent', date: '2026-12-05' },
          },
        },
      ],
      summary: 'Add a long run',
      contextDigest: read.contextDigest,
      idempotencyKey: randomUUID(),
    });
    await sql()`update host.grants set scope = jsonb_set(scope #- '{planning,raceIds}', '{planning,raceId}', scope->'planning'->'raceIds'->0) where id=${grant.id}`;
    await sql()`update host.proposals set context = jsonb_set(context #- '{scope,raceIds}', '{scope,raceId}', context->'scope'->'raceIds'->0) where id=${waiting.id}`;
    expect((await scopeOf(grant.id)).planning.raceId).toBe(eventId);
    await expect(contextForToken(token)).rejects.toThrow();

    await runRaceIdsMigration();

    expect((await contextForToken(token)).contextDigest).toBe(read.contextDigest);
    expect(await reviewProposal({ id: waiting.id, digest: waiting.digest })).toMatchObject({
      applicability: 'ready',
    });
    await expect(
      applyProposal({ id: waiting.id, digest: waiting.digest, idempotencyKey: randomUUID() }),
    ).resolves.toMatchObject({ proposalId: waiting.id, changes: [{ entity: 'workout' }] });
  });
});

describe('approval of a connection for several races', () => {
  const today = new Date().toISOString().slice(0, 10);
  const inDays = (days: number) =>
    new Date(Date.parse(`${today}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
  const [firstRace, secondRace, thirdRace, fourthRace, fifthRace, sixthRace] = Array.from(
    { length: 6 },
    () => randomUUID(),
  );
  const [goalId, pastRaceId, farRaceId, todayRaceId, lastDayRaceId] = Array.from(
    { length: 5 },
    () => randomUUID(),
  );
  beforeEach(async () => {
    await owner([
      race(firstRace!, 'Synthetic race 1', inDays(30)),
      race(secondRace!, 'Synthetic race 2', inDays(60)),
      race(thirdRace!, 'Synthetic race 3', inDays(90)),
      race(fourthRace!, 'Synthetic race 4', inDays(120)),
      race(fifthRace!, 'Synthetic race 5', inDays(150)),
      race(sixthRace!, 'Synthetic race 6', inDays(180)),
      race(goalId!, 'Synthetic goal', inDays(20), 'goal'),
      race(pastRaceId!, 'Synthetic past race', inDays(-5)),
      race(farRaceId!, 'Synthetic far race', inDays(400)),
      race(todayRaceId!, 'Synthetic race today', today),
      race(lastDayRaceId!, 'Synthetic race on the last day', addCalendarYears(today, 1)),
    ]);
  });
  const approve = async (raceIds: string[]) => {
    const request = await startConnection({ label: 'Synthetic terminal' });
    const body = {
      id: request.id,
      code: request.code,
      label: 'Approved agent',
      version: 2,
      history: null,
      planning: { from: today, to: inDays(200), includeNotes: false, raceIds },
      expiresInHours: 24,
    };
    return { body, result: approveConnection(body) };
  };
  const grants = () => sql()`select scope from host.grants`;

  it('stores the chosen races in the order given', async () => {
    const raceIds = [firstRace!, secondRace!, thirdRace!, fourthRace!, fifthRace!];
    const { result } = await approve(raceIds);
    await expect(result).resolves.toMatchObject({
      status: 'approved',
      grant: { planning: { raceIds } },
    });
  });

  it.each([
    ['a race today', () => [todayRaceId!]],
    ['a race more than a year ahead', () => [farRaceId!]],
    ['a race on the last day of the year', () => [lastDayRaceId!]],
  ])('approves %s', async (_name, raceIds) => {
    const { result } = await approve(raceIds());
    await expect(result).resolves.toMatchObject({ status: 'approved' });
  });

  it.each([
    ['an id that matches no event', () => [randomUUID()]],
    ['a goal', () => [goalId!]],
    ['a race that took place', () => [pastRaceId!]],
    ['a valid race with an invalid one', () => [firstRace!, goalId!]],
  ])('refuses %s and creates no grant', async (_name, raceIds) => {
    const { result } = await approve(raceIds());
    await expect(result).rejects.toMatchObject({ code: 'invalid_race', status: 400 });
    expect(await grants()).toHaveLength(0);
  });

  it('refuses six races and the same race twice before looking at any race', async () => {
    const six = [firstRace!, secondRace!, thirdRace!, fourthRace!, fifthRace!, sixthRace!];
    await expect((await approve(six)).result).rejects.toMatchObject({ name: 'ZodError' });
    await expect((await approve([firstRace!, firstRace!])).result).rejects.toMatchObject({
      name: 'ZodError',
    });
    expect(await grants()).toHaveLength(0);
  });

  it('returns the same grant when the approval is sent again after the race became a goal', async () => {
    const { body, result } = await approve([firstRace!]);
    const approved = await result;
    await sql()`update training.records set data = jsonb_set(data,'{kind}','"goal"') where id=${firstRace!}`;
    await expect(approveConnection(body)).resolves.toMatchObject({
      status: 'approved',
      grant: { id: approved.grant!.id },
    });
    expect(await grants()).toHaveLength(1);
  });
});
