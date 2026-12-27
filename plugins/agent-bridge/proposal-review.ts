import { todayInTimeZone } from '../training/public/shared';
import { assertMatchReview, matchIdentity, matchPreview, sealMatchReview } from './workout-matches';
import { previewOwnerWorkoutLinks } from '../training/public/server';
import { checkFuelingSource } from './fueling';
import { replayOutcome } from './outcomes';
import { outcomeEvidenceSchema, outcomeSummarySchema } from '@athlete-panel/contracts';
import { checkConditions } from './effort-conditions';
import { conditionContextSchema } from '@athlete-panel/contracts';
import { checkWeeklySource } from './weekly-proposal';
import { checkObjectiveProposal } from './objectives';
import { objectiveContextSchema } from '@athlete-panel/contracts';
import { checkActivitySource } from './activity-comparison';
import { benchmarkContextSchema } from '@athlete-panel/contracts';
import { checkBenchmark } from './benchmarks';
import { checkComparison } from './comparison-evidence';
import { checkPacingSource, checkPacingTarget } from './split-evidence';
import type { OperationContext } from '../../packages/plugin-sdk/src';
import { visibleGrant } from './demo';
import { plannedWeekChange, markFileChanges } from '../training/public/server';
import { fileEdits, reviewFiles } from './proposal-files';
import { withMemory } from './coaching-memory';
import { readDraftedScenarioOutcomes } from './race-scenario-drafts';
import { splitRaceEffortCommands } from './race-efforts';
import { assertMatchContext } from './race-match-context';
import {
  checkRaceResult,
  checkPastRace,
  checkRaceLinks,
  readRaceEffortOutcomesOrRefuse,
} from '../../instance/race-context';
import { validateZwiftRequirements } from './zwift-requirements';
import { plannedLoadOfProposal } from './proposal-week-load';
import {
  garminRetrieval,
  isRouteImport,
  raceLinkContextSchema,
  raceResultContextSchema,
  pastRaceContextSchema,
  historicalScope,
  planningScope,
  storedAgentProposalCommandsSchema,
  safeResultsUrl,
  entityChangeSchema,
  contextChangeSchema,
  proposalContextSchema,
  proposalReviewRequestSchema,
  proposalReviewSchema,
  proposalExpiresAt,
  type WorkoutMatchChoice,
  type EntityChange,
  type MutationResult,
  type RaceLesson,
  type WorkspaceState,
  type ProposalReview,
} from '../../packages/contracts/src';
import { transaction, type Transaction } from '../../packages/host/src/db';
import { canonical, digest } from '../../packages/host/src/crypto';
import { assert, AppError } from '../../packages/host/src/errors';
import { effectiveGrant, planningWorkspace, windowScope, affectedPlans } from './workout-dates';
import { assertWorkoutEvidence, workoutEvidenceTargets } from './workout-evidence';
import { applyCommands, DomainError } from '../training/public/server';
import {
  boundedContext,
  editsWorkoutFeedback,
  planningRecords,
  assertReadableSources,
  assertBounded,
  withoutEffortAndWeather,
  withoutEmptyGear,
  type BoundedContext,
} from './proposal-validation';

