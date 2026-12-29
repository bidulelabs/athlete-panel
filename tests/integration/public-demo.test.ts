import {
  approveConnection as approveRole,
  previewRole,
} from '../../plugins/agent-bridge/role-approval';
import { pairAgent } from '../support/agent-pair';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import postgres from 'postgres';
import { expect, it, vi } from 'vitest';
import { isolatedDatabaseUrl } from '../support/test-database';
import { closeDatabase, connection, transaction } from '../../packages/host/src/db';
import { digest } from '../../packages/host/src/crypto';
import {
  findActiveSession,
  login,
  logout,
  PUBLIC_DEMO_LOGIN_BUDGET,
  PUBLIC_DEMO_MAX_SESSIONS,
} from '../../packages/host/src/auth';
import { readOnboarding } from '../../packages/host/src/onboarding';
import { pluginStatus, setPluginActivation } from '../../packages/host/src/plugins';
import { PUBLIC_DEMO_PASSWORD } from '../../packages/host/src/public-demo';
import { loadWorkspace } from '../../instance/services';
import { effectiveDate } from '../../plugins/training/dates';
import {
  PUBLIC_DEMO_MAX_ENTITIES,
  PUBLIC_DEMO_MAX_WORKSPACE_BYTES,
  undoChange,
  mutate,
} from '../../plugins/training/service';
import { analysis as readRaceAnalysis } from '../../plugins/race-analysis/service';
import {
  applyProposal,
  contextForToken,
  proposalDetails,
  rejectProposal,
  rejectProposals,
  reviewProposal,
  revokeGrant,
  submitProposal,
} from '../../plugins/agent-bridge/service';
import {
  accessForToken,
  denyConnection,
  inspectConnection,
  pollConnection,
  startConnection,
} from '../../plugins/agent-bridge/connections';
import { checkDemoAgentStorage } from '../../plugins/agent-bridge/demo';
import { coachingHistory } from '../../plugins/agent-bridge/coaching-memory';
import { inboxPage, readAgentWorkspaceLists } from '../../plugins/agent-bridge/workspace-lists';
import { demoSessionHash, PUBLIC_DEMO_MUTATION_BUDGET } from '../../instance/public-demo';
import { GET, POST } from '../../apps/web/app/api/agent/[operation]/route';
import { DEMO_HISTORY_DAYS } from '../../scripts/lib/demo-history';
import { DEMO_RACE_TITLE } from '../../scripts/lib/demo-race';
import { DEMO_PROPOSAL_SUMMARY } from '../../scripts/lib/demo-proposal';

async function livePlugins() {
  return Object.fromEntries(
    (await pluginStatus())
      .filter((plugin) => plugin.activation === 'live')
      .map((plugin) => [plugin.id, plugin.enabled]),
  );
}

