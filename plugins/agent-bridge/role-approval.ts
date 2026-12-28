import { randomUUID } from 'node:crypto';
import {
  agentAccessSchema,
  assistantAccess,
  recommendedPermissions,
  historicalScope,
  planningScope,
  roleScopeSchema,
  roleConfirmationSchema,
  roleReviewInputSchema,
  roleSwitchSchema,
  rolePreviewSchema,
  type RoleScope,
  type RoleReviewInput,
  type GrantScope,
} from '@athlete-panel/contracts';
import { canonical, digest } from '../../packages/host/src/crypto';
import { transaction, readTransaction, type Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import { isPublicDemo } from '../../packages/host/src/public-demo';
import type { OperationContext } from '../../packages/plugin-sdk/src';
import { loadProfile } from '../../instance/services';
import { todayInTimeZone } from '../training/public/shared';
import { validateSelection } from './proposal-files';
import { approvedGrant, isRoleGrant, recordDecision } from './role-policy';
import { lockConnection, renewalOffer } from './renewal';
import {
  assertUpcomingRaces,
  assertInjuryPeriod,
  publicStatus,
  validateMatchGrant,
  type ConnectionRow,
} from './connections';

const categories: RoleScope['history']['categories'] = [
  'activities',
  'health',
  'training',
  'context',
];

function selection(
  choice: RoleReviewInput,
  today: string,
  decisionId: string,
  previous?: GrantScope,
): RoleScope {
  const h = previous && historicalScope(previous),
    p = previous && planningScope(previous);
  const pair = choice.kind === 'pair' ? choice : undefined;
  const full = choice.role === 'Full coaching';
  const rolling = !!p?.workoutDates && !!h;
  const approvedOn = rolling ? h.to : today;
  const history: RoleScope['history'] = {
    from: h?.from ?? null,
    to: h?.to ?? today,
    categories: h?.categories.length ? h.categories : categories,
    weekStartsOn: h?.weekStartsOn ?? pair?.weekStartsOn ?? 1,
  };
  const saved: RoleScope = {
    version: 3,
    terms: choice.terms,
    decisionId,
    role: choice.role,
    approvedOn,
    history,
    planning:
      choice.role === 'Analyse'
        ? null
        : {
            from: p?.from ?? today,
            to: p?.to ?? null,
            ...(full &&
              (pair || rolling) && {
                workoutDates: p?.workoutDates ?? pair?.workoutDates ?? { from: null, to: null },
              }),
          },
  };
  if (full) {
    const first = history.to.slice(0, 4) + '-01-01';
    const race = h?.raceHistory;
    const previousIds = h?.raceMatching?.raceIds;
    saved.files = p?.workoutFiles?.shared.length ? p.workoutFiles.shared : (pair?.files ?? 'all');
    if (history.categories.includes('activities'))
      saved.recordings = h?.activityComparisons?.recordings ?? pair?.recordings ?? 'all';
    saved.races = p?.raceIds ?? pair?.races;
    if (previousIds) saved.matchingRaceIds = previousIds;
    saved.pastRaces =
      pair?.pastRaces ??
      (race
        ? {
            from: race.from,
            to: race.to,
            raceIds: race.raceIds,
            ...(race.managePastRaces && { creation: race.managePastRaces }),
          }
        : {
            from:
              previousIds && previousIds !== 'all'
                ? (history.from ?? '0001-01-01')
                : history.from && history.from > first
                  ? history.from
                  : first,
            to: history.to,
            raceIds: previousIds ?? 'all',
          });
    const injuries = p?.injuryManagement ?? pair?.injuries;
    if (injuries) saved.injuries = { from: injuries.from, to: injuries.to };
  }
  return roleScopeSchema.parse(JSON.parse(JSON.stringify(saved)));
}

async function resolve(
  tx: Transaction,
  choice: RoleReviewInput,
  today: string,
  decisionId: string,
  previous?: GrantScope,
) {
  const saved = selection(choice, today, decisionId, previous);
  const demo = isPublicDemo();
  const rights = recommendedPermissions(choice.role, true, false, false);
  const access = demo
    ? agentAccessSchema.parse(
        assistantAccess({
          profile: choice.role,
          rights,
          history: { from: null, to: today },
          categories,
          weekStartsOn: saved.history.weekStartsOn,
          planning: { from: today, to: null },
          today,
        }),
      )
    : agentAccessSchema.parse(await approvedGrant(tx, saved));
  await validateMatchGrant(access, tx, previous ? saved.approvedOn : undefined);
  await validateSelection(tx, access.planning);
  await assertInjuryPeriod(access.planning, tx);
  if (access.planning?.raceIds) await assertUpcomingRaces(access.planning.raceIds, tx);
  return { saved, access };
}
function preview(choice: RoleReviewInput, access: GrantScope, expiresAt: string, binding: unknown) {
  const review = digest(canonical({ choice, access, expiresAt, binding }));
  return rolePreviewSchema.parse({ role: choice.role, access, expiresAt, review });
}
function confirm(review: string, expected: string) {
  assert(
    review === expected,
    'stale_grant',
    'Access changed. Review the current role, limits and expiry again.',
    409,
  );
}

async function pairing(
  tx: Transaction,
  choice: Extract<RoleReviewInput, { kind: 'pair' }>,
  context?: OperationContext,
  confirmation?: { code: string; review: string },
) {
  const demo = isPublicDemo(),
    session = demo ? context?.demoSessionHash : undefined;
  assert(!demo || session, 'unauthorized', 'Sign in to the demo first.', 401);
  const [row] = await tx<
    ConnectionRow[]
  >`select * from agent_bridge.connections where id=${choice.id} ${confirmation ? tx`for update` : tx``}`;
  assert(
    row && row.expires_at.getTime() > Date.now(),
    'connection_expired',
    'Request expired. Connect again.',
    410,
  );
  assert(
    !row.requested_log,
    'upgrade_required',
    'Update the agent and connect again using Full coaching.',
    410,
  );
  assert(
    row.status === 'pending',
    'connection_unavailable',
    'This request is no longer pending.',
    409,
  );
  if (confirmation)
    assert(
      confirmation.code === row.code,
      'code_mismatch',
      'The connection code does not match.',
      409,
    );
  const reviewed = Date.parse(choice.reviewedAt);
  assert(
    reviewed >= row.created_at.getTime() && reviewed <= Date.now(),
    'stale_grant',
    'Refresh the connection request.',
    409,
  );
  const today = todayInTimeZone((await loadProfile(tx))?.timezone);
  const { saved, access } = await resolve(tx, choice, today, row.id);
  const hours = demo ? 1 : choice.expiresInHours;
  const expiresAt = new Date(reviewed + hours * 3600000).toISOString();
  const result = preview(choice, access, expiresAt, {
    saved,
    code: row.code,
    credential: row.token_hash,
    session,
  });
  if (confirmation) confirm(confirmation.review, result.review);
  return { result, row, saved, session, hours };
}

async function conversion(tx: Transaction, choice: Extract<RoleReviewInput, { kind: 'switch' }>) {
  assert(!isPublicDemo(), 'forbidden', 'Demo connections cannot change roles.', 403);
  const row = await lockConnection(tx, choice.id);
  const offer = renewalOffer(row);
  assert(
    row.pairing && offer && offer.review === choice.renewal && !isRoleGrant(row.scope),
    'stale_grant',
    'This connection is no longer eligible to switch. Refresh Connected agents.',
    409,
  );
  const today = todayInTimeZone((await loadProfile(tx))?.timezone);
  const previous = await approvedGrant(tx, row.scope);
  const { access, saved } = await resolve(tx, choice, today, row.pairing, previous);
  return {
    saved,
    result: preview(choice, access, offer.expiresAt, { saved, previous, renewal: offer.review }),
  };
}
export async function previewRole(body: unknown, context?: OperationContext) {
  const choice = roleReviewInputSchema.parse(body);
  if (choice.kind === 'pair')
    return readTransaction(async (tx) => (await pairing(tx, choice, context)).result);
  return transaction(async (tx) => (await conversion(tx, choice)).result);
}
export async function approveConnection(body: unknown, context?: OperationContext) {
  const { choice, code, review } = roleConfirmationSchema.parse(body);
  return transaction(async (tx) => {
    const { result, row, saved, session, hours } = await pairing(tx, choice, context, {
      code,
      review,
    });
    const approval = {
      id: choice.id,
      code,
      label: choice.label,
      expiresInHours: hours,
      choice,
      review,
      ...(session && { demoSessionHash: session }),
    };
    const id = randomUUID();
    await tx`insert into host.grants(id,token_hash,label,scope,expires_at) values(${id},${row.token_hash},${choice.label},${tx.json(session ? result.access : saved)},${result.expiresAt})`;
    if (!session) await recordDecision(tx, id, saved, 'pairing');
    const changed =
      await tx`update agent_bridge.connections set status='approved',grant_id=${id},approval=${tx.json(approval)} where id=${row.id} and expires_at>clock_timestamp() and status='pending'`;
    assert(changed.count === 1, 'connection_expired', 'Request expired. Connect again.', 410);
    return {
      ...(await publicStatus({ ...row, status: 'approved', grant_id: id }, tx)),
      role: choice.role,
    };
  });
}
export async function switchRole(body: unknown) {
  const { choice, review } = roleSwitchSchema.parse(body);
  return transaction(async (tx) => {
    const { saved, result } = await conversion(tx, choice);
    confirm(review, result.review);
    const changed =
      await tx`update host.grants set scope=${tx.json(saved)},expires_at=${result.expiresAt} where id=${choice.id} and not revoked and expires_at>clock_timestamp()`;
    assert(changed.count === 1, 'invalid_grant', 'This connection is no longer active.', 403);
    await recordDecision(tx, choice.id, saved, 'switch');
    return { ok: true };
  });
}
