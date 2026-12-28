import { isPublicDemo } from '../../packages/host/src/public-demo';
import type { ISql } from 'postgres';
import { PROPOSAL_LIFETIME_MS } from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
import { canonical, digest } from '../../packages/host/src/crypto';
import { assert } from '../../packages/host/src/errors';

// JS dates have millisecond precision. Use elapsed hours across DST and one
// instant per snapshot, including when the page boundary row has expired.
export function unexpired(sql: ISql, writing = false, joined = false) {
  const now = writing ? sql`statement_timestamp()` : sql`now()`;
  const created = joined ? sql`p.created_at` : sql`created_at`;
  return sql`date_trunc('milliseconds', ${created}) + ${PROPOSAL_LIFETIME_MS} * interval '1 millisecond' > ${now}`;
}

// Ending a connection archives pending work without changing its stored decision.
// Demo visitors retain their own drafts for the normal seven-day review period.
export function connectionActive(sql: ISql, joined = true, writing = false) {
  const id = joined ? sql`p.grant_id` : sql`grant_id`;
  const clock = writing ? sql`statement_timestamp()` : sql`now()`;
  return sql`exists(select 1 from host.grants g where g.id=${id} and not g.revoked
   ${isPublicDemo() ? sql`` : sql`and g.expires_at>${clock}`})`;
}
export function pendingAvailable(sql: ISql, writing = false, joined = false) {
  return sql`(${unexpired(sql, writing, joined)} and ${connectionActive(sql, joined, writing)})`;
}
export function proposalDeadline(sql: ISql) {
  const age = sql`date_trunc('milliseconds', p.created_at)+${PROPOSAL_LIFETIME_MS}*interval '1 millisecond'`;
  return isPublicDemo()
    ? age
    : sql`least(${age},(select g.expires_at from host.grants g where g.id=p.grant_id))`;
}

export type RevisionColumns = {
  title: string | null;
  replaces: string[];
  predecessors: string[];
};

// Empty metadata must preserve the original digest byte-for-byte.
export function revisionFields({ title, replaces, predecessors }: RevisionColumns) {
  return {
    ...(title !== null ? { title } : {}),
    ...(replaces.length || predecessors.length ? { replaces, predecessors } : {}),
  };
}

type StoredContent = RevisionColumns & {
  summary: string;
  commands: unknown;
  changes: unknown;
  digest: string;
  context: {
    digest: string;
    workoutFiles?: unknown;
    workoutMatches?: unknown;
    requirements?: unknown;
    activityEvidence?: unknown;
    weeklyEvidence?: unknown;
    fuelingEvidence?: unknown;
    outcomeEvidence?: unknown;
    strengthEvidence?: unknown;
    reviewActions?: unknown;
    athleteReported?: unknown;
    comparisonEvidence?: unknown;
    splitEvidence?: unknown;
    coachingDecisionDigest?: string;
  };
  decision?: unknown;
};

export function verifyContent(row: StoredContent) {
  const { commands, changes, summary, context } = row;
  if (context.coachingDecisionDigest || row.decision)
    assert(
      row.decision && digest(canonical(row.decision)) === context.coachingDecisionDigest,
      'digest_mismatch',
      'The saved coaching decision has changed.',
      409,
    );
  assert(
    digest(
      canonical({
        ...revisionFields(row),
        commands,
        changes,
        summary,
        contextDigest: context.digest,
        requirements: context.requirements,
        activityEvidence: context.activityEvidence,
        weeklyEvidence: context.weeklyEvidence,
        fuelingEvidence: context.fuelingEvidence,
        outcomeEvidence: context.outcomeEvidence,
        strengthEvidence: context.strengthEvidence,
        reviewActions: context.reviewActions,
        athleteReported: context.athleteReported,
        comparisonEvidence: context.comparisonEvidence,
        splitEvidence: context.splitEvidence,
        workoutFiles: context.workoutFiles,
        workoutMatches: context.workoutMatches,
        coachingDecisionDigest: context.coachingDecisionDigest,
      }),
    ) === row.digest,
    'digest_mismatch',
    'The stored proposal no longer matches its immutable digest.',
    409,
  );
}