async function assertEnrichedPublicDemo() {
  const onboarding = await readOnboarding();
  expect(onboarding.status).toBe('completed');
  expect(onboarding.step).toBe(3);
  expect(onboarding.completedAt).not.toBeNull();

  const state = await loadWorkspace();
  expect(state.profile).toMatchObject({
    displayName: 'Alex Morgan',
    weekStartsOnPreference: 'monday',
    restingHeartRateBpm: 49,
    maxHeartRateBpm: 188,
    ftpWatts: 245,
  });
  expect(state.profile?.nutrition?.products).toHaveLength(3);
  expect(state.periods).toHaveLength(4);
  expect(state.workouts.some((w) => w.title === 'Easy miles' && w.completion === null)).toBe(true);
  expect(
    state.workouts.some((w) => w.sport === 'fitness_equipment' && (w.exercises?.length ?? 0) >= 3),
  ).toBe(true);
  // Use the seed's last health date so a test that spans Paris midnight stays consistent.
  const today = state.health
    .map((record) => record.localDate)
    .sort()
    .at(-1)!;
  const linked = state.workouts.filter((w) => w.completion?.activityId);
  expect(
    linked.filter((w) => effectiveDate(w, state.plans)! < state.plans[0].startDate!),
  ).toHaveLength(4);
  expect(linked.filter((w) => w.completion?.status === 'partial')).toHaveLength(1);
  for (const workout of state.workouts) {
    if (
      workout.schedule.kind === 'plan' &&
      (workout.sport === 'running' || workout.sport === 'cycling')
    ) {
      expect(workout.distanceMeters).toBeGreaterThan(0);
    }
    const date = effectiveDate(workout, state.plans)!;
    if (date >= today) expect(workout.completion).toBeNull();
    else if (workout.completion?.source !== 'manual') {
      expect(workout.completion).toMatchObject({
        linkMethod: 'automatic',
        source: 'garmin',
        performedDate: date,
      });
      expect(state.activities.find((a) => a.id === workout.completion?.activityId)).toMatchObject({
        localDate: date,
        sport: workout.sport,
      });
    }
  }
  expect(state.activities.some((a) => !linked.some((w) => w.completion?.activityId === a.id))).toBe(
    true,
  );
  expect(
    state.workouts.some(
      (w) =>
        w.completion?.source === 'manual' &&
        Object.keys(w.completion.strengthLoads ?? {}).length >= 3,
    ),
  ).toBe(true);
  expect(state.health).toHaveLength(DEMO_HISTORY_DAYS * 7);
  expect(state.activities.length).toBeGreaterThanOrEqual(25);

  const primaryRace = state.events.find(
    (event) => event.kind === 'race' && event.title === DEMO_RACE_TITLE,
  );
  expect(primaryRace).toBeDefined();
  expect(state.racePlans.some((plan) => plan.eventId === primaryRace!.id)).toBe(true);
  expect(state.raceScenarios.filter((s) => s.eventId === primaryRace!.id)).toHaveLength(2);
  expect(state.rehearsals.filter((r) => r.eventId === primaryRace!.id)).toHaveLength(1);

  const raceAnalysis = await readRaceAnalysis({ raceId: primaryRace!.id });
  expect(raceAnalysis.course?.analysis.hasGaps).toBe(false);
  expect(raceAnalysis.course?.analysis.elevationCoverage).toBe(1);
  expect(raceAnalysis.references).toHaveLength(4);
  expect(raceAnalysis.estimate).not.toBeNull();
  expect(raceAnalysis.estimateReasons).toEqual([]);

  await assertSampleProposal();

  const [{ count: trainingCount }] = await connection()<
    { count: number }[]
  >`select count(*)::int as count from training.records where not deleted`;
  expect(trainingCount).toBeLessThan(120);
  expect(Buffer.byteLength(JSON.stringify(state), 'utf8')).toBeLessThan(500_000);
  return state;
}

async function assertSampleProposal() {
  const lists = await transaction(readAgentWorkspaceLists);
  expect(lists.grants).toHaveLength(1);
  expect(lists.grants[0]).toMatchObject({
    label: 'Training Coach (Demo)',
    revoked: false,
    demoSample: true,
  });
  const pending = lists.proposals.filter((proposal) => proposal.status === 'pending');
  expect(pending).toHaveLength(1);
  expect(pending[0]!.summary).toBe(DEMO_PROPOSAL_SUMMARY);
  expect(pending[0]!.demoSample).toBe(true);
  const details = await proposalDetails({ id: pending[0]!.id });
  expect(details.demoSample).toBe(true);
  expect(details.changes).toHaveLength(3);
  const review = await reviewProposal({
    id: pending[0]!.id,
    digest: pending[0]!.digest,
    weekStartsOn: 1,
  });
  expect(review.applicability).toBe('ready');
  expect(review.conflicts).toEqual([]);
  const complete = (value: number) => ({ value, missingCount: 0 });
  expect(review.plannedLoad?.weeks).toMatchObject([
    {
      now: {
        durationSeconds: complete(21_600),
        distanceMeters: { running: complete(7_500), cycling: complete(140_000) },
      },
      afterProposal: {
        durationSeconds: complete(19_500),
        distanceMeters: { running: complete(5_000), cycling: complete(133_000) },
      },
    },
  ]);
}

