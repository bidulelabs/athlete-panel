import { effectiveGrant } from './workout-dates';
import {
  historicalScope,
  includesAgentDate,
  planningScope,
  proposalExpiresAt,
  raceProposalsPageSchema,
  raceProposalsQuerySchema,
  type GrantScope,
  type RaceProposalHint,
  type RaceProposalStatus,
  type RaceProposalsQuery,
  type RaceProposalTarget,
} from '@athlete-panel/contracts';
import { visibleImport, importDetails, currentImport } from './import-instructions';
import { canonical } from '../../packages/host/src/crypto';
import type { Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import { isPublicDemo } from '../../packages/host/src/public-demo';
import { findRaceEvent } from '../training/public/server';
import { evaluateProposal } from './proposal-review';
import { raceFilter, raceRows, raceTargets, type RaceRow } from './race-proposal-rows';

export function sharesRaceStatus(access: GrantScope) {
  return (
    'version' in access && access.raceProposalStatus && !access.planning?.logOnly && !isPublicDemo()
  );
}

function inHistory(access: GrantScope, date?: string) {
  const h = historicalScope(access);
  return (
    !!h && !!h.raceHistory && includesAgentDate(h, date) && includesAgentDate(h.raceHistory, date)
  );
}

function canReadResult(access: GrantScope, target: RaceProposalTarget) {
  const races = historicalScope(access)?.raceHistory;
  if (
    !races?.read ||
    !target.raceId ||
    (races.raceIds !== 'all' && !races.raceIds.includes(target.raceId))
  )
    return false;
  if (target.kind === 'raceFeedback') return !!races.raceFeedback?.propose;
  if (target.kind === 'pastRace') return !!races.managePastRaces;
  return (
    !!races.raceResults?.propose &&
    !!races.raceResults.structured &&
    (target.kind !== 'raceLessons' || !!races.raceLessons?.propose)
  );
}

function canReadLink(access: GrantScope, row: RaceRow, id: string) {
  const history = historicalScope(access);
  const matching = history?.raceMatching;
  if (!history?.categories.includes('activities') || !matching?.propose) return false;
  if (!history.categories.includes('training') && row.changes.some((c) => c.manual)) return false;
  if (
    !matching.importRoutes &&
    row.commands.some((c) => ['provider', 'tryGarmin'].includes((c as { route: string }).route))
  )
    return false;
  return matching.raceIds === 'all' || matching.raceIds.includes(id);
}

function covers(access: GrantScope, row: RaceRow, target: RaceProposalTarget, date: string) {
  const { raceId, kind } = target;
  if (!raceId) return false;
  if (kind === 'racePlan') {
    const plan = planningScope(access);
    return !!plan?.raceIds?.includes(raceId) && !plan.logOnly && includesAgentDate(plan, date);
  }
  if (kind === 'raceLink') {
    const h = historicalScope(access);
    return !!h && includesAgentDate(h, date) && canReadLink(access, row, raceId);
  }
  return inHistory(access, date) && canReadResult(access, target);
}

function scopeFor(access: GrantScope, kind: RaceProposalTarget['kind']) {
  if (kind === 'racePlan') return planningScope(access);
  const h = historicalScope(access);
  return kind === 'raceLink' ? h?.raceMatching : h?.raceHistory;
}

async function canReadPacingSource(tx: Transaction, row: RaceRow, access: GrantScope) {
  for (const id of row.comparisonIds ?? []) {
    const grant = historicalScope(access)?.raceHistory;
    if (
      !grant?.read ||
      (grant.raceIds !== 'all' && !grant.raceIds.includes(id)) ||
      !inHistory(access, (await findRaceEvent(id, tx))?.date)
    )
      return false;
  }
  if (!row.sourceRaceId) return true;
  const h = historicalScope(access);
  const races = h?.raceHistory;
  if (!h?.categories.includes('activities') || !races?.raceAnalysis?.splits) return false;
  if (races.raceIds !== 'all' && !races.raceIds.includes(row.sourceRaceId)) return false;
  return inHistory(access, (await findRaceEvent(row.sourceRaceId, tx))?.date);
}

function canReadCreation(access: GrantScope, date?: string) {
  const races = historicalScope(access)?.raceHistory;
  return (
    !!races?.managePastRaces &&
    races.raceIds === 'all' &&
    inHistory(access, date) &&
    includesAgentDate(races.managePastRaces, date)
  );
}

// Check every target even on a single-race query. An unapproved creation
// exposes the draft reference only, including after an owner undo.
async function scopedTarget(
  tx: Transaction,
  row: RaceRow,
  access: GrantScope,
  target: RaceProposalTarget,
) {
  const { raceId, kind, draftRef } = target;
  if (!raceId) return;
  const date = row.changes.find((c) => c.raceId === raceId)?.date;
  if (kind === 'pastRace') {
    if (!canReadCreation(access, date)) return;
    if (row.status !== 'applied' || row.undone) return { kind, draftRef };
  }
  if (date && !covers(access, row, target, date)) return;
  const race = await findRaceEvent(raceId, tx);
  return race && covers(access, row, target, race.date) ? target : undefined;
}

export async function visibleRaceTargets(tx: Transaction, row: RaceRow, access: GrantScope) {
  const targets = raceTargets(row.changes, row.commands);
  if (!targets.length) return;
  const command = importDetails(row.commands);
  if (command) {
    const created = row.status === 'applied' && !row.undone ? row.createdRaces : undefined;
    if (
      canonical(row.scope) !== canonical(access) ||
      !(await visibleImport(tx, access, command, created))
    )
      return;
    const decisions = row.status === 'applied' ? row.appliedTargets : targets;
    if (!decisions?.length) return;
    return decisions.map((t) =>
      t.draftRef && created?.[t.draftRef] ? { ...t, raceId: created[t.draftRef] } : t,
    );
  }
  for (const { kind } of targets) {
    const scope = scopeFor(access, kind);
    if (!scope || canonical(row.scope) !== canonical(scope)) return;
  }
  return coveredTargets(tx, row, access, targets);
}

// A collision on the same instructions can span two private grants with
// different date windows. This check grants no read access to that other row.
export async function coversCollision(tx: Transaction, row: RaceRow, access: GrantScope) {
  const command = importDetails(row.commands);
  if (command) return visibleImport(tx, access, command);
  return !!(await coveredTargets(tx, row, access, raceTargets(row.changes, row.commands)));
}

async function coveredTargets(
  tx: Transaction,
  row: RaceRow,
  access: GrantScope,
  targets: RaceProposalTarget[],
) {
  if (!(await canReadPacingSource(tx, row, access))) return;
  const visible: RaceProposalTarget[] = [];
  for (const target of targets) {
    const allowed = await scopedTarget(tx, row, access, target);
    if (!allowed) return;
    visible.push(allowed);
  }
  return visible.length ? visible : undefined;
}

async function project(
  tx: Transaction,
  row: RaceRow,
  targets: RaceProposalTarget[],
  grantId: string,
): Promise<RaceProposalStatus> {
  const status = row.undone ? 'undone' : row.status;
  const expiresAt = proposalExpiresAt(row.created);
  const updatedAt =
    status === 'expired' ? expiresAt : (row.undone ?? row.decided ?? row.created).toISOString();
  const entry = { proposalId: row.id, status, targets, updatedAt, expiresAt };
  if (status !== 'pending')
    return {
      ...entry,
      nextStep: (
        {
          applied: 'readSaved',
          rejected: 'askOwner',
          expired: 'refresh',
          superseded: 'readReplacement',
          undone: 'checkUndo',
        } as const
      )[status],
    };
  const command = importDetails(row.commands);
  if (command) {
    const current = await currentImport(
      tx,
      await effectiveGrant(tx, row.scope),
      grantId,
      command,
      row.contextDigest,
    );
    return {
      ...entry,
      evidence: current ? 'current' : 'stale',
      ownerPath: '/agent?proposal=' + row.id,
      nextStep: current ? 'review' : 'refresh',
    };
  }
  // Reuse the owner's simulator without locking or returning comments, diffs,
  // source facts, provider downloads or messages from protected dependencies.
  const { review } = await evaluateProposal(tx, row, undefined, { grantId });
  const evidence =
    review.applicability === 'ready'
      ? 'current'
      : review.applicability === 'review-required'
        ? 'changed'
        : 'stale';
  return {
    ...entry,
    evidence,
    ownerPath: '/agent?proposal=' + row.id,
    nextStep:
      evidence === 'current' ? 'review' : evidence === 'changed' ? 'reviewChanges' : 'refresh',
  };
}

function matches(targets: RaceProposalTarget[], query: RaceProposalsQuery) {
  return targets.some(
    (t) =>
      (!query.kind || query.kind === t.kind) &&
      (!query.raceId || query.raceId === t.raceId) &&
      (!query.draftRef || query.draftRef === t.draftRef),
  );
}

function pageFilter(tx: Transaction, query: RaceProposalsQuery, grantId: string) {
  const key = query.raceId ?? query.draftRef;
  return tx`p.grant_id=${grantId} and ${raceFilter(tx, key ? [key] : undefined, query.kind)}
   ${query.proposalId ? tx`and p.id=${query.proposalId}` : tx``}`;
}

// Cursor boundaries refer only to visible items. A guessed ID and an excluded
// proposal both give an empty page. Never return an unfiltered count or cursor.
export async function raceProposalPage(
  tx: Transaction,
  access: GrantScope,
  grantId: string,
  body: unknown,
) {
  assert(
    sharesRaceStatus(access),
    'forbidden',
    'Approve race proposal status in Agent workspace.',
    403,
  );
  const query = raceProposalsQuerySchema.parse(body);
  const filter = pageFilter(tx, query, grantId);
  const items: RaceProposalStatus[] = [];
  const limit = query.limit ?? 20;
  let before = query.before;
  if (before) {
    const [cursor] = await raceRows(tx, tx`${filter} and p.id=${before}`);
    const visible = cursor && (await visibleRaceTargets(tx, cursor, access));
    if (!visible || !matches(visible, query)) return { items, nextBefore: null };
  }
  for (;;) {
    const rows = await raceRows(
      tx,
      tx`${filter}
    ${query.status === 'pending' ? tx`and p.status='pending'` : tx``}
    ${before ? tx`and (p.created_at,p.id)<(select created_at,id from host.proposals where id=${before})` : tx``}`,
      50,
    );
    for (const row of rows) {
      if (query.status && (row.undone ? 'undone' : row.status) !== query.status) continue;
      const visible = await visibleRaceTargets(tx, row, access);
      if (!visible || !matches(visible, query)) continue;
      if (items.length === limit)
        return raceProposalsPageSchema.parse({ items, nextBefore: items.at(-1)!.proposalId });
      items.push(await project(tx, row, visible, grantId));
    }
    if (rows.length < 50) break;
    before = rows.at(-1)!.id;
  }
  return raceProposalsPageSchema.parse({ items, nextBefore: null });
}

export async function pendingHints(
  tx: Transaction,
  access: GrantScope,
  grantId: string,
  ids: string[],
) {
  if (!sharesRaceStatus(access) || !ids.length) return;
  const hints = new Map<string, RaceProposalHint[]>(ids.map((id) => [id, []]));
  const rows = await raceRows(
    tx,
    tx`p.grant_id=${grantId} and p.status='pending' and ${raceFilter(tx, ids)}`,
  );
  for (const row of rows) {
    if (row.status !== 'pending') continue;
    const visible = await visibleRaceTargets(tx, row, access);
    if (!visible) continue;
    const { targets, ...entry } = await project(tx, row, visible, grantId);
    for (const { raceId, kind } of targets) if (raceId) hints.get(raceId)?.push({ ...entry, kind });
  }
  return hints;
}

export async function matchingDecisions(tx: Transaction, access: GrantScope, grantId: string) {
  const rows = await raceRows(
    tx,
    tx`p.grant_id=${grantId} and ${raceFilter(tx, undefined, 'raceLink')}`,
    50,
  );
  const decisions = [];
  for (const row of rows)
    if (
      (!importDetails(row.commands) || sharesRaceStatus(access)) &&
      (await visibleRaceTargets(tx, row, access))?.some((t) => t.kind === 'raceLink')
    )
      decisions.push({
        id: row.id,
        status: row.undone ? 'undone' : row.status,
        ownerPath: '/agent?proposal=' + row.id,
      });
  return decisions;
}
