import { effectiveGrant } from './workout-dates';
import { type EntityChange, type PastRaceDraft, type GrantScope } from '@athlete-panel/contracts';
import { matchingIdentity } from '../../instance/race-context';
import { canonical } from '../../packages/host/src/crypto';
import type { Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import { isPublicDemo } from '../../packages/host/src/public-demo';
import { currentImport, importDetails } from './import-instructions';
import { evaluateProposal } from './proposal-review';
import {
  activeRaceGrant,
  raceFilter,
  raceRows,
  raceTargets,
  type RaceRow,
} from './race-proposal-rows';
import { coversCollision, visibleRaceTargets } from './race-proposals';
import type { RevisionColumns } from './revisions';

function affected(changes: EntityChange[], commands: unknown[]) {
  return raceTargets(
    changes.map(({ entity, after, before }) => {
      const value = after ?? before;
      if (value && 'pastRace' in value && value.pastRace)
        return { entity, raceId: value.id, draftRef: value.pastRace.draftRef };
      return { entity, raceId: value && 'eventId' in value ? value.eventId : undefined };
    }),
    commands,
  );
}

type PriorPlan = NonNullable<RaceRow['changes'][number]['priorPlan']>;

// A generated ID varies on every simulation. Only the immutable before image
// tells us which station and gear references point at existing items.
function planIntent(values: unknown, prior?: PriorPlan) {
  const plan: Record<string, unknown> = { ...(values as object), id: undefined };
  for (const field of ['stations', 'gear'] as const) {
    const items = plan[field];
    if (Array.isArray(items)) {
      const known = new Set(prior?.[field]);
      plan[field] = items.map(({ id, ...item }) => (known.has(id) ? { ...item, id } : item));
    }
  }
  return plan;
}

function priorPlans(changes: EntityChange[]): PriorPlan[] {
  return changes.flatMap(({ entity, before }) =>
    entity === 'racePlan' && before && 'stations' in before && 'gear' in before
      ? [
          {
            id: before.id,
            stations: before.stations.map((item) => item.id),
            gear: before.gear.map((item) => item.id),
          },
        ]
      : [],
  );
}

// Compare intentions without transport, generated IDs or changing evidence revisions.
function intent(commands: unknown[], plans: (PriorPlan | undefined)[]) {
  const batch = importDetails(commands);
  if (batch)
    return canonical(
      batch.rows
        .filter((r) => !r.skip)
        .map(({ raceId, create, link, result }) =>
          canonical({
            raceId,
            create: create ? { ...create, draftRef: undefined } : undefined,
            link,
            result,
          }),
        )
        .sort(),
    );
  const rows = commands
    .map((c) => {
      const { action, raceId, values, route, activityId, operation, suggestedLessons, id } =
        c as Record<string, unknown>;
      if (action === 'raceLink.set') return { action, raceId, route, activityId, operation };
      if (action === 'raceFeedback.patch') return { action, raceId, values };
      if (action === 'raceResult.patch') return { action, raceId, values, suggestedLessons };
      if (typeof action === 'string' && action.startsWith('racePlan.'))
        return {
          action,
          id,
          values: planIntent(
            values,
            plans.find((p) => p?.id === id),
          ),
        };
      if (typeof action === 'string' && action.startsWith('raceScenario.')) {
        return { action, id, values: { ...(values as object), id: undefined } };
      }
    })
    .filter(Boolean);
  return canonical(rows.map(canonical).sort());
}

function draft(commands: unknown[]) {
  const command = commands[0] as { action: string; values: PastRaceDraft } | undefined;
  return command?.action === 'pastRace.create' ? command.values : undefined;
}

function drafts(commands: unknown[]) {
  const single = draft(commands);
  return single
    ? [single]
    : (importDetails(commands)?.rows.flatMap((r) => (r.create && !r.skip ? [r.create] : [])) ?? []);
}
function overlap(targets: ReturnType<typeof affected>, sources: PastRaceDraft[], row: RaceRow) {
  if (
    sources.some((source) => drafts(row.commands).some((prior) => matchingIdentity(source, prior)))
  )
    return true;
  const other = raceTargets(row.changes, row.commands);
  return targets.some((a) =>
    other.some((b) => !!a.raceId && a.raceId === b.raceId && a.kind === b.kind),
  );
}

async function deliberateRevision(
  tx: Transaction,
  row: RaceRow,
  revision: RevisionColumns,
  commands: unknown[],
  equivalent: boolean,
  digest: string,
  grantId: string,
) {
  if (!revision.predecessors.includes(row.id)) return false;
  if (!equivalent) return true;
  const previous = importDetails(row.commands);
  if (previous)
    return !(await currentImport(
      tx,
      await effectiveGrant(tx, row.scope),
      grantId,
      previous,
      row.contextDigest,
    ));
  const creation = draft(commands);
  if (
    creation &&
    canonical({ ...creation, draftRef: undefined }) !==
      canonical({ ...draft(row.commands), draftRef: undefined })
  )
    return true;
  if (
    commands.some((c) =>
      ['raceResult.patch', 'raceFeedback.patch'].includes((c as { action: string }).action),
    ) &&
    canonical(commands) !== canonical(row.commands)
  )
    return true;
  // A new draft reference changes the digest by itself. Verify that the
  // previous immutable instructions actually need fresh review.
  if (digest === row.contextDigest) return false;
  const { review } = await evaluateProposal(tx, row, undefined, { grantId });
  return review.applicability === 'conflict' || review.applicability === 'review-required';
}

async function validateParents(
  tx: Transaction,
  grantId: string,
  access: GrantScope,
  revision: RevisionColumns,
) {
  if (!revision.predecessors.length) return;
  const parents = await raceRows(
    tx,
    tx`p.grant_id=${grantId} and p.id=any(${revision.predecessors}::uuid[]) and ${raceFilter(tx)}`,
  );
  for (const row of parents)
    assert(
      await visibleRaceTargets(tx, row, access),
      'invalid_predecessor',
      'Replace only active proposals submitted through this connection.',
      409,
    );
}

// A batch must not sidestep a previous decision by changing its title,
// row order, reference IDs or transport (bulk vs. the single-purpose CLI).
function equivalentPart(first: unknown[], second: unknown[]) {
  const batch = importDetails(first);
  if (!batch) return false;
  const prior = importDetails(second);
  return batch.rows.some(
    (r) =>
      !r.skip &&
      ((r.create && drafts(second).some((d) => matchingIdentity(r.create!, d))) ||
        (r.raceId &&
          (prior?.rows.some(
            (other) =>
              !other.skip &&
              r.raceId === other.raceId &&
              ((r.link && canonical(other.link) === canonical(r.link)) ||
                (r.result && canonical(other.result?.values) === canonical(r.result.values))),
          ) ||
            second.some((raw) => {
              const cmd = raw as Record<string, unknown>;
              if (cmd.raceId !== r.raceId) return false;
              if (cmd.action === 'raceLink.set' && r.link)
                return r.link.activityId === cmd.activityId && r.link.route === cmd.route;
              return (
                cmd.action === 'raceResult.patch' &&
                !!r.result &&
                canonical(cmd.values) === canonical(r.result.values)
              );
            })))),
  );
}

// Invoked inside the host write transaction, after domain validation and
// idempotency replay. Checking and inserting share the same writer lock.
export async function checkRaceDuplicates(
  tx: Transaction,
  grant: { id: string; scope: unknown },
  input: { retryRejected?: string; contextDigest: string },
  revision: RevisionColumns,
  commands: unknown[],
  changes: EntityChange[],
) {
  const access = await effectiveGrant(tx, grant.scope);
  await validateParents(tx, grant.id, access, revision);
  const targets = affected(changes, commands);
  const sources = drafts(commands);
  const invalidRetry =
    'Only reference the latest rejection of these race instructions. Ask the owner before retrying.';
  if (!targets.length) {
    assert(!input.retryRejected, 'invalid_retry', invalidRetry, 409);
    return false;
  }
  const keys = targets.flatMap((t) => (t.raceId ? [t.raceId] : []));
  const filter = sources.length ? raceFilter(tx) : raceFilter(tx, keys);
  const candidates = await raceRows(
    tx,
    tx`${filter} and (p.grant_id=${grant.id} or (not ${isPublicDemo()} and ${activeRaceGrant(tx)}))
   and (p.status='pending' or (p.grant_id=${grant.id} and p.status='rejected'))`,
  );
  const currentIntent = intent(commands, priorPlans(changes));
  let rejected: RaceRow | undefined;
  for (const row of candidates) {
    if (row.status === 'expired' || !overlap(targets, sources, row)) continue;
    const equivalent =
      (sources.length > 0 && !!draft(commands) && !!draft(row.commands)) ||
      currentIntent ===
        intent(
          row.commands,
          row.changes.map((c) => c.priorPlan),
        );
    const duplicate =
      equivalent ||
      equivalentPart(commands, row.commands) ||
      equivalentPart(row.commands, commands);
    if (row.status === 'rejected') {
      if (
        duplicate &&
        (!rejected || (row.decided ?? row.created) > (rejected.decided ?? rejected.created)) &&
        (await visibleRaceTargets(tx, row, access))
      )
        rejected = row;
      continue;
    }
    if (!duplicate && row.grantId !== grant.id) continue;
    if (!(await coversCollision(tx, row, access))) continue;
    assert(
      await deliberateRevision(
        tx,
        row,
        revision,
        commands,
        equivalent,
        input.contextDigest,
        grant.id,
      ),
      'race_proposal_pending',
      'Check race-proposals or ask the owner to review outstanding race changes. Refresh evidence and use replaces for a deliberate revision.',
      409,
    );
  }
  assert(
    !rejected || input.retryRejected,
    'race_proposal_rejected',
    'Ask the owner before retrying rejected race instructions. Refresh the evidence and include the rejection ID in retryRejected.',
    409,
  );
  assert(input.retryRejected === rejected?.id, 'invalid_retry', invalidRetry, 409);
  return true;
}