async function withFullAgentStorage(
  grantId: string,
  scope: 'shared' | 'visitor',
  check: () => Promise<void>,
) {
  const sql = connection();
  const shared = scope === 'shared';
  const filter = shared ? sql`` : sql`where grant_id=${grantId}`;
  // Fill to within 128 bytes of the cap in 1 KiB chunks so PostgreSQL won't compress the padding.
  await sql`with remaining as (
    select ${(shared ? 32 : 8) * 1024 * 1024}::int
      - (select coalesce(sum(pg_column_size(snapshot)),0) from agent_bridge.planning_reads ${filter})
      - (select coalesce(sum(pg_column_size(commands) + pg_column_size(changes)
        + pg_column_size(context) + pg_column_size(summary) + coalesce(pg_column_size(d.decision),0)),0)
        from host.proposals p left join agent_bridge.coaching_decisions d on d.proposal_id=p.id ${filter}) as bytes
  )
  insert into agent_bridge.planning_reads(grant_id, digest, snapshot)
  select ${grantId}, 'padding-' || n,
    to_jsonb(repeat('x', least(bytes - n, 1024)::int - pg_column_size(to_jsonb(''::text))))
  from remaining, generate_series(0, bytes - 128, 1024) n`;
  try {
    await check();
  } finally {
    await sql`delete from agent_bridge.planning_reads where grant_id=${grantId} and digest like 'padding-%'`;
  }
}

async function demoBrowser() {
  const cookie = await login(PUBLIC_DEMO_PASSWORD);
  const owner = { actor: 'owner' as const, demoSessionHash: demoSessionHash(cookie) };
  const lists = () => transaction((tx) => readAgentWorkspaceLists(tx, owner.demoSessionHash));
  return { cookie, owner, lists };
}