import { checkStrengthSource, requiresLiveStrengthGrant } from './strength-history';
import { hasSportCorrection, logicalReviewActions } from './review-actions';
import { verifyContent, unexpired, type RevisionColumns } from './revisions';
type ProposalRow = RevisionColumns & {
  grant_id: string;
  id: string;
  status: string;
  summary: string;
  digest: string;
  created_at: Date;
  active: boolean;
  commands: unknown;
  changes: unknown;
  decision: unknown;
  context: unknown;
  revoked: boolean;
  grantExpired: boolean;
  scope: unknown;
};
function racesWithChangedLessons(before: RaceLesson[], after: RaceLesson[]) {
  const lessonsOf = (lessons: RaceLesson[], eventId: string) =>
    lessons.filter((lesson) => lesson.eventId === eventId);
  const races = new Map(
    [...before, ...after].map((lesson) => [lesson.eventId, lesson.raceTitle] as const),
  );
  return [...races]
    .filter(
      ([eventId]) => canonical(lessonsOf(before, eventId)) !== canonical(lessonsOf(after, eventId)),
    )
    .map(([eventId, raceTitle]) => ({ eventId, raceTitle }));
}
function contextChanges(
  before: Omit<WorkspaceState, 'racePlans'> & { racePlans: { id: string }[] },
  after: BoundedContext,
): ProposalReview['contextChanges'] {
  const changes: ProposalReview['contextChanges'] = [];
  const compare = (
    entity: EntityChange['entity'],
    previous: { id: string }[],
    current: { id: string }[],
  ) => {
    const old = new Map(previous.map((record) => [record.id, record]));
    const next = new Map(current.map((record) => [record.id, record]));
    for (const id of new Set([...old.keys(), ...next.keys()])) {
      const a = old.get(id) ?? null,
        b = next.get(id) ?? null;
      if (canonical(a) !== canonical(b))
        changes.push(contextChangeSchema.parse({ entity, id, before: a, after: b }));
    }
  };
  compare('profile', before.profile ? [before.profile] : [], after.profile ? [after.profile] : []);
  for (const [key, entity] of [
    ['plans', 'plan'],
    ['workouts', 'workout'],
    ['notes', 'note'],
    ['events', 'event'],
    ['periods', 'period'],
    ['racePlans', 'racePlan'],
    ['raceScenarios', 'raceScenario'],
    ['rehearsals', 'rehearsal'],
    ['injuries', 'injury'],
    ['activities', 'activity'],
    ['health', 'health'],
  ] as const)
    compare(entity, before[key], after[key] ?? []);
  return changes;
}

/** Both owner review and application evaluate the same immutable proposal under the domain lock. */
// Standalone lists remain nonempty. Only cleanup or an owner match request may omit edits.
export function storedProposalCommands(proposal: { commands: unknown; context: unknown }) {
  if (Array.isArray(proposal.commands) && !proposal.commands.length) {
    const context = proposalContextSchema.parse(proposal.context);
    if ('workoutMatches' in context && context.workoutMatches) return [];
    if ('workoutFiles' in context && context.workoutFiles?.deleteUnusedFileIds?.length) return [];
  }
  return storedAgentProposalCommandsSchema.parse(proposal.commands);
}

