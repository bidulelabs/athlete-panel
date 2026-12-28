import { approvedGrant } from './role-policy';
import {
  historicalScope,
  outcomeEvidenceSchema,
  outcomeQuerySchema,
  outcomeSummarySchema,
  type GrantScope,
  type OutcomeEvidence,
  type OutcomeQuery,
  type TrainingOutcome,
  type WeeklyBasis,
  type proposalSubmissionSchema,
} from '@athlete-panel/contracts';
import type { z } from 'zod';
import { canonical } from '../../packages/host/src/crypto';
import { readSnapshot, type Transaction } from '../../packages/host/src/db';
import { AppError, assert } from '../../packages/host/src/errors';
import { readOutcome, effectiveDate } from '../training/public/server';
import { assertObjectiveAccess, objectiveContext } from './objectives';
import { compare } from './activity-comparison';
import { scopedGrantRead } from './race-access';

export async function requireOutcomes(tx: Transaction, access: GrantScope) {
  const p = await assertObjectiveAccess(tx, access),
    history = historicalScope(access);
  assert(
    p.objectives?.outcomes && history && history.categories.includes('training'),
    'forbidden',
    'Share objective outcomes and training history on a private connection.',
    403,
  );
  return history;
}

// Match only the ten visible decisions that can also appear in coaching history.
// Never update the original proposal, even when the linked evidence has changed.
async function decisionsForOutcome(
  tx: Transaction,
  evidence: OutcomeEvidence,
  current?: GrantScope,
) {
  const rows = await tx`select p.id, p.grant_id, g.scope, coalesce(p.context->'outcomeEvidence',
 p.context#>'{weeklyEvidence,query,outcomeEvidence}') as evidence
 from agent_bridge.coaching_decisions d join host.proposals p on p.id=d.proposal_id
 join host.grants g on g.id=p.grant_id
 join host.changes c on c.id=(p.result->>'id')::uuid
 where p.status='applied' and not d.hidden and c.undone_at is null
 order by p.decided_at desc,p.id desc limit 10`;
  const decisions: NonNullable<TrainingOutcome['priorDecisions']> = [];
  const projections = new Map<string, string>();
  for (const r of rows) {
    if (!r.evidence) continue;
    const prior = outcomeEvidenceSchema.parse(r.evidence);
    if (prior.query.objectiveId !== evidence.query.objectiveId) continue;
    const proposalId = r.id as string;
    if (prior.query.objectiveRevision !== evidence.query.objectiveRevision) {
      decisions.push({ proposalId, reassess: true });
      continue;
    }
    const original = await approvedGrant(tx, r.scope);
    if (current && canonical(historicalScope(current)) !== canonical(historicalScope(original))) {
      // An agent cannot inspect a different connection's sources to explain a mismatch.
      decisions.push({ proposalId, reassess: false, differentCoverage: true });
      continue;
    }
    let basis = evidence.basisDigest;
    if (!current && prior.basisDigest !== basis) {
      // Only the owner can project today's evidence through the original filters.
      // These constrain the owner's read, even after the connection expires.
      const id = r.grant_id as string;
      try {
        basis =
          projections.get(id) ??
          (await resolveOutcome(tx, original, id, prior.query)).result.evidence.basisDigest;
        projections.set(id, basis);
      } catch (error) {
        if (
          !(error instanceof AppError) ||
          !['forbidden', 'out_of_scope', 'stale_objective'].includes(error.code)
        )
          throw error;
        // A previously cited objective or source is no longer available.
        decisions.push({ proposalId, reassess: true });
        continue;
      }
    }
    decisions.push({
      proposalId,
      reassess: prior.basisDigest !== basis,
      ...(basis !== evidence.basisDigest && { differentCoverage: true as const }),
    });
  }
  return decisions;
}
export function outcomeDecisions(body: unknown) {
  const evidence = outcomeEvidenceSchema.parse(body);
  return readSnapshot((tx) => decisionsForOutcome(tx, evidence));
}
async function resolveOutcome(
  tx: Transaction,
  access: GrantScope,
  id: string,
  query: OutcomeQuery,
) {
  const history = await requireOutcomes(tx, access);
  const { state, scope } = await objectiveContext(tx, access, id, false);
  const result = await readOutcome(tx, state, query, {
    ...scope,
    history,
    compare: (refs) => compare(tx, access, id, { attempts: refs }),
  });
  return { result, state };
}
export function outcomeForToken(token: string, body: unknown) {
  const query = outcomeQuerySchema.parse(body);
  return scopedGrantRead(
    token,
    async (tx, access, id) => {
      const { result } = await resolveOutcome(tx, access, id, query);
      if ('version' in access && access.planning?.includeCoachingHistory)
        result.priorDecisions = await decisionsForOutcome(tx, result.evidence, access);
      return result;
    },
    requireOutcomes,
  );
}