// Only a new server-assigned ID can link to already stored immutable rows.
// Bind the bounded closure into the digest to prevent retroactive links.
export async function revisionFor(
  tx: Transaction,
  grantId: string,
  input: { title?: string; replaces?: string[] },
): Promise<RevisionColumns> {
  const replaces = input.replaces ?? [];
  const ids = new Set(replaces);
  if (replaces.length) {
    // Verify each parent before inheriting its links. Read at most one
    // proposal body at a time and leave the planning snapshot in PostgreSQL.
    for (const id of replaces) {
      const [parent] = await tx<StoredContent[]>`
        select proposal_title as title, replaces, predecessors, summary, commands, changes, digest,
(select decision from agent_bridge.coaching_decisions where proposal_id=host.proposals.id) as decision,
          jsonb_strip_nulls(jsonb_build_object('digest',context->'digest','requirements',context->'requirements','comparisonEvidence',context->'comparisonEvidence','splitEvidence',context->'splitEvidence','coachingDecisionDigest',context->'coachingDecisionDigest')) ||
          case when context ? 'activityEvidence' then jsonb_build_object('activityEvidence',context->'activityEvidence') else '{}'::jsonb end ||
          case when context ? 'fuelingEvidence' then jsonb_build_object('fuelingEvidence',context->'fuelingEvidence') else '{}'::jsonb end ||
          case when context ? 'outcomeEvidence' then jsonb_build_object('outcomeEvidence',context->'outcomeEvidence') else '{}'::jsonb end ||
          case when context ? 'weeklyEvidence' then jsonb_build_object('weeklyEvidence',context->'weeklyEvidence') else '{}'::jsonb end ||
          case when context ? 'strengthEvidence' then jsonb_build_object('strengthEvidence',context->'strengthEvidence') else '{}'::jsonb end ||
          case when context ? 'reviewActions' then jsonb_build_object('reviewActions',context->'reviewActions') else '{}'::jsonb end ||
          case when context ? 'athleteReported' then jsonb_build_object('athleteReported',context->'athleteReported') else '{}'::jsonb end ||
          case when context ? 'workoutMatches' then jsonb_build_object('workoutMatches',context->'workoutMatches') else '{}'::jsonb end ||
          case when context ? 'workoutFiles' then jsonb_build_object('workoutFiles',context->'workoutFiles') else '{}'::jsonb end as context
        from host.proposals where grant_id=${grantId} and id=${id}
          and status='pending' and ${pendingAvailable(tx, true)}
          and exists(select 1 from agent_bridge.proposal_access a where a.proposal_id=host.proposals.id
            and a.expires_at>clock_timestamp()) for update`;
      assert(
        parent,
        'invalid_predecessor',
        'Replace only active proposals submitted through this connection.',
        409,
      );
      verifyContent(parent);
      for (const prior of parent.predecessors) ids.add(prior);
    }
    assert(
      ids.size <= 100,
      'revision_limit',
      'Start a new proposal after 100 earlier revisions.',
      409,
    );
  }
  return { title: input.title ?? null, replaces, predecessors: [...ids].sort() };
}

export async function supersede(
  tx: Transaction,
  proposal: { id: string; grant_id: string; predecessors: string[] },
) {
  if (!proposal.predecessors.length) return;
  // A previous decision (including expiry) is final. Only still-pending
  // records of this grant can change, under the same lock as the training write.
  await tx`update host.proposals set status='superseded', superseded_by=${proposal.id},decided_at=statement_timestamp()
   where grant_id=${proposal.grant_id} and id=any(${proposal.predecessors}::uuid[])
   and status='pending' and ${pendingAvailable(tx, true)}`;
  await tx`delete from agent_bridge.proposal_files f using host.proposals p
    where p.id=f.proposal_id and p.superseded_by=${proposal.id}`;
}