async function checkDemoAgents(today: string) {
  const a = await demoBrowser(),
    b = await demoBrowser();
  const sample = await a.lists();
  const restricted = { status: 403, code: 'public_demo_restricted' };
  const request = await startConnection({ label: 'Visitor assistant' });
  const start = Date.now();
  const { reviewedAt } = await inspectConnection({ id: request.id }, a.owner);
  const choice = {
    kind: 'pair',
    role: 'Full coaching',
    terms: 1,
    id: request.id,
    label: 'Visitor assistant',
    weekStartsOn: 1,
    reviewedAt,
    expiresInHours: 720,
  };
  const { review: roleReview } = await previewRole(choice, a.owner);
  const approval = { choice, review: roleReview, code: request.code };
  await expect(approveRole(approval, b.owner)).rejects.toMatchObject({ status: 409 });
  const approved = await approveRole(approval, a.owner);
  expect(approved.status).toBe('approved');
  expect(Date.parse(approved.grant!.expiresAt)).toBeGreaterThanOrEqual(start + 3600000);
  expect(Date.parse(approved.grant!.expiresAt)).toBeLessThanOrEqual(Date.now() + 3600000);
  expect(approved.grant).not.toHaveProperty('history.activityComparisons');
  expect(approved.grant).not.toHaveProperty('planning.workoutFiles');
  await expect(approveRole(approval, a.owner)).rejects.toMatchObject({ status: 409 });
  await expect(inspectConnection({ id: request.id }, b.owner)).rejects.toMatchObject({
    status: 404,
  });
  const grantId = approved.grant!.id;
  vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', 'false');
  try {
    await expect(accessForToken(request.token)).rejects.toMatchObject({
      status: 401,
      code: 'invalid_grant',
    });
    expect((await sourceInfo(request.token)).status).toBe(401);
  } finally {
    vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', 'true');
  }
  await expect(revokeGrant({ id: grantId }, b.owner)).rejects.toMatchObject(restricted);
  await expect(revokeGrant({ id: sample.grants[0]!.id }, a.owner)).rejects.toMatchObject(
    restricted,
  );
  const sql = connection();
  const expectRollback = async (write: () => Promise<unknown>) => {
    for (const scope of ['shared', 'visitor'] as const) {
      const padding = scope === 'shared' ? sample.grants[0]!.id : grantId;
      await withFullAgentStorage(padding, scope, async () => {
        await transaction((tx) => checkDemoAgentStorage(tx, grantId));
        await expect(write()).rejects.toMatchObject({ status: 429, code: 'public_demo_limit' });
      });
    }
  };
  await expectRollback(() => contextForToken(request.token));
  expect(
    await sql`select digest from agent_bridge.planning_reads where grant_id=${grantId}`,
  ).toHaveLength(0);
  const { contextDigest } = await contextForToken(request.token);
  const coachingDecision = {
    objective: 'Build endurance',
    decision: 'Keep one longer ride',
    rationale: 'Make use of the weekend',
  };
  const submit = (summary: string) =>
    submitProposal(request.token, {
      contextDigest,
      summary,
      coachingDecision,
      idempotencyKey: randomUUID(),
      commands: [{ action: 'plan.create', values: { title: summary, startDate: today } }],
    });
  await expectRollback(() => submit('Session plan'));
  expect(await sql`select id from host.proposals where grant_id=${grantId}`).toHaveLength(0);
  expect(await sql`select proposal_id from agent_bridge.coaching_decisions`).toHaveLength(0);
  const first = await submit('Session plan');
  const second = await submit('Other draft');
  const own = await a.lists();
  expect(own.grants).toHaveLength(2);
  expect(own.proposals).toHaveLength(3);
  expect(JSON.stringify(own)).not.toContain(a.owner.demoSessionHash!);
  expect(await b.lists()).toEqual(sample);
  expect((await inboxPage({ section: 'pending', ids: [first.id] }, b.owner)).items).toHaveLength(0);
  expect((await inboxPage({ section: 'pending', before: first.id }, b.owner)).items).toHaveLength(
    0,
  );
  const review = { id: first.id, digest: first.digest };
  expect((await proposalDetails({ id: first.id }, a.owner)).coachingDecision).toEqual(
    coachingDecision,
  );
  expect(await coachingHistory()).toHaveLength(0);
  await expect(proposalDetails({ id: first.id }, b.owner)).rejects.toMatchObject({ status: 404 });
  await expect(reviewProposal(review, b.owner)).rejects.toMatchObject({ status: 404 });
  expect((await reviewProposal(review, a.owner)).applicability).toBe('ready');
  const apply = { ...review, idempotencyKey: randomUUID() };
  await expect(applyProposal(apply, b.owner)).rejects.toMatchObject(restricted);
  const seeded = sample.proposals[0]!;
  await expect(
    applyProposal({ id: seeded.id, digest: seeded.digest, idempotencyKey: randomUUID() }, a.owner),
  ).rejects.toMatchObject(restricted);
  await expect(rejectProposal({ id: seeded.id }, a.owner)).rejects.toMatchObject(restricted);
  await expect(rejectProposal({ id: first.id }, b.owner)).rejects.toMatchObject(restricted);
  await expect(
    rejectProposals({ ids: [second.id, seeded.id], idempotencyKey: randomUUID() }, a.owner),
  ).rejects.toMatchObject(restricted);
  const reject = { ids: [second.id], idempotencyKey: randomUUID() };
  await rejectProposals(reject, a.owner);
  await expect(rejectProposals(reject, b.owner)).rejects.toMatchObject(restricted);
  // The visitor may still decide a previously submitted draft after the agent token expires.
  await sql`update host.grants set expires_at=now()-interval '1 second' where id=${grantId}`;
  await expect(contextForToken(request.token)).rejects.toMatchObject({ code: 'invalid_grant' });
  const result = await applyProposal(apply, a.owner);
  expect(await coachingHistory()).toMatchObject([
    { proposalId: first.id, decision: coachingDecision },
  ]);
  expect(await applyProposal(apply, a.owner)).toEqual(result);
  await expect(applyProposal(apply, b.owner)).rejects.toMatchObject(restricted);
  expect((await loadWorkspace()).plans.some((plan) => plan.title === 'Session plan')).toBe(true);
  expect((await inboxPage({ section: 'past' }, b.owner)).items).toHaveLength(0);
  expect((await inboxPage({ section: 'past' }, a.owner)).items).toHaveLength(2);
  await logout(a.cookie);
  expect((await pollConnection(request.token)).status).toBe('cancelled');
  await expect(contextForToken(request.token)).rejects.toMatchObject({ code: 'invalid_grant' });
  await expect(applyProposal(apply, a.owner)).rejects.toMatchObject(restricted);
  expect(await a.lists()).toEqual(sample);
  const next = await startConnection({ label: 'Decline' });
  await denyConnection({ id: next.id });
  expect((await pollConnection(next.token)).status).toBe('denied');
  await logout(b.cookie);
}