type Submission = z.infer<typeof proposalSubmissionSchema>;
export async function replayOutcome(
  tx: Transaction,
  access: GrantScope,
  id: string,
  evidence: OutcomeEvidence,
) {
  const current = await resolveOutcome(tx, access, id, evidence.query);
  const { result } = current;
  assert(
    result.row.evidenceStatus !== 'changed' &&
      result.row.objective.phaseRevision === result.phaseRevision &&
      canonical(evidence) === canonical(result.evidence),
    'stale_outcome',
    'The objective, authorized evidence or follow-up changed. Refresh the outcome.',
    409,
  );
  return current;
}
export async function checkWeeklyOutcome(
  tx: Transaction,
  access: GrantScope,
  id: string,
  evidence: OutcomeEvidence,
  basis: WeeklyBasis['objective'],
) {
  assert(basis, 'invalid_outcome', 'Select the shared objective with its outcome.', 400);
  const { result } = await replayOutcome(tx, access, id, evidence);
  const o = result.row.objective;
  assert(
    basis.phaseId === o.phaseId &&
      basis.phaseRevision === result.phaseRevision &&
      basis.objectiveId === o.id &&
      basis.objectiveRevision === o.revision &&
      basis.reviewFrom === o.reviewFrom &&
      basis.reviewDate === o.reviewDate &&
      basis.sourceRevision ===
        (o.source?.kind === 'benchmark'
          ? o.source.ref.sourceRevision
          : (o.source?.sourceRevision ?? null)),
    'stale_outcome',
    'Refresh the matching phase and review window.',
    409,
  );
  return outcomeSummarySchema.parse(result);
}
export async function prepareOutcome(
  tx: Transaction,
  access: GrantScope,
  id: string,
  input: Submission,
  evidence: OutcomeEvidence,
) {
  const { result, state } = await replayOutcome(tx, access, id, evidence);
  const o = result.row.objective;
  const command = input.commands[0];
  const workouts =
    input.commands.length > 0 &&
    input.commands.every((c) => {
      if (c.action !== 'workout.create' && c.action !== 'workout.update') return false;
      const w =
        c.action === 'workout.create' ? c.values : state.workouts.find((w) => w.id === c.id);
      if (!w || ('completion' in w && w.completion)) return false;
      const date = effectiveDate(w, state.plans);
      const after = effectiveDate(
        c.action === 'workout.update' ? { ...w, ...c.values } : w,
        state.plans,
      );
      return date && date >= result.today && after && after >= result.today;
    });
  const single =
    input.commands.length === 1 &&
    ((command?.action === 'objective.revise' &&
      command.id === o.id &&
      command.phaseId === o.phaseId) ||
      (command?.action === 'period.update' && command.id === o.phaseId) ||
      (command?.action === 'benchmark.schedule' &&
        o.source?.kind === 'benchmark' &&
        command.id === o.source.ref.benchmarkId));
  assert(
    (workouts || single) &&
      !input.weeklyEvidence &&
      !input.comparisonEvidence &&
      !input.activityEvidence &&
      !input.strengthEvidence &&
      !input.splitEvidence &&
      !input.athleteReported &&
      !input.attachments &&
      !input.libraryRevisions &&
      !input.deleteUnusedFileIds &&
      !input.requirements,
    'invalid_outcome_target',
    'Propose pending sessions, a matching retest, or one change to the selected phase or objective.',
    400,
  );
  return outcomeSummarySchema.parse(result);
}
