import {
  historicalScope,
  includesAgentDate,
  raceImportCheckSchema,
  raceImportLimits,
  isRouteImport,
  publishedFields,
  type GrantScope,
  type RaceImportRow,
  type RaceProposalTarget,
} from '@athlete-panel/contracts';
import { canonical, digest } from '../../packages/host/src/crypto';
import type { Transaction } from '../../packages/host/src/db';
import { isPublicDemo } from '../../packages/host/src/public-demo';
import { findRaceEvent } from '../training/public/server';
import { checkRaceImport } from '../../instance/race-context';
import { z } from 'zod';
import { currentProposal } from './role-policy';
import { effectiveGrant } from './workout-dates';

export const instructions = raceImportCheckSchema.extend({
  action: z.literal('raceImport.submit'),
  dates: z.array(z.iso.date()).min(1).max(raceImportLimits.rows),
  frozenAt: z.iso.datetime(),
  snapshot: z.string().length(64),
});
export type Instructions = z.infer<typeof instructions>;
export function importDetails(commands: unknown[]) {
  if ((commands[0] as { action?: string })?.action !== 'raceImport.submit') return;
  return instructions.parse(commands[0]);
}
export function simulation(
  grantId: string,
  access: GrantScope,
  rows: RaceImportRow[],
  frozenAt: string,
  submission?: { id: string; original?: string },
) {
  // Undo reserves the old record IDs. Scope every new submission to its
  // server-issued proposal ID, including preview, apply and any replay.
  const seed = digest(canonical({ grantId, rows, proposalId: submission?.id }));
  const original = submission?.original;
  return { grantId, access, seed, frozenAt, owner: original !== undefined, original };
}
export function importCapabilities(access: GrantScope) {
  const h = historicalScope(access);
  const scope = h?.raceHistory;
  if (!h || !scope || isPublicDemo() || ('version' in access && access.planning?.logOnly)) return;
  const { raceIds, from, to } = scope;
  const activities = h.categories.includes('activities');
  const link = activities && !!h.raceMatching?.propose;
  const results = !!scope.raceResults?.structured && !!scope.raceResults.propose;
  return {
    from: h.from ?? null,
    to: h.to,
    history: { from, to, raceIds },
    create: raceIds === 'all' ? (scope.managePastRaces ?? null) : null,
    matching: h.raceMatching?.raceIds ?? null,
    activities,
    link,
    routes: link && !!h.raceMatching?.importRoutes,
    results,
    published: results && !!scope.raceResults?.published,
    status: !!('version' in access && access.raceProposalStatus),
    limits: raceImportLimits,
  };
}
export function importTargets(command: Instructions): RaceProposalTarget[] {
  const out: RaceProposalTarget[] = [];
  for (const { raceId, create, result, link, skip } of command.rows) {
    const identity = create ? { draftRef: create.draftRef } : { raceId };
    if (skip) continue;
    if (create) out.push({ ...identity, kind: 'pastRace' });
    if (link) out.push({ ...identity, kind: 'raceLink' });
    if (result) out.push({ ...identity, kind: 'raceResult' });
  }
  return out;
}

// A parent decision is visible only if the entire submitted set still falls
// inside the grant, even when looking up just one child or one page.
export async function visibleImport(
  tx: Transaction,
  access: GrantScope,
  c: Instructions,
  created?: Record<string, string>,
) {
  const capabilities = importCapabilities(access);
  if (!capabilities) return false;
  const { history, matching } = capabilities;
  const dateAllowed = (date: string) =>
    includesAgentDate(capabilities, date) && includesAgentDate(history, date);
  for (const [i, row] of c.rows.entries()) {
    if (!dateAllowed(c.dates[i]!)) return false;
    const { create, link, result } = row;
    const raceId = row.raceId ?? created?.[row.ref];
    if (
      create &&
      (!capabilities.create ||
        !includesAgentDate(capabilities.create, create.date) ||
        (create.activityId && !capabilities.activities))
    )
      return false;
    if (
      link &&
      (!capabilities.link ||
        (matching !== 'all' && (!raceId || !matching?.includes(raceId))) ||
        (isRouteImport(link.route) && !capabilities.routes))
    )
      return false;
    if (
      result &&
      (!capabilities.results ||
        (!capabilities.published &&
          (result.source !== 'owner' ||
            Object.keys(result.values).some((k) => Object.hasOwn(publishedFields, k)))))
    )
      return false;
    if (raceId) {
      if (history.raceIds !== 'all' && !history.raceIds.includes(raceId)) return false;
      const event = await findRaceEvent(raceId, tx);
      if (!event || !dateAllowed(event.date)) return false;
      if (create && (!capabilities.create || !includesAgentDate(capabilities.create, event.date)))
        return false;
    }
  }
  return true;
}

export async function currentImport(
  tx: Transaction,
  submitted: unknown,
  grantId: string,
  command: Instructions,
  expected: string,
  proposalId: string,
) {
  try {
    const [grant] =
      await tx`select scope from host.grants where id=${grantId} and not revoked and expires_at>clock_timestamp()`;
    if (!grant || !(await currentProposal(tx, proposalId, grant.scope))) return false;
    const access = await effectiveGrant(tx, grant.scope);
    if (canonical(submitted) !== canonical(access)) return false;
    const { projection } = await checkRaceImport(
      tx,
      command.rows,
      simulation(grantId, access, command.rows, command.frozenAt),
    );
    return projection.contextDigest === expected;
  } catch {
    return false;
  }
}