function sourceInfo(token: string) {
  return GET(
    new Request('http://localhost/api/agent/source-info', {
      headers: { Authorization: 'Bearer ' + token },
    }),
    { params: Promise.resolve({ operation: 'source-info' }) },
  );
}

async function checkHistoryBudget(token: string) {
  const sql = connection();
  const { namespace, clientLimit } = PUBLIC_DEMO_MUTATION_BUDGET;
  const history = (operation: string, credential = token) => {
    const request = new Request('http://localhost/api/agent/' + operation, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + credential, 'Content-Type': 'application/json' },
      body: '{}',
    });
    return POST(request, { params: Promise.resolve({ operation }) });
  };
  expect((await history('history-discover')).status).toBe(200);
  await sql`update host.request_budgets set count=${clientLimit}
    where namespace=${namespace} and key<>'global'`;
  expect((await sourceInfo(token)).status).toBe(429);
  for (const operation of [
    'history-discover',
    'history-summary',
    'history-records',
    'history-context',
    'activity-samples',
    'race-import',
  ]) {
    expect((await history(operation, 'X'.repeat(43))).status).toBe(401);
    const response = await history(operation);
    if (['activity-samples', 'race-import'].includes(operation)) {
      expect(response.status).toBe(403);
      continue;
    }
    expect(response.status).toBe(429);
    expect(response.headers.has('Retry-After')).toBe(true);
  }
  expect(
    await sql`select count from host.request_budgets where namespace=${namespace} and key='global'`,
  ).toEqual([{ count: 1 }]);
}

async function checkAgentSessionLimits(today: string) {
  const a = await demoBrowser(),
    b = await demoBrowser();
  const sample = await a.lists();
  const connect = async (visitor: typeof a) => {
    const { token, grant } = await pairAgent({ label: 'Demo assistant' }, visitor.owner);
    return { token, grantId: grant.id };
  };
  const first = await connect(a),
    second = await connect(a),
    other = await connect(b);
  await withFullAgentStorage(first.grantId, 'visitor', async () => {
    await expect(contextForToken(second.token)).rejects.toMatchObject({
      status: 429,
      code: 'public_demo_limit',
    });
    await contextForToken(other.token);
  });
  await checkHistoryBudget(second.token);
  const { contextDigest } = await contextForToken(second.token);
  const { id, digest } = await submitProposal(second.token, {
    contextDigest,
    summary: 'Pending at expiry',
    idempotencyKey: randomUUID(),
    commands: [{ action: 'plan.create', values: { title: 'Pending at expiry', startDate: today } }],
  });
  expect((await reviewProposal({ id, digest }, a.owner)).applicability).toBe('ready');
  // Leave the expired session in place, as it is until the next demo sign-in.
  const sql = connection();
  const expired = await sql`update host.sessions set expires_at=now()-interval '1 second'
    where token_hash=${a.owner.demoSessionHash!} returning token_hash`;
  expect(expired).toHaveLength(1);
  expect((await sourceInfo(second.token)).status).toBe(401);
  await expect(contextForToken(second.token)).rejects.toMatchObject({
    status: 401,
    code: 'invalid_grant',
  });
  expect(await a.lists()).toEqual(sample);
  await expect(
    applyProposal({ id, digest, idempotencyKey: randomUUID() }, a.owner),
  ).rejects.toMatchObject({ status: 403, code: 'public_demo_restricted' });
  await logout(b.cookie);
}

