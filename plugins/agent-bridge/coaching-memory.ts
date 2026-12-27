import {
  agentCoachingHistorySchema,
  coachingHistoryRowSchema,
  planningScope,
  decisionVisibilitySchema,
  type PlanningScope,
} from '@athlete-panel/contracts';
import { scopedGrantRead } from './race-access';
import { canonical, digest } from '../../packages/host/src/crypto';
import { transaction, type Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import type { BoundedContext } from './proposal-validation';

// Filter before LIMIT so hidden or undone entries never crowd out usable history.
async function decisions(tx: Transaction, assistant: boolean) {
  const rows =
    await tx`select d.proposal_id as "proposalId",p.decided_at as "appliedAt",d.decision,d.hidden,c.undone_at is not null as undone,p.context->>'coachingDecisionDigest' as checksum
 from agent_bridge.coaching_decisions d join host.proposals p on p.id=d.proposal_id
 join host.changes c on c.id=(p.result->>'id')::uuid
 where p.status='applied' and p.decided_at is not null
 ${assistant ? tx`and not d.hidden and c.undone_at is null` : tx``}
 order by p.decided_at desc,p.id desc ${assistant ? tx`limit 10` : tx``}`;
  return rows.map((row) => {
    assert(
      row.checksum === digest(canonical(row.decision)),
      'digest_mismatch',
      'The saved coaching decision has changed.',
      409,
    );
    return coachingHistoryRowSchema.parse({
      proposalId: row.proposalId,
      decision: row.decision,
      appliedAt: row.appliedAt.toISOString(),
      hidden: row.hidden,
      undone: row.undone,
    });
  });
}

export function coachingHistory() {
  return transaction((tx) => decisions(tx, false));
}
export function setDecisionVisibility(body: unknown) {
  const { proposalId, hidden } = decisionVisibilitySchema.parse(body);
  return transaction(async (tx) => {
    const rows = await tx`update agent_bridge.coaching_decisions d set hidden=${hidden}
        from host.proposals p
        join host.changes c on c.id=(p.result->>'id')::uuid
        where d.proposal_id=${proposalId} and p.id=d.proposal_id
          and p.status='applied' and c.undone_at is null
        returning d.proposal_id`;
    assert(rows.length === 1, 'not_found', 'This coaching decision is unavailable.', 404);
    return { ok: true };
  });
}

async function sharedDecisions(tx: Transaction) {
  return agentCoachingHistorySchema.parse(
    (await decisions(tx, true)).map(({ proposalId, appliedAt, decision }) => ({
      proposalId,
      appliedAt,
      decision,
    })),
  );
}

export async function sharedDecisionDigest(tx: Transaction) {
  return digest(canonical(await sharedDecisions(tx)));
}

// Advice needs no planning snapshot or digest for submission.
export function coachingHistoryForToken(token: string) {
  return scopedGrantRead(token, (tx, access) => {
    assert(
      planningScope(access)?.includeCoachingHistory,
      'forbidden',
      'Coaching history was not shared.',
      403,
    );
    return sharedDecisions(tx);
  });
}

// Keep only a fingerprint in planning reads and future proposal snapshots.
export async function withMemory(tx: Transaction, scope: PlanningScope, base: BoundedContext) {
  if (!scope.includeCoachingHistory) return { context: base, shared: {} };
  const coachingHistory = await sharedDecisions(tx);
  return {
    context: { ...base, coachingHistoryDigest: digest(canonical(coachingHistory)) },
    shared: { coachingHistory },
  };
}