export async function evaluateProposal(
  tx: Transaction,
  input: {
    id: string;
    digest: string;
    workoutChoices?: WorkoutMatchChoice[];
    workoutReviewProof?: string;
  },
  owner?: OperationContext,
  // Agent status and duplicate checks may use only the shared projection.
  agentReadOnly?: { grantId: string },
) {
  const [proposal] = await tx<
    ProposalRow[]
  >`select p.id,(select decision from agent_bridge.coaching_decisions where proposal_id=p.id) as decision,p.grant_id,${unexpired(tx, true, true)} as active,p.proposal_title as title,p.replaces,p.predecessors,p.status,p.summary,p.digest,p.created_at,p.commands,p.changes,p.context,g.revoked,g.expires_at <= clock_timestamp() as "grantExpired",g.scope from host.proposals p join host.grants g on p.grant_id=g.id where p.id=${input.id}
    ${agentReadOnly ? tx`and p.grant_id=${agentReadOnly.grantId}` : tx`${visibleGrant(tx, tx`p.grant_id`, owner?.demoSessionHash)} for update`}`;
  assert(proposal, 'proposal_unavailable', 'This proposal is missing.', 404);
  assert(
    proposal.digest === input.digest,
    'digest_mismatch',
    'The reviewed proposal does not match this request.',
    409,
  );
  assert(
    (proposal.context as { kind?: string }).kind !== 'raceImport',
    'selection_required',
    'Review this race import and preview the selection first.',
    409,
  );
  assert(
    (proposal.context as { workoutMatches?: unknown }).workoutMatches ||
      (!input.workoutChoices && !input.workoutReviewProof),
    'invalid_selection',
    'This proposal has no Garmin matches.',
    400,
  );
  const review: ProposalReview = {
    id: proposal.id,
    expiresAt: proposalExpiresAt(proposal.created_at),
    applicability: 'ready',
    currentContextDigest: null,
    contextChanges: [],
    conflicts: [],
  };
  const workoutCopies = new Map<string, string>();
  let result: MutationResult | undefined;
  const blocked = (
    state: ProposalReview['applicability'],
    code: string,
    message: string,
    status = 409,
  ) => {
    review.applicability = state;
    review.conflicts.push({ code, message, status });
    return { proposal, result, review, workoutCopies, workoutFiles: undefined };
  };
  if (proposal.status !== 'pending')
    return blocked('unavailable', 'proposal_unavailable', 'This proposal is no longer pending.');
  if (proposal.revoked)
    return blocked('revoked', 'invalid_grant', 'The proposal grant has been revoked.', 403);
  const effectiveAccess = await effectiveGrant(tx, proposal.scope);
  if (proposal.grantExpired && planningScope(effectiveAccess)?.workoutDates)
    return blocked(
      'expired',
      'invalid_grant',
      'Workout access expired. Request a new proposal.',
      403,
    );
  if (!proposal.active)
    return blocked(
      'expired',
      'proposal_expired',
      'This proposal expired after seven days. Request a replacement.',
    );
  const {
    conditions,
    objectives,
    benchmarks,
    trainingCommands: commands,
    raceEffortCommands,
    links,
    results,
    pastRaces,
  } = splitRaceEffortCommands(storedProposalCommands(proposal));
  const correctingSport = hasSportCorrection(commands);
  if (correctingSport && proposal.grantExpired)
    return blocked(
      'expired',
      'invalid_grant',
      'Workout access expired. Request a new proposal.',
      403,
    );
  const changes = entityChangeSchema.array().parse(proposal.changes);
  if (proposal.grantExpired && editsWorkoutFeedback(commands))
    return blocked(
      'expired',
      'invalid_grant',
      'Workout feedback access expired. Request a new proposal.',
      403,
    );
  const citation = (proposal.context as { outcomeEvidence?: unknown }).outcomeEvidence;
  if (citation) {
    if (proposal.grantExpired)
      return blocked('expired', 'invalid_grant', 'Outcome access expired.', 403);
    try {
      const { result: current } = await replayOutcome(
        tx,
        effectiveAccess,
        proposal.grant_id,
        outcomeEvidenceSchema.parse(citation),
      );
      const [live] =
        await tx`select 1 from host.grants where id=${proposal.grant_id} and not revoked and expires_at>clock_timestamp()`;
      assert(live, 'invalid_grant', 'Outcome access expired.', 403);
      review.outcome = outcomeSummarySchema.parse(current);
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      return blocked('conflict', error.code, error.message, error.status);
    }
  }
  if (conditions.length) {
    if (proposal.grantExpired)
      return blocked('expired', 'invalid_grant', 'Condition access expired.', 403);
    const context = conditionContextSchema.parse(proposal.context);
    verifyContent({ ...proposal, context });
    try {
      assert(
        storedProposalCommands(proposal).length === 1,
        'mixed_conditions',
        'Review one report.',
        400,
      );
      const checked = await checkConditions(
        tx,
        effectiveAccess,
        proposal.grant_id,
        conditions[0]!,
        context.digest,
      );
      assert(
        canonical(checked.changes) === canonical(changes),
        'stale_context',
        'Refresh conditions and request a new proposal.',
        409,
      );
      const [live] =
        await tx`select 1 from host.grants where id=${proposal.grant_id} and not revoked and expires_at>clock_timestamp()`;
      assert(live, 'invalid_grant', 'Condition access expired.', 403);
      review.conditions = checked.conditionPreview;
      review.currentContextDigest = digest(canonical({ changes, source: context.digest }));
      return { proposal, result: checked, review, workoutCopies, workoutFiles: undefined };
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      return blocked('conflict', error.code, error.message, error.status);
    }
  }
  if (objectives.length) {
    if (proposal.grantExpired)
      return blocked('expired', 'invalid_grant', 'Objective access expired.', 403);
    const context = objectiveContextSchema.parse(proposal.context);
    verifyContent({ ...proposal, context });
    try {
      assert(
        storedProposalCommands(proposal).length === 1,
        'mixed_objective',
        'Review one objective at a time.',
        400,
      );
      const checked = await checkObjectiveProposal(
        tx,
        effectiveAccess,
        proposal.grant_id,
        objectives[0]!,
        context.digest,
      );
      assert(
        canonical(checked.changes) === canonical(changes),
        'stale_objective',
        'Refresh the objective and its evidence.',
        409,
      );
      const [live] =
        await tx`select 1 from host.grants where id=${proposal.grant_id} and not revoked and expires_at>clock_timestamp()`;
      assert(live, 'invalid_grant', 'Objective access expired.', 403);
      review.objective = checked.objectivePreview;
      review.currentContextDigest = digest(canonical({ changes, source: context.digest }));
      return { proposal, result: checked, review, workoutCopies, workoutFiles: undefined };
    } catch (error) {
      if (!(error instanceof AppError) && !(error instanceof DomainError)) throw error;
      return blocked('conflict', error.code, error.message, error.status);
    }
  }
  if (benchmarks.length) {
    if (proposal.grantExpired)
      return blocked('expired', 'invalid_grant', 'Benchmark access expired.', 403);
    const context = benchmarkContextSchema.parse(proposal.context);
    verifyContent({ ...proposal, context });
    try {
      assert(
        storedProposalCommands(proposal).length === 1,
        'mixed_benchmark',
        'Review one benchmark operation.',
        400,
      );
      const checked = await checkBenchmark(
        tx,
        effectiveAccess,
        proposal.grant_id,
        benchmarks[0]!,
        context.digest,
        context.activityEvidence,
      );
      assert(
        canonical(checked.changes) === canonical(changes),
        'stale_benchmark',
        'The affected records changed. Refresh this proposal.',
        409,
      );
      const [live] =
        await tx`select 1 from host.grants where id=${proposal.grant_id} and not revoked and expires_at>clock_timestamp()`;
      assert(live, 'invalid_grant', 'Benchmark access expired.', 403);
      review.benchmark = checked.benchmarkPreview;
      review.currentContextDigest = digest(
        canonical({ changes, source: context.digest, activityEvidence: context.activityEvidence }),
      );
      return { proposal, result: checked, review, workoutCopies, workoutFiles: undefined };
    } catch (error) {
      if (!(error instanceof AppError) && !(error instanceof DomainError)) throw error;
      return blocked('conflict', error.code, error.message, error.status);
    }
  }
  if (pastRaces.length) {
    if (proposal.grantExpired)
      return blocked(
        'expired',
        'invalid_grant',
        'Past race access expired. Request a new proposal.',
        403,
      );
    const context = pastRaceContextSchema.parse(proposal.context),
      access = effectiveAccess;
    verifyContent({ ...proposal, context });
    assert(
      pastRaces.length === 1 &&
        !commands.length &&
        !links.length &&
        !raceEffortCommands.length &&
        !results.length &&
        canonical(context.scope) === canonical(historicalScope(access)?.raceHistory),
      'out_of_scope',
      'Past race access changed.',
      403,
    );
    try {
      const checked = await checkPastRace(
        tx,
        pastRaces[0]!.values,
        context.digest,
        { access, grantId: proposal.grant_id, ownerReview: !agentReadOnly },
        changes,
      );
      assert(
        canonical(checked.changes) === canonical(changes),
        'proposal_changed',
        'The race entry changed. Review a new draft.',
        409,
      );
      review.currentContextDigest = digest(
        canonical({ proposal: proposal.digest, changes, source: context.digest }),
      );
      review.pastRaceEvidence = checked.evidence;
      return {
        proposal,
        result: agentReadOnly ? undefined : checked,
        review,
        workoutCopies,
        workoutFiles: undefined,
      };
    } catch (error) {
      if (!(error instanceof AppError) && !(error instanceof DomainError)) throw error;
      return blocked('conflict', error.code, error.message, error.status);
    }
  }
  if (results.length) {
    if (proposal.grantExpired)
      return blocked(
        'expired',
        'invalid_grant',
        'Race review access expired. Request a new proposal.',
        403,
      );
    const context = raceResultContextSchema.parse(proposal.context);
    const access = effectiveAccess;
    verifyContent({ ...proposal, context });
    assert(
      results.length === 1 &&
        !links.length &&
        !commands.length &&
        !raceEffortCommands.length &&
        canonical(context.scope) === canonical(historicalScope(access)?.raceHistory),
      'out_of_scope',
      'Race review access changed.',
      403,
    );
    const link = results[0]!.action === 'raceResult.patch' && results[0]!.values.resultsUrl;
    if (link && !safeResultsUrl(link))
      return blocked(
        'conflict',
        'unsafe_result_link',
        'This older proposal contains a private results link. Request a new proposal with a public link without credentials, parameters or fragments.',
      );
    try {
      const checked = await checkRaceResult(
        tx,
        proposal.grant_id,
        access,
        results[0]!,
        context.digest,
        changes,
      );
      assert(
        canonical(checked.changes) === canonical(changes),
        'proposal_changed',
        'The race review or plan changed. Request a new proposal.',
        409,
      );
      if (context.comparisonEvidence)
        await checkComparison(
          tx,
          proposal.grant_id,
          access,
          context.comparisonEvidence,
          results[0]!,
        );
      review.resultWatchSeconds = checked.watchSeconds;
      review.currentContextDigest = digest(
        canonical({ proposal: proposal.digest, changes, watch: checked.watchSeconds }),
      );
      return { proposal, result: checked, review, workoutCopies, workoutFiles: undefined };
    } catch (error) {
      if (!(error instanceof AppError) && !(error instanceof DomainError)) throw error;
      return blocked('conflict', error.code, error.message, error.status);
    }
  }
  if (links.length) {
    if (proposal.grantExpired && links.some((c) => isRouteImport(c.route)))
      return blocked(
        'expired',
        'invalid_grant',
        'Route import access expired. Request a new proposal.',
        403,
      );
    const context = raceLinkContextSchema.parse(proposal.context);
    const access = effectiveAccess;
    verifyContent({ ...proposal, context });
    assert(
      !commands.length &&
        !raceEffortCommands.length &&
        canonical(context.scope) === canonical(historicalScope(access)?.raceMatching),
      'out_of_scope',
      'The stored race proposal no longer matches its grant.',
      403,
    );
    try {
      const checked = await checkRaceLinks(tx, links, access, changes);
      assertMatchContext(proposal.grant_id, checked.rows, context.digest);
      assert(
        canonical(checked.changes) === canonical(changes),
        'proposal_changed',
        'The recording edits differ from the reviewed proposal.',
        409,
      );
      const matches = checked.rows;
      review.garminRetrievals = links.flatMap((link) => {
        const candidate = matches
          .find((m) => m.raceId === link.raceId)
          ?.candidates.find((c) => c.id === link.activityId);
        const action = garminRetrieval(link.route, candidate);
        return action ? [{ raceId: link.raceId, action }] : [];
      });
      review.unmatchedRaces = matches
        .filter((m) => !links.some((l) => l.raceId === m.raceId))
        .map((m) => ({
          title: m.title,
          date: m.date,
          reason: !m.candidates.length
            ? 'No candidates'
            : m.ambiguous
              ? 'Choose manually'
              : 'Skipped',
        }));
      review.currentContextDigest = digest(
        canonical({ changes, unmatched: review.unmatchedRaces, garmin: review.garminRetrievals }),
      );
      return { proposal, result: checked, review, workoutCopies, workoutFiles: undefined };
    } catch (error) {
      if (!(error instanceof AppError) && !(error instanceof DomainError)) throw error;
      return blocked('conflict', error.code, error.message, error.status);
    }
  }
  const context = proposalContextSchema.parse(proposal.context);
  if (
    (correctingSport || ('workoutDates' in context.scope && context.scope.workoutDates)) &&
    canonical(context.scope) !== canonical(planningScope(effectiveAccess))
  )
    return blocked(
      'conflict',
      'out_of_scope',
      correctingSport
        ? 'Workout access changed. Request a new proposal.'
        : 'Workout dates changed. Request a new proposal.',
      403,
    );
  assert(
    canonical(context.scope) === canonical(planningScope(effectiveAccess)),
    'out_of_scope',
    'The stored proposal scope no longer matches its grant.',
    403,
  );
  verifyContent({ ...proposal, context });
  let weeklySource: Awaited<ReturnType<typeof checkWeeklySource>> | undefined;
  let reviewedWeekStart: 0 | 1 | undefined;
  const weekly = 'weeklyEvidence' in context && context.weeklyEvidence;
  if (weekly && proposal.grantExpired)
    return blocked('expired', 'invalid_grant', 'Weekly review access expired.', 403);
  if (proposal.grantExpired && requiresLiveStrengthGrant(context, commands))
    return blocked(
      'expired',
      'invalid_grant',
      'Strength access expired. Request a new proposal.',
      403,
    );
  const workoutFiles = 'workoutFiles' in context ? context.workoutFiles : undefined;
  if (workoutFiles?.libraryRevisions && proposal.grantExpired)
    return blocked(
      'expired',
      'invalid_grant',
      'Library access expired. Request a new proposal.',
      403,
    );
  const workoutWindow = 'snapshot' in context ? context.snapshot.workoutWindow : undefined;
  const accessDigest = digest(canonical(proposal.scope));
  if ('snapshot' in context && workoutWindow && context.snapshot.accessDigest !== accessDigest)
    return blocked(
      'conflict',
      'invalid_grant',
      'The approved access changed. Request a new proposal.',
      403,
    );
  const scope = windowScope(context.scope, workoutWindow, historicalScope(effectiveAccess));
  const before = await planningWorkspace(tx, context.scope, workoutWindow, affectedPlans(commands));
  const { context: current } = await withMemory(tx, scope, {
    ...boundedContext(before, scope, historicalScope(effectiveAccess)),
    ...(workoutWindow && { workoutWindow, accessDigest }),
  });
  if ('workoutMatches' in context && context.workoutMatches) {
    try {
      assert(
        !agentReadOnly &&
          workoutWindow &&
          !proposal.grantExpired &&
          !commands.length &&
          !changes.length &&
          digest(canonical((proposal.context as { snapshot: unknown }).snapshot)) ===
            context.digest,
        'invalid_selection',
        'This match request is unavailable. Request a fresh proposal.',
        409,
      );
      const preview = await matchPreview(tx, {
        access: effectiveAccess,
        context: current,
        today: todayInTimeZone(before.profile?.timezone),
        snapshot: context.snapshot,
        window: workoutWindow,
        requests: context.workoutMatches,
        choices: input.workoutChoices ?? [],
      });
      const evaluated = previewOwnerWorkoutLinks(before, preview.actions);
      const identity = matchIdentity(proposal, preview, before);
      if (input.workoutReviewProof) assertMatchReview(identity, input.workoutReviewProof);
      const proof = input.workoutReviewProof ?? sealMatchReview(identity);
      const [live] =
        await tx`select 1 from host.grants where id=${proposal.grant_id} and not revoked and expires_at>clock_timestamp()`;
      assert(live, 'invalid_grant', 'Workout access expired.', 403);
      review.currentContextDigest = digest(canonical({ identity, proof }));
      review.workoutMatches = { ...preview, ...(preview.ready && { proof }) };
      return { proposal, result: evaluated, review, workoutCopies, workoutFiles: undefined };
    } catch (error) {
      if (!(error instanceof AppError) && !(error instanceof DomainError)) throw error;
      return blocked('conflict', error.code, error.message, error.status);
    }
  }
  review.currentContextDigest = digest(canonical(current));
  let changed = review.currentContextDigest !== context.digest;
  if ('snapshot' in context) {
    assert(
      digest(canonical((proposal.context as { snapshot: unknown }).snapshot)) === context.digest,
      'digest_mismatch',
      'The saved context no longer matches its digest.',
      409,
    );
    review.contextChanges = contextChanges(
      {
        ...context.snapshot,
        ...planningRecords(context.snapshot, !!workoutWindow),
        racePlans: context.snapshot.racePlans.map((racePlan) =>
          withoutEmptyGear(
            'allowRaceScenarios' in scope && scope.allowRaceScenarios
              ? racePlan
              : withoutEffortAndWeather(racePlan),
          ),
        ),
      },
      current,
    );
    const changedLessonRaces = racesWithChangedLessons(
      context.snapshot.raceLessons ?? [],
      'raceLessons' in current ? (current.raceLessons ?? []) : [],
    );
    if (changedLessonRaces.length > 0) review.changedLessonRaces = changedLessonRaces;
    if (context.snapshot.coachingHistoryDigest !== current.coachingHistoryDigest)
      review.coachingHistoryChanged = true;
    changed =
      !!review.coachingHistoryChanged ||
      review.contextChanges.length > 0 ||
      changedLessonRaces.length > 0;
  }
  try {
    if ('snapshot' in context)
      await assertWorkoutEvidence(
        tx,
        effectiveAccess,
        context.snapshot,
        current,
        workoutEvidenceTargets(commands, context.snapshot),
      );
    if ('fuelingEvidence' in context && context.fuelingEvidence) {
      assert(
        !proposal.grantExpired,
        'invalid_grant',
        'Fueling access expired. Request a new proposal.',
        403,
      );
      review.fueling = await checkFuelingSource(
        tx,
        effectiveAccess,
        proposal.grant_id,
        context.fuelingEvidence,
        before,
        commands,
      );
    }
    if (review.outcome)
      assert(
        !review.coachingHistoryChanged,
        'stale_outcome',
        'Coaching history changed. Refresh the outcome.',
        409,
      );
    if (weekly) {
      const source = await checkWeeklySource(tx, effectiveAccess, proposal.grant_id, weekly);
      assert(
        !review.coachingHistoryChanged,
        'stale_weekly_evidence',
        'Shared coaching decisions changed. Refresh the weekly review.',
        409,
      );
      const [live] =
        await tx`select 1 from host.grants where id=${proposal.grant_id} and not revoked and expires_at>clock_timestamp()`;
      assert(live, 'invalid_grant', 'Weekly review access expired.', 403);
      weeklySource = source;
      reviewedWeekStart = source.weekStartsOn;
      review.weeklyBasis = source.basis;
    }
    if ('comparisonEvidence' in context && context.comparisonEvidence) {
      assert(
        !proposal.grantExpired,
        'invalid_grant',
        'Comparison access expired. Request a new review.',
        403,
      );
      const access = effectiveAccess;
      checkPacingTarget(access, context.comparisonEvidence, before, commands);
      await checkComparison(tx, proposal.grant_id, access, context.comparisonEvidence);
    }
    if ('splitEvidence' in context && context.splitEvidence) {
      assert(
        !proposal.grantExpired,
        'invalid_grant',
        'Split access expired. Request a new review.',
        403,
      );
      await checkPacingSource(tx, effectiveAccess, context.splitEvidence, before, commands);
    }
    if ('activityEvidence' in context && context.activityEvidence) {
      assert(
        !proposal.grantExpired,
        'invalid_grant',
        'Comparison access expired. Request a new review.',
        403,
      );
      await checkActivitySource(
        tx,
        effectiveAccess,
        proposal.grant_id,
        context.activityEvidence,
        before,
        commands,
      );
    }
    if ('strengthEvidence' in context && context.strengthEvidence)
      await checkStrengthSource(
        tx,
        effectiveAccess,
        proposal.grant_id,
        context.strengthEvidence,
        before,
        commands,
      );
    assertReadableSources(
      commands,
      before,
      scope,
      'athleteReported' in context && context.athleteReported,
      historicalScope(effectiveAccess),
    );
    result = commands.length
      ? applyCommands(before, commands, {
          workoutCopies,
          actor: 'agent',
          preserveUnreportedEquipment:
            'allowWorkoutLogs' in scope && scope.allowWorkoutLogs === true,
        })
      : { state: before, changes: [] };
    if (weeklySource?.multisport) {
      const { from, to } = weeklySource.planning;
      review.sportImpact = {
        from,
        to,
        evidence: weeklySource.multisport,
        sports: plannedWeekChange(before, result.state, weeklySource.planning).sports,
      };
    }
    markFileChanges(before, result.changes, commands, fileEdits(workoutFiles));
    assertBounded(result.changes, before, result.state, scope, commands);
    if (correctingSport) {
      const expected = logicalReviewActions(commands, result.changes, current);
      assert(
        'reviewActions' in context && canonical(expected) === canonical(context.reviewActions),
        'proposal_changed',
        'The recorded workouts changed.',
        409,
      );
    }
    if (workoutFiles)
      Object.assign(
        review,
        await reviewFiles(
          tx,
          proposal.id,
          scope,
          workoutFiles,
          { changes: result.changes, workoutCopies },
          before,
        ),
      );
    assert(
      canonical(result.changes) === canonical(changes),
      'proposal_changed',
      'The resulting edits differ from the proposed changes.',
      409,
    );
  } catch (error) {
    if (!(error instanceof AppError) && !(error instanceof DomainError)) throw error;
    result = undefined;
    return blocked(
      'conflict',
      error.code,
      `${error.message} Request a replacement proposal.`,
      error.status,
    );
  }
  if ('requirements' in context) {
    try {
      await validateZwiftRequirements(context.requirements, commands, result.state, {
        actor: 'owner',
        sql: tx,
      });
      review.readyForZwift = context.requirements.zwiftWorkoutIds;
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      return blocked('conflict', error.code, error.message, error.status);
    }
  }
  try {
    const raceScenarioOutcomes = await readDraftedScenarioOutcomes(
      result.changes,
      result.state,
      tx,
    );
    if (raceScenarioOutcomes.length > 0) {
      review.raceScenarioOutcomes = raceScenarioOutcomes;
      review.currentContextDigest = digest(canonical({ context: current, raceScenarioOutcomes }));
    }
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    return blocked('conflict', error.code, error.message, error.status);
  }
  try {
    const { outcomes: raceEffortOutcomes, reviewedSources } = await readRaceEffortOutcomesOrRefuse(
      raceEffortCommands,
      effectiveAccess,
      tx,
    );
    if (raceEffortOutcomes.length > 0) {
      review.raceEffortOutcomes = raceEffortOutcomes;
      review.currentContextDigest = digest(
        canonical({ context: current, raceEffortOutcomes, reviewedSources }),
      );
    }
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    return blocked(
      'conflict',
      error.code,
      `${error.message} Request a replacement proposal.`,
      error.status,
    );
  }
  if (changed && !('snapshot' in context))
    return blocked(
      'replacement-required',
      'legacy_context_changed',
      'Context changed, but this older proposal has no saved context to compare. Request a replacement.',
    );
  if (correctingSport) {
    // Bind one owner review to this exact immutable proposal and this live context.
    review.currentContextDigest = digest(
      canonical({ proposal: proposal.digest, current: review.currentContextDigest }),
    );
    const [live] =
      await tx`select 1 from host.grants where id=${proposal.grant_id} and not revoked and expires_at>clock_timestamp()`;
    if (!live)
      return blocked(
        'expired',
        'invalid_grant',
        'Workout access expired. Request a new proposal.',
        403,
      );
  }
  review.applicability = changed ? 'review-required' : 'ready';
  return {
    proposal,
    result,
    review,
    before,
    changes,
    workoutCopies,
    workoutFiles,
    reviewedWeekStart,
  };
}

export async function reviewProposal(
  body: unknown,
  context?: OperationContext,
): Promise<ProposalReview> {
  const { weekStartsOn, ...input } = proposalReviewRequestSchema.parse(body);
  const evaluated = await transaction((tx) => evaluateProposal(tx, input, context));
  if (weekStartsOn !== undefined && 'before' in evaluated) {
    // A different browser locale must not move sessions out of the simulated week.
    const boundary = 'reviewedWeekStart' in evaluated ? evaluated.reviewedWeekStart : undefined;
    evaluated.review.plannedLoad = plannedLoadOfProposal(
      evaluated.before,
      evaluated.result.state,
      evaluated.changes,
      boundary ?? weekStartsOn,
    );
    if (boundary !== undefined) evaluated.review.plannedLoad.weekStartsOn = boundary;
  }
  return proposalReviewSchema.parse(evaluated.review);
}