async function checkSessionCap() {
  const sql = connection();
  const hashes = Array.from({ length: PUBLIC_DEMO_MAX_SESSIONS }, () => digest(randomUUID()));
  await sql`insert into host.sessions(token_hash, expires_at)
    select hash, now() + n * interval '1 minute'
    from unnest(${hashes}::text[]) with ordinality as sessions(hash,n)`;
  const token = await login(PUBLIC_DEMO_PASSWORD);
  const rows = await sql<{ token_hash: string }[]>`select token_hash from host.sessions`;
  expect(rows).toHaveLength(PUBLIC_DEMO_MAX_SESSIONS);
  expect(new Set(rows.map((row) => row.token_hash))).toEqual(
    new Set([...hashes.slice(1), digest(token)]),
  );
  await sql`update host.request_budgets set count=${PUBLIC_DEMO_LOGIN_BUDGET.totalLimit}
    where namespace=${PUBLIC_DEMO_LOGIN_BUDGET.namespace} and key='global'`;
  await expect(login(PUBLIC_DEMO_PASSWORD, 'another-client')).rejects.toMatchObject({
    status: 429,
    message: expect.stringContaining('Public demo sign-ins are temporarily limited'),
    retryAfterSeconds: expect.any(Number),
  });
  expect(await findActiveSession(token)).toMatchObject({ persistent: false });
  return token;
}

async function storedWorkspaceUsage() {
  const [usage] = await connection()<{ bytes: number; count: number }[]>`
    select sum(octet_length(data::text))::int as bytes, count(*) filter (where kind <> 'profile')::int as count
    from (select kind,data from training.records union all select kind,data from athlete.records) workspace`;
  return usage;
}

async function checkRetainedByteLimitOnUndo() {
  const sql = connection();
  const id = randomUUID();
  const largeBody = 'é'.repeat(8000);
  const note = {
    title: 'Byte budget fixture',
    schedule: { kind: 'independent', date: '2026-04-01' },
  };
  const submit = (commands: unknown[]) => mutate({ idempotencyKey: randomUUID(), commands });
  await submit([{ action: 'note.create', values: { ...note, id, body: largeBody } }]);
  const edit = await submit([
    { action: 'note.update', id, expectedRevision: 1, values: { body: 'x' } },
  ]);

  const createSmall = (id: string) =>
    submit([{ action: 'note.create', values: { ...note, id, body: 'x' } }]);
  const removeId = randomUUID(),
    filler = randomUUID();
  await createSmall(removeId);
  const created = await createSmall(randomUUID());
  await createSmall(filler);
  const usage = await storedWorkspaceUsage();
  const [{ overhead }] = await sql<{ overhead: number }[]>`
    select octet_length(data::text) - 1 as overhead from training.records where id=${id}`;
  const rows = 64;
  expect(usage.count + rows).toBeLessThan(PUBLIC_DEMO_MAX_ENTITIES);
  const chars = Math.floor(
    ((PUBLIC_DEMO_MAX_WORKSPACE_BYTES - usage.bytes - 1024) / rows - overhead) / 2,
  );
  const body = 'é'.repeat(chars);
  expect(body.length).toBeLessThan(20000);
  for (let offset = 0; offset < rows; offset += 16) {
    const ids = Array.from({ length: 16 }, () => randomUUID());
    await submit(ids.map((id) => ({ action: 'note.create', values: { ...note, id, body } })));
    await submit(ids.map((id) => ({ action: 'note.delete', id, expectedRevision: 1 })));
  }
  // Fill the last bytes exactly. Deleting or undoing creation retains the payload unchanged.
  const remaining = PUBLIC_DEMO_MAX_WORKSPACE_BYTES - (await storedWorkspaceUsage()).bytes;
  expect(remaining).toBeGreaterThan(0);
  await submit([
    {
      action: 'note.update',
      id: filler,
      expectedRevision: 1,
      values: { body: 'x'.repeat(1 + remaining) },
    },
  ]);
  expect((await storedWorkspaceUsage()).bytes).toBe(PUBLIC_DEMO_MAX_WORKSPACE_BYTES);
  await submit([{ action: 'note.delete', id: removeId, expectedRevision: 1 }]);
  await undoChange({ id: created.id, idempotencyKey: randomUUID() });
  expect((await storedWorkspaceUsage()).bytes).toBe(PUBLIC_DEMO_MAX_WORKSPACE_BYTES);
  await expect(undoChange({ id: edit.id, idempotencyKey: randomUUID() })).rejects.toMatchObject({
    code: 'public_demo_limit',
  });
  await expect(
    submit([{ action: 'note.update', id, expectedRevision: 2, values: { body: largeBody } }]),
  ).rejects.toMatchObject({ code: 'public_demo_limit' });
  expect(
    await sql`select data->>'body' as body, revision from training.records where id=${id}`,
  ).toEqual([{ body: 'x', revision: 2 }]);
  expect(await sql`select undone_at from host.changes where id=${edit.id!}`).toEqual([
    { undone_at: null },
  ]);
}

async function checkRetainedRecordLimit() {
  const available = PUBLIC_DEMO_MAX_ENTITIES - (await storedWorkspaceUsage()).count;
  const create = (id: string) => ({
    action: 'note.create',
    values: {
      id,
      title: 'Temporary note',
      body: 'Synthetic note',
      schedule: { kind: 'independent', date: '2026-04-01' },
    },
  });
  const sql = connection();
  const deletedCount = async () =>
    (
      await sql`select count(*)::int as count from training.records where kind='note' and deleted`
    )[0]!.count;
  const initial = await deletedCount();
  // Fill the remaining budget in small create/delete batches, leaving the active workspace unchanged.
  for (let used = 0; used < available; used += 50) {
    const ids = Array.from({ length: Math.min(50, available - used) }, () => randomUUID());
    await mutate({ idempotencyKey: randomUUID(), commands: ids.map(create) });
    await mutate({
      idempotencyKey: randomUUID(),
      commands: ids.map((id) => ({ action: 'note.delete', id, expectedRevision: 1 })),
    });
  }
  expect(await deletedCount()).toBe(initial + available);
  const rejectedId = randomUUID();
  await expect(
    mutate({ idempotencyKey: randomUUID(), commands: [create(rejectedId)] }),
  ).rejects.toMatchObject({ code: 'public_demo_limit' });
  expect(await sql`select id from training.records where id=${rejectedId}`).toHaveLength(0);
  expect(await deletedCount()).toBe(initial + available);
}

it('rebuilds the enriched public demo and invalidates the previous visitor session', async () => {
  const source = new URL(isolatedDatabaseUrl());
  const admin = postgres(source.href, { max: 1 });
  const name = 'demo_' + randomUUID().replaceAll('-', '') + '_test';
  try {
    await admin`create database ${admin.identifier(name)}`;
    source.pathname = '/' + name;
    vi.stubEnv('DATABASE_URL', source.href);
    vi.stubEnv('ATHLETE_PANEL_PUBLIC_DEMO', 'true');
    vi.stubEnv('ENCRYPTION_KEY', Buffer.alloc(32, 7).toString('base64'));
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ATHLETE_PANEL_DEMO: 'true',
      ATHLETE_PANEL_PUBLIC_DEMO: 'true',
      DEMO_DATABASE_RESET_CONFIRM: 'reset-public-demo',
    };
    delete env.ADMIN_DATABASE_URL;
    delete env.APP_DATABASE_PASSWORD;
    const run = (script: string) =>
      promisify(execFile)(process.execPath, ['--import', 'tsx', 'scripts/' + script + '.ts'], {
        env,
      });
    const refresh = async () => {
      await closeDatabase();
      await run('reset-demo-db');
      await run('migrate');
      await run('seed-demo');
    };
    await refresh();

    expect(await livePlugins()).toEqual({
      'printable-training-week': false,
      'cycling-zwo-export': true,
      'trainer-control': true,
    });
    const state = await assertEnrichedPublicDemo();

    const today = state.health
      .map((h) => h.localDate)
      .sort()
      .at(-1)!;
    await checkDemoAgents(today);
    await checkAgentSessionLimits(today);
    const token = await checkSessionCap();
    const fixtures = () =>
      connection()`select id, data->>'title' as title from training.records where kind='workout' and not deleted order by id`;
    const before = await fixtures();
    await setPluginActivation({ id: 'cycling-zwo-export', enabled: false });
    await setPluginActivation({ id: 'printable-training-week', enabled: true });
    const editable = state.workouts.find((w) => w.title === 'Easy miles' && !w.completion)!;
    await mutate({
      idempotencyKey: randomUUID(),
      commands: [
        {
          action: 'workout.update',
          id: editable.id,
          expectedRevision: editable.revision,
          values: { title: 'Visitor edit' },
        },
      ],
    });
    await connection()`create schema "visitor.sentinel"`;
    expect(await findActiveSession(token)).toMatchObject({ persistent: false });

    await checkRetainedByteLimitOnUndo();
    const owner = { actor: 'owner' as const, demoSessionHash: demoSessionHash(token) };
    const agent = await pairAgent({ label: 'Demo reset' }, owner);
    const { contextDigest } = await contextForToken(agent.token);
    const proposal = await submitProposal(agent.token, {
      contextDigest,
      summary: 'Over the demo budget',
      idempotencyKey: randomUUID(),
      commands: [
        { action: 'plan.create', values: { title: 'Over the demo budget', startDate: today } },
      ],
    });
    await expect(
      applyProposal(
        { id: proposal.id, digest: proposal.digest, idempotencyKey: randomUUID() },
        owner,
      ),
    ).rejects.toMatchObject({ code: 'public_demo_limit' });
    expect((await proposalDetails({ id: proposal.id }, owner)).status).toBe('pending');
    expect((await storedWorkspaceUsage()).bytes).toBe(PUBLIC_DEMO_MAX_WORKSPACE_BYTES);
    await refresh();
    await expect(contextForToken(agent.token)).rejects.toMatchObject({ code: 'invalid_grant' });
    expect(await livePlugins()).toEqual({
      'printable-training-week': false,
      'cycling-zwo-export': true,
      'trainer-control': true,
    });
    const after = await fixtures();
    expect(after.length).toBeGreaterThan(0);
    expect(after).toHaveLength(before.length);
    expect(after.some((row) => row.title === 'Visitor edit')).toBe(false);
    expect(
      await connection()`select 1 from pg_namespace where nspname='visitor.sentinel'`,
    ).toHaveLength(0);
    expect(await findActiveSession(token)).toBeNull();
    expect(await findActiveSession(await login(PUBLIC_DEMO_PASSWORD))).toMatchObject({
      persistent: false,
    });

    await checkRetainedRecordLimit();

    // Local non-public demo seeding keeps optional live plugins disabled and E2E baseline intact.
    await closeDatabase();
    await run('reset-demo-db');
    await run('migrate');
    const localEnv = { ...env };
    delete localEnv.ATHLETE_PANEL_PUBLIC_DEMO;
    await promisify(execFile)(process.execPath, ['--import', 'tsx', 'scripts/seed-demo.ts'], {
      env: localEnv,
    });
    expect(await livePlugins()).toEqual({
      'printable-training-week': false,
      'cycling-zwo-export': false,
      'trainer-control': false,
    });
    expect((await readOnboarding()).status).toBe('completed');
    const localState = await loadWorkspace();
    expect(localState.workouts.every((w) => w.completion === null)).toBe(true);
    expect(localState.events.some((event) => event.title === 'Autumn 10 km')).toBe(true);
    expect(localState.periods).toHaveLength(0);
  } finally {
    await closeDatabase();
    vi.unstubAllEnvs();
    await admin`drop database if exists ${admin.identifier(name)} with (force)`;
    await admin.end();
  }
}, 60000);
