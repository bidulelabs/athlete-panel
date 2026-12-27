import { checkFuelingSource } from './fueling';
import { prepareOutcome } from './outcomes';
import { checkConditions } from './effort-conditions';
import { prepareWeeklyEdits, weeklyPreview } from './weekly-proposal';
import { checkObjectiveProposal } from './objectives';
import { checkActivitySource } from './activity-comparison';
import { checkBenchmark } from './benchmarks';
import { checkStrengthSource, requiresLiveStrengthGrant } from './strength-history';
import {
  grantForToken,
  assertCurrentGrant,
  scopedGrantRead,
  scopedRaceRead,
  markApplied,
  activeRouteApproval,
} from './race-access';
export { grantForToken } from './race-access';
import { importCapabilities } from './import-instructions';
import {
  matchingDecisions,
  pendingHints,
  raceProposalPage,
  sharesRaceStatus,
} from './race-proposals';
import { checkRaceDuplicates } from './race-duplicates';
import { checkComparison } from './comparison-evidence';
import { checkPacingSource, checkPacingTarget } from './split-evidence';
import type { OperationContext } from '../../packages/plugin-sdk/src';
import { checkDemoAgentStorage, requireDemoOwnership, sampleFlag, visibleGrant } from './demo';
import {
  acceptUploads,
  sharedFileContext,
  permittedFileLinks,
  clearInactiveFiles,
  fileEdits,
  inspectUploads,
  prepareFiles,
  requireFileAccess,
  stageFiles,
  validateSelection,
  type ProposalUpload,
  type UploadInspection,
} from './proposal-files';
import {
  markFileChanges,
  deleteUnusedOriginal,
  activeLibraryOriginal,
  activeLibraryPage,
} from '../training/public/server';
import { withMemory } from './coaching-memory';
import {
  hasSportCorrection,
  logicalReviewActions,
  projectSportCorrections,
} from './review-actions';
import { revisionFields, revisionFor, supersede, unexpired, verifyContent } from './revisions';
import { validateZwiftRequirements, zwiftValidator } from './zwift-requirements';
import { withRecordedRoutes, type DownloadedRoutes } from '../../instance/recorded-route';
import { persistAndAudit } from '../../instance/commit';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  entityChangeSchema,
  historicalScope,
  isRouteImport,
  agentRaceMatchesSchema,
  agentLibraryQuerySchema,
  agentLibraryResultSchema,
  libraryRevisionSchema,
  type PlanningScope,
  type PlanningWindow,
  raceLinkContextSchema,
  raceResultContextSchema,
  pastRaceContextSchema,
  proposalSubmissionSchema,
  rejectProposalsSchema,
  grantScopeSchema,
  effectiveAgentAccess,
  type GrantScope,
  scopeFromGrant,
  planningScope,
  agentGrantValuesSchema,
  type ProposalReview,
  type AgentCommand,
  type Command,
  proposalApplyInputSchema,
  proposalDetailsSchema,
  safeResultsUrl,
  proposalExpiresAt,
  raceEffortProposalActor,
  fileCleanupActor,
} from '../../packages/contracts/src';
import { connection, transaction, type Transaction } from '../../packages/host/src/db';
import { canonical, digest, randomToken } from '../../packages/host/src/crypto';
import { assert } from '../../packages/host/src/errors';
import { loadProfile } from '../../instance/services';
import { listActivitiesWithRoute } from '../activity-records/public/server';
import { applyCommands, checkRetainedDemoWorkspace, DomainError } from '../training/public/server';
import { idempotent, undoChange } from '../training/public/server';
import { todayInTimeZone } from '../training/public/shared';
import { planningSelection } from './connection-periods';
import { recentHealthAndWeeklyAverages } from './health-weeks';
import { assertInjuryPeriod, assertUpcomingRaces, validateMatchGrant } from './connections';
import { proposalBaseline, rememberPlanningRead, savedWorkoutWindow } from './planning-reads';
import {
  effectiveGrant,
  resolveWorkoutWindow,
  routeActivityDates,
  planningWorkspace,
  windowScope,
  affectedPlans,
} from './workout-dates';
import { assertWorkoutEvidence, workoutEvidenceTargets } from './workout-evidence';
import {
  isRaceAnalysisEnabled,
  raceCourseBaselines,
  readRaceCourseIfEnabled,
  readRaceCoursesInDateOrder,
  checkRaceLinks,
  checkRaceResult,
  checkPastRace,
  queryPastRaces,
  readRaceMatches,
  queryRaceHistory,
  queryRaceOverview,
  queryRaceRecording,
  queryRaceIntervals,
  queryRaceSplits,
  queryRaceComparison,
  queryComparisonOptions,
  writeRecordedRoutes,
  applyRaceEffortsOrRefuse,
  readRaceEffortOutcomesOrRefuse,
} from '../../instance/race-context';
import {
  raceEffortCommandsWithIds,
  routeActivitiesOf,
  splitRaceEffortCommands,
} from './race-efforts';

import {
  boundedContext,
  hasStepNotes,
  hasExerciseInstructions,
  editsWorkoutFeedback,
  assertReadableSources,
  assertKnownProducts,
  assertBounded,
} from './proposal-validation';
import { requireMatchAccess, matchPreview } from './workout-matches';
import { evaluateProposal, reviewProposal, storedProposalCommands } from './proposal-review';
import { assertMatchContext, matchContextDigest } from './race-match-context';
import { readDraftedScenarioOutcomes, withStoredRaceScenarios } from './race-scenario-drafts';

export async function createGrant(body: unknown) {
  const input = agentGrantValuesSchema.parse(body);
  const scope = scopeFromGrant(input);
  const id = randomUUID(),
    token = randomToken();
  const expiresAt = new Date(Date.now() + input.expiresInHours * 3600000).toISOString();
  const planning = planningScope(scope);
  await transaction(async (tx) => {
    await validateMatchGrant(scope, tx);
    await assertInjuryPeriod(planning, tx);
    await validateSelection(tx, planning);
    if (planning?.allowRaceScenarios) await assertUpcomingRaces(planning.raceIds!, tx);
    await tx`insert into host.grants(id,token_hash,label,scope,expires_at) values(${id},${digest(token)},${input.label},${tx.json(scope)},${expiresAt})`;
  });
  return { grant: { id, label: input.label, ...scope, expiresAt, revoked: false }, token };
}
export async function revokeGrant(body: unknown, context?: OperationContext) {
  const { id } = z.object({ id: z.uuid() }).parse(body);
  await transaction(async (tx) => {
    await requireDemoOwnership(tx, 'grant', [id], context?.demoSessionHash);
    await tx`update host.grants set revoked=true where id=${id}`;
    await clearInactiveFiles(tx);
  });
  return { ok: true };
}
function matchCapabilities(access: GrantScope) {
  const grant = historicalScope(access)?.raceMatching;
  const available = !!grant && isRaceAnalysisEnabled();
  return {
    read: available,
    propose: available && !!grant?.propose,
    importRoutes: available && !!grant?.importRoutes,
    reason: !isRaceAnalysisEnabled()
      ? 'Race analysis is disabled.'
      : !grant
        ? 'Select past races and activity history in Connect.'
        : !grant.propose
          ? 'Read only. Approve link proposals to submit matches.'
          : !grant.importRoutes
            ? 'Track import is off. Propose links without a route.'
            : null,
  };
}

async function readLibrary<T>(
  token: string,
  read: (tx: Transaction, scope: PlanningScope, manage: boolean, access: GrantScope) => Promise<T>,
) {
  return scopedGrantRead(token, (tx, access) => {
    const scope = planningScope(access);
    assert(
      scope && requireFileAccess(scope).library && !scope.logOnly,
      'forbidden',
      'Approve full file library access on a private planning connection.',
      403,
    );
    return read(tx, scope, scope.workoutFiles?.manage === true, access);
  });
}
export async function libraryForToken(token: string, body: unknown) {
  return readLibrary(token, async (tx, scope, manage, access) => {
    const query = agentLibraryQuerySchema.parse(body);
    assert(
      !query.includeLinks || manage,
      'forbidden',
      'Attachment locations require file management access.',
      403,
    );
    const page = await activeLibraryPage(tx, query, manage);
    const links = query.includeLinks
      ? await permittedFileLinks(
          tx,
          page.items.map((f) => f.id),
          scope,
          { history: historicalScope(access) },
        )
      : undefined;
    return agentLibraryResultSchema.parse({ ...page, manage, ...(links ? { links } : {}) });
  });
}
export async function libraryDownloadForToken(token: string, body: unknown) {
  return readLibrary(token, (tx) => activeLibraryOriginal(tx, libraryRevisionSchema.parse(body)));
}

export function raceProposalsForToken(token: string, body: unknown) {
  return scopedRaceRead(token, (tx, access, id) => raceProposalPage(tx, access, id, body));
}

export function raceComparisonForToken(token: string, body: unknown) {
  return scopedRaceRead(token, (tx, access, grantId) =>
    queryRaceComparison(tx, body, { access, grantId }),
  );
}
export function comparisonOptionsForToken(token: string, body: unknown) {
  return scopedRaceRead(token, (tx, access, grantId) =>
    queryComparisonOptions(tx, body, { access, grantId }),
  );
}
export function raceSplitsForToken(token: string, body: unknown) {
  return scopedRaceRead(token, (tx, access) => queryRaceSplits(tx, body, access));
}
export function raceIntervalsForToken(token: string, body: unknown) {
  return scopedRaceRead(token, (tx, access) => queryRaceIntervals(tx, body, access));
}
export function raceRecordingForToken(token: string, body: unknown) {
  return scopedRaceRead(token, (tx, access) => queryRaceRecording(tx, body, access));
}
export function raceOverviewForToken(token: string, body: unknown) {
  return scopedRaceRead(token, async (tx, access, id) => {
    const view = await queryRaceOverview(tx, body, access);
    const status = (await pendingHints(tx, access, id, [view.raceId]))?.get(view.raceId);
    if (status) {
      view.proposalStatus = status;
      for (const item of status) {
        if (!item.ownerPath) continue;
        const path = item.ownerPath;
        if (view.actions.some((a) => a.path === path)) continue;
        view.actions = view.actions.filter(
          (a) =>
            !(item.kind === 'raceResult' && a.label === 'Record result') &&
            !(item.kind === 'raceLink' && a.label === 'Find activity'),
        );
        view.actions.push({ label: 'Review proposal', path });
      }
    }
    return view;
  });
}
export function pastRacesForToken(token: string, body: unknown) {
  return scopedRaceRead(token, (tx, access, grantId) =>
    queryPastRaces(tx, body, { access, grantId }),
  );
}
export function raceHistoryForToken(token: string, body: unknown) {
  return scopedRaceRead(token, async (tx, access, id) => {
    const scope = historicalScope(access);
    assert(scope?.raceHistory?.read, 'forbidden', 'Approve Race history in Agent workspace.', 403);
    const page = await queryRaceHistory(tx, body, scope, id);
    const hints = await pendingHints(
      tx,
      access,
      id,
      page.rows.map((r) => r.id),
    );
    if (hints) for (const row of page.rows) row.proposalStatus = hints.get(row.id);
    return page;
  });
}

export async function raceMatchesForToken(token: string, batch = 1) {
  return scopedRaceRead(token, async (tx, access) => {
    const grant = await grantForToken(token, tx);
    const capabilities = matchCapabilities(access);
    const { races, nextBatch } = await readRaceMatches(tx, access, batch);

    const decisions = await matchingDecisions(tx, access, grant.id);
    const hints = await pendingHints(
      tx,
      access,
      grant.id,
      races.map((r) => r.raceId),
    );
    return agentRaceMatchesSchema.parse({
      capabilities,
      races: hints ? races.map((r) => ({ ...r, proposalStatus: hints.get(r.raceId) })) : races,
      nextBatch,
      decisions,
      contextDigest: matchContextDigest(grant.id, races),
      expiresAt: new Date(grant.expires_at).toISOString(),
    });
  });
}

export async function contextForToken(token: string, requested?: PlanningWindow) {
  const candidate = await grantForToken(token, connection());
  return transaction(async (tx) => {
    const grant = await grantForToken(token, tx),
      today = todayInTimeZone((await loadProfile(tx))?.timezone),
      access = effectiveAgentAccess(grantScopeSchema.parse(grant.scope), today),
      scope = planningScope(access);
    assert(
      scope,
      'forbidden',
      'This connection has no training proposal permission. Approve planning access in the browser.',
      403,
    );
    assert(
      grant.id === candidate.id,
      'invalid_grant',
      'This agent grant is expired or revoked.',
      401,
    );
    const workoutWindow = resolveWorkoutWindow(scope, today, requested);
    const state = await planningWorkspace(tx, scope, workoutWindow);
    const readScope = windowScope(scope, workoutWindow, historicalScope(access));
    const base = boundedContext(state, readScope, historicalScope(access));
    const { context, shared } = await withMemory(tx, scope, {
      ...base,
      ...(workoutWindow && { workoutWindow, accessDigest: digest(canonical(grant.scope)) }),
    });
    const raceCourses = scope.raceIds
      ? await readRaceCoursesInDateOrder(scope.raceIds, state.events, tx)
      : undefined;
    const response = {
      version: 1,
      capabilities: {
        zwiftWorkouts: Boolean(await zwiftValidator(tx)),
        ...(historicalScope(access)?.activityComparisons && {
          activityComparisons: historicalScope(access)?.activityComparisons,
        }),
        raceMatching: matchCapabilities(access),
        ...(isRaceAnalysisEnabled() && { raceImport: importCapabilities(access) }),
        ...(isRaceAnalysisEnabled() && sharesRaceStatus(access) && { raceProposalStatus: true }),
        ...(historicalScope(access)?.raceHistory && isRaceAnalysisEnabled()
          ? { raceHistory: historicalScope(access)?.raceHistory }
          : {}),
      },
      scope,
      ...(workoutWindow && { workoutWindow }),
      ...(await sharedFileContext(tx, readScope, workoutWindow ? base : state)),
      context: {
        ...base,
        ...shared,
        ...(workoutWindow && !historicalScope(access)?.categories.includes('health')
          ? { health: [], healthWeeks: [] }
          : recentHealthAndWeeklyAverages(
              context,
              workoutWindow ?? planningSelection(scope),
              today,
              workoutWindow ? state.health : undefined,
            )),
        ...(raceCourses ? { raceCourses } : {}),
        ...(raceCourses && isRaceAnalysisEnabled()
          ? {
              routeActivities: routeActivitiesOf(
                await listActivitiesWithRoute(tx, routeActivityDates(access, workoutWindow)),
                access,
              ),
            }
          : {}),
      },
      contextDigest: await rememberPlanningRead(
        tx,
        grant.id,
        raceCourses && scope.allowRaceScenarios
          ? { ...context, raceCourseBaselines: raceCourseBaselines(raceCourses) }
          : context,
      ),
      expiresAt: grant.expires_at,
    };
    if (workoutWindow) await assertCurrentGrant(tx, token, grant, access);
    return response;
  });
}
const rowsWithIds = <Row extends { id?: string }>(rows: Row[]) =>
  rows.map((row) => ({ ...row, id: row.id ?? randomUUID() }));
function assignIds(agentCommands: AgentCommand[]): (Command | AgentCommand)[] {
  return agentCommands.map((command) => {
    if (command.action === 'racePlan.update')
      return {
        ...command,
        values: {
          ...command.values,
          stations: command.values.stations && rowsWithIds(command.values.stations),
          gear: command.values.gear && rowsWithIds(command.values.gear),
        },
      };
    if (command.action === 'racePlan.create')
      return {
        ...command,
        values: {
          ...command.values,
          stations: command.values.stations && rowsWithIds(command.values.stations),
          gear: command.values.gear && rowsWithIds(command.values.gear),
          id: command.values.id ?? randomUUID(),
        },
      };
    return command.action.endsWith('.create') || command.action.endsWith('.duplicate')
      ? ({
          ...command,
          values: {
            ...('values' in command ? command.values : {}),
            id:
              ('values' in command && 'id' in command.values && command.values.id) || randomUUID(),
          },
        } as Command)
      : command;
  });
}
type Submission = z.infer<typeof proposalSubmissionSchema>;
function applyCommandsWithoutNamingOtherPhases(...args: Parameters<typeof applyCommands>) {
  try {
    return applyCommands(...args);
  } catch (error) {
    if (error instanceof DomainError && error.code === 'PERIOD_OVERLAP')
      throw new DomainError('PERIOD_OVERLAP', 'Phases cannot overlap.');
    throw error;
  }
}
async function simulateProposal(
  tx: Transaction,
  grantId: string,
  accessDigest: string,
  approved: ReturnType<typeof planningScope>,
  access: GrantScope,
  input: Submission,
  predecessors: string[],
  uploads: UploadInspection['inspected'],
) {
  const {
    conditions,
    objectives,
    benchmarks,
    trainingCommands,
    raceEffortCommands,
    links,
    results,
    pastRaces,
  } = splitRaceEffortCommands(input.commands);
  if (input.commands.some((c) => c.action === 'nutrition.update')) {
    assert(
      input.commands.every((c) => c.action === 'nutrition.update') &&
        !input.attachments &&
        !input.deleteUnusedFileIds,
      'forbidden',
      'Propose nutrition settings separately.',
      403,
    );
  }
  if (input.fuelingEvidence)
    assert(
      'version' in access &&
        input.commands.length === 1 &&
        ['racePlan.create', 'racePlan.update', 'workout.create'].includes(
          input.commands[0]!.action,
        ) &&
        !input.outcomeEvidence &&
        !input.weeklyEvidence &&
        !input.activityEvidence &&
        !input.strengthEvidence &&
        !input.comparisonEvidence &&
        !input.splitEvidence &&
        !input.attachments &&
        !input.libraryRevisions &&
        !input.deleteUnusedFileIds &&
        !input.requirements &&
        !input.athleteReported &&
        !input.coachingDecision,
      'invalid_trial',
      'Submit the fueling proposal separately.',
      400,
    );
  const outcome = input.outcomeEvidence
    ? await prepareOutcome(tx, access, grantId, input, input.outcomeEvidence)
    : undefined;
  const outcomeCitation = input.outcomeEvidence ? { outcomeEvidence: input.outcomeEvidence } : {};
  if (conditions.length) {
    assert(
      input.commands.length === 1 &&
        !input.strengthEvidence &&
        !input.athleteReported &&
        !input.comparisonEvidence &&
        !input.splitEvidence &&
        !input.requirements &&
        !input.attachments &&
        !input.libraryRevisions &&
        !input.deleteUnusedFileIds &&
        !input.coachingDecision &&
        !input.activityEvidence &&
        !input.weeklyEvidence,
      'mixed_conditions',
      'Propose one athlete report separately.',
      400,
    );
    const result = await checkConditions(tx, access, grantId, conditions[0]!, input.contextDigest);
    return {
      result,
      commands: conditions,
      raceContext: { kind: 'conditions' as const, digest: input.contextDigest },
      raceScenarioOutcomes: [],
      raceEffortOutcomes: [],
    };
  }
  assert(
    !objectives.length || !input.weeklyEvidence,
    'mixed_objective',
    'Review one objective separately from weekly workout changes.',
    400,
  );
  const weekly = input.weeklyEvidence
    ? await prepareWeeklyEdits(tx, access, grantId, input, input.weeklyEvidence, predecessors)
    : undefined;
  if (input.activityEvidence)
    assert(
      'version' in access &&
        !input.strengthEvidence &&
        !input.athleteReported &&
        !input.comparisonEvidence &&
        !input.splitEvidence &&
        !input.requirements &&
        !input.attachments &&
        !input.libraryRevisions &&
        !input.deleteUnusedFileIds &&
        !input.coachingDecision &&
        input.commands.length === 1 &&
        (trainingCommands.length === 1 || benchmarks.length === 1),
      'invalid_comparison_target',
      'Submit one future workout or benchmark separately from other changes.',
      400,
    );
  if (objectives.length) {
    assert(
      input.commands.length === 1 &&
        !input.strengthEvidence &&
        !input.athleteReported &&
        !input.comparisonEvidence &&
        !input.splitEvidence &&
        !input.activityEvidence &&
        !input.requirements &&
        !input.attachments &&
        !input.libraryRevisions &&
        !input.deleteUnusedFileIds &&
        !input.coachingDecision,
      'mixed_objective',
      'Review one objective separately from phase edits and scheduling.',
      400,
    );
    const result = await checkObjectiveProposal(
      tx,
      access,
      grantId,
      objectives[0]!,
      input.contextDigest,
    );
    return {
      result,
      outcome,
      commands: objectives,
      raceContext: { ...outcomeCitation, kind: 'objective' as const, digest: input.contextDigest },
      raceScenarioOutcomes: [],
      raceEffortOutcomes: [],
    };
  }
  if (benchmarks.length) {
    assert(
      input.commands.length === 1 &&
        !input.strengthEvidence &&
        !input.athleteReported &&
        !input.comparisonEvidence &&
        !input.splitEvidence &&
        !input.requirements &&
        !input.attachments &&
        !input.libraryRevisions &&
        !input.deleteUnusedFileIds &&
        !input.coachingDecision,
      'mixed_benchmark',
      'Propose one benchmark operation separately.',
      400,
    );
    const result = await checkBenchmark(
      tx,
      access,
      grantId,
      benchmarks[0]!,
      input.contextDigest,
      input.activityEvidence,
    );
    return {
      result,
      outcome,
      commands: benchmarks,
      raceContext: {
        ...outcomeCitation,
        kind: 'benchmark' as const,
        digest: input.contextDigest,
        ...(input.activityEvidence && { activityEvidence: input.activityEvidence }),
      },
      raceScenarioOutcomes: [],
      raceEffortOutcomes: [],
    };
  }
  if (input.strengthEvidence || input.athleteReported)
    assert(
      'version' in access &&
        !input.comparisonEvidence &&
        !input.splitEvidence &&
        !input.requirements &&
        !input.attachments &&
        !input.libraryRevisions &&
        !input.deleteUnusedFileIds &&
        input.commands.length === trainingCommands.length &&
        !(input.strengthEvidence && input.athleteReported),
      'invalid_strength_target',
      'Submit strength evidence, log corrections and race evidence in separate proposals.',
      400,
    );
  if (input.comparisonEvidence)
    assert(
      input.commands.length === 1 &&
        !input.splitEvidence &&
        !input.requirements &&
        !input.attachments &&
        !input.libraryRevisions &&
        !input.deleteUnusedFileIds &&
        !input.coachingDecision &&
        (results[0]?.action === 'raceResult.patch' ||
          trainingCommands[0]?.action === 'racePlan.create' ||
          trainingCommands[0]?.action === 'racePlan.update'),
      'invalid_comparison_target',
      'Cite a comparison for one lesson proposal or one pacing change.',
      400,
    );
  if (input.splitEvidence)
    assert(
      input.commands.length === 1 &&
        trainingCommands.length === 1 &&
        !input.requirements &&
        !input.attachments &&
        !input.libraryRevisions &&
        !input.deleteUnusedFileIds,
      'invalid_pacing_target',
      'Use split evidence with a single race pacing change.',
      400,
    );
  if (pastRaces.length) {
    assert(
      input.commands.length === 1 &&
        !input.attachments &&
        !input.libraryRevisions &&
        !input.deleteUnusedFileIds &&
        !input.coachingDecision &&
        !input.requirements,
      'mixed_past_races',
      'Submit a single past race without other changes.',
      400,
    );
    const result = await checkPastRace(tx, pastRaces[0]!.values, input.contextDigest, {
      access,
      grantId,
    });
    const raceContext = pastRaceContextSchema.parse({
      kind: 'pastRace',
      scope: historicalScope(access)?.raceHistory,
      digest: input.contextDigest,
    });
    return {
      result,
      raceContext,
      commands: pastRaces,
      raceScenarioOutcomes: [],
      raceEffortOutcomes: [],
    };
  }
  if (results.length) {
    assert(
      input.commands.length === 1 &&
        !input.attachments &&
        !input.libraryRevisions &&
        !input.deleteUnusedFileIds &&
        !input.coachingDecision &&
        !input.requirements,
      'mixed_race_results',
      'Submit one race result or feedback patch per proposal, with no other changes.',
      400,
    );
    const result = await checkRaceResult(tx, grantId, access, results[0]!, input.contextDigest);
    if (input.comparisonEvidence)
      await checkComparison(tx, grantId, access, input.comparisonEvidence, results[0]!);
    const raceContext = raceResultContextSchema.parse({
      ...(input.comparisonEvidence && { comparisonEvidence: input.comparisonEvidence }),
      kind: 'raceResult',
      scope: historicalScope(access)?.raceHistory,
      digest: input.contextDigest,
    });
    return {
      result,
      raceContext,
      commands: results,
      raceScenarioOutcomes: [],
      raceEffortOutcomes: [],
    };
  }
  assert(
    !links.length ||
      (links.length === input.commands.length &&
        !input.attachments &&
        !input.libraryRevisions &&
        !input.deleteUnusedFileIds &&
        !input.coachingDecision &&
        !input.requirements),
    'mixed_race_links',
    'Submit race links in their own proposal.',
    400,
  );
  if (links.length) {
    const result = await checkRaceLinks(tx, links, access);
    assertMatchContext(grantId, result.rows, input.contextDigest);
    const raceContext = raceLinkContextSchema.parse({
      kind: 'raceLinks',
      scope: historicalScope(access)?.raceMatching,
      digest: input.contextDigest,
    });
    return {
      result,
      raceContext,
      commands: links,
      raceScenarioOutcomes: [],
      raceEffortOutcomes: [],
    };
  }
  assert(approved, 'forbidden', 'This connection has no training proposal permission.', 403);
  if (input.workoutMatches) requireMatchAccess(access);
  const workoutWindow = approved.workoutDates
    ? await savedWorkoutWindow(tx, grantId, input.contextDigest)
    : undefined;
  const scope = windowScope(approved, workoutWindow, historicalScope(access));
  const before = await planningWorkspace(
      tx,
      approved,
      workoutWindow,
      affectedPlans(trainingCommands),
    ),
    { context } = await withMemory(tx, scope, {
      ...boundedContext(before, scope, historicalScope(access)),
      ...(workoutWindow && { workoutWindow, accessDigest: accessDigest }),
    });
  assert(
    raceEffortCommands.length === 0 ||
      (trainingCommands.length === 0 && !input.deleteUnusedFileIds),
    'mixed_race_efforts',
    'A proposal with past efforts holds nothing else. Propose the efforts first, then read the context again and propose the rest.',
  );
  if (input.coachingDecision) {
    assert(
      scope.allowCoachingDecision,
      'forbidden',
      'This connection cannot save coaching decisions.',
      403,
    );
    assert(
      trainingCommands.some((c) =>
        /^(plan|workout|period|racePlan)\.(create|update|duplicate)$/.test(c.action),
      ),
      'invalid_decision',
      'A coaching decision must accompany training programming.',
      400,
    );
  }
  const snapshot = await proposalBaseline(
    tx,
    grantId,
    input.contextDigest,
    scope.raceIds && scope.allowRaceScenarios
      ? {
          ...context,
          raceCourseBaselines: raceCourseBaselines(
            await readRaceCoursesInDateOrder(scope.raceIds, before.events, tx),
          ),
        }
      : context,
  );
  if (input.workoutMatches) {
    assert(
      workoutWindow && Array.isArray(uploads) && !uploads.length,
      'invalid_scope',
      'Choose shared workout dates without uploads.',
      400,
    );
    const matches = await matchPreview(tx, {
      access,
      context,
      today: todayInTimeZone(before.profile?.timezone),
      snapshot,
      window: workoutWindow,
      requests: input.workoutMatches,
      choices: [],
    });
    return {
      snapshot,
      matches,
      result: { state: before, changes: [] },
      commands: [],
      raceScenarioOutcomes: [],
      raceEffortOutcomes: [],
    };
  }
  const submittedCommands = assignIds(trainingCommands);
  await assertWorkoutEvidence(
    tx,
    access,
    snapshot,
    context,
    workoutEvidenceTargets(submittedCommands, snapshot),
  );
  assertReadableSources(
    submittedCommands,
    before,
    scope,
    input.athleteReported,
    historicalScope(access),
  );
  if (input.activityEvidence)
    await checkActivitySource(
      tx,
      access,
      grantId,
      input.activityEvidence,
      before,
      submittedCommands,
    );
  if (input.strengthEvidence)
    await checkStrengthSource(
      tx,
      access,
      grantId,
      input.strengthEvidence,
      before,
      submittedCommands,
    );
  const commands = await withStoredRaceScenarios(submittedCommands, before, tx);
  if (input.splitEvidence)
    await checkPacingSource(tx, access, input.splitEvidence, before, commands);
  if (input.comparisonEvidence) {
    checkPacingTarget(access, input.comparisonEvidence, before, commands);
    await checkComparison(tx, grantId, access, input.comparisonEvidence);
  }
  assertKnownProducts(commands, before);
  const fueling = input.fuelingEvidence
    ? await checkFuelingSource(tx, access, grantId, input.fuelingEvidence, before, commands)
    : undefined;
  const racePlanCommands = commands.filter(
    (command) => command.action === 'racePlan.create' || command.action === 'racePlan.update',
  );
  const raceIdOf = (command: (typeof racePlanCommands)[number]) =>
    command.action === 'racePlan.create'
      ? command.values.eventId
      : before.racePlans.find((racePlan) => racePlan.id === command.id)!.eventId;
  const courseIdByRaceId = new Map<string, string | null>();
  for (const command of racePlanCommands) {
    const raceId = raceIdOf(command);
    if (!courseIdByRaceId.has(raceId))
      courseIdByRaceId.set(raceId, (await readRaceCourseIfEnabled(raceId, tx))?.courseId ?? null);
    assert(
      command.values.courseId === courseIdByRaceId.get(raceId),
      'stale_context',
      'The race course changed. Read the training context again and review your race plan.',
      409,
    );
  }
  const workoutCopies = new Map<string, string>();
  const result = commands.length
    ? applyCommandsWithoutNamingOtherPhases(before, commands, {
        workoutCopies,
        actor: 'agent',
        preserveUnreportedEquipment: scope.allowWorkoutLogs === true,
      })
    : { state: before, changes: [] };
  if (!scope.includeNotes)
    for (const command of commands) {
      assert(
        !(
          'values' in command &&
          'notes' in command.values &&
          (command.action.endsWith('.update') || command.values.notes !== '')
        ),
        'forbidden',
        'This grant does not allow reading or editing notes.',
        403,
      );
      if (command.action === 'plan.update')
        assert(
          !('description' in command.values),
          'forbidden',
          'Editing plan notes requires notes access.',
          403,
        );
      if (command.action === 'plan.create')
        assert(
          !command.values.description,
          'forbidden',
          'Creating plan notes requires notes access.',
          403,
        );
      if (
        (command.action === 'workout.create' || command.action === 'workout.update') &&
        command.values.exercises
      ) {
        const source =
          command.action === 'workout.update'
            ? before.workouts.find((w) => w.id === command.id)
            : undefined;
        assert(
          !hasExerciseInstructions(command.values.exercises) &&
            !hasExerciseInstructions(source?.exercises),
          'forbidden',
          'Editing exercises with private instructions requires notes access.',
          403,
        );
      }
      if (
        (command.action === 'workout.create' || command.action === 'workout.update') &&
        command.values.steps
      ) {
        const source =
          command.action === 'workout.update'
            ? before.workouts.find((w) => w.id === command.id)
            : undefined;
        assert(
          !hasStepNotes(command.values.steps) && (!source || !hasStepNotes(source.steps)),
          'forbidden',
          'Editing intervals with private notes requires notes access.',
          403,
        );
      }
    }
  const prepared = await prepareFiles(
    tx,
    scope,
    grantId,
    before,
    { changes: result.changes, workoutCopies },
    input.attachments,
    uploads,
    input.deleteUnusedFileIds,
    input.libraryRevisions,
  );
  markFileChanges(before, result.changes, commands, fileEdits(prepared?.files));
  assertBounded(result.changes, before, result.state, scope, commands);
  await validateZwiftRequirements(input.requirements, commands, result.state, {
    actor: 'agent',
    sql: tx,
  });
  const raceScenarioOutcomes = await readDraftedScenarioOutcomes(result.changes, result.state, tx);
  const raceEffortCommandsToStore = raceEffortCommandsWithIds(raceEffortCommands);
  const { outcomes: raceEffortOutcomes } = await readRaceEffortOutcomesOrRefuse(
    raceEffortCommandsToStore,
    access,
    tx,
  );
  return {
    result,
    fueling,
    outcome,
    weekly: weekly ? weeklyPreview(input, weekly, before, result) : undefined,
    reviewActions: logicalReviewActions(commands, result.changes, snapshot),
    prepared,
    snapshot,
    commands: [...commands, ...raceEffortCommandsToStore],
    raceScenarioOutcomes,
    raceEffortOutcomes,
  };
}
async function withProposal<T>(
  token: string,
  body: unknown,
  uploads: ProposalUpload[],
  run: (
    tx: Transaction,
    grant: Awaited<ReturnType<typeof grantForToken>>,
    scope: ReturnType<typeof planningScope>,
    input: Submission,
    simulate: (predecessors: string[]) => ReturnType<typeof simulateProposal>,
    fingerprints: UploadInspection['fingerprints'],
  ) => Promise<T>,
) {
  const candidate = await grantForToken(token, connection());
  const input = proposalSubmissionSchema.parse(body);
  const { conditions, objectives, benchmarks, links, results, pastRaces, trainingCommands } =
    splitRaceEffortCommands(input.commands);
  if (uploads.length) requireFileAccess(planningScope(grantScopeSchema.parse(candidate.scope)));
  // Decode files before taking the domain write lock. Recheck access and limits under the lock.
  const { inspected, fingerprints } = await inspectUploads(uploads, input.attachments);
  return transaction(async (tx) => {
    const grant = await grantForToken(token, tx),
      access = await effectiveGrant(tx, grant.scope),
      scope = planningScope(access);
    assert(
      scope ||
        (conditions.length && historicalScope(access)?.conditions?.propose) ||
        (benchmarks.length && historicalScope(access)?.benchmarks) ||
        (pastRaces.length && historicalScope(access)?.raceHistory?.managePastRaces) ||
        (links.length && historicalScope(access)?.raceMatching?.propose) ||
        (results[0]?.action === 'raceFeedback.patch'
          ? historicalScope(access)?.raceHistory?.raceFeedback?.propose
          : results.length && historicalScope(access)?.raceHistory?.raceResults?.propose),
      'forbidden',
      'This connection has no permission to submit these proposals.',
      403,
    );
    assert(
      grant.id === candidate.id,
      'invalid_grant',
      'This agent grant is expired or revoked.',
      401,
    );
    const response = await run(
      tx,
      grant,
      scope,
      input,
      (predecessors) =>
        simulateProposal(
          tx,
          grant.id,
          digest(canonical(grant.scope)),
          scope,
          access,
          input,
          predecessors,
          inspected,
        ),
      fingerprints,
    );
    // A grant can expire while simulating a review or preparing the proposal.
    const needsRaceAnalysis =
      results[0]?.action === 'raceFeedback.patch' ||
      input.fuelingEvidence ||
      input.comparisonEvidence ||
      input.splitEvidence;
    if (
      hasSportCorrection(trainingCommands) ||
      scope?.workoutDates ||
      conditions.length ||
      !!input.outcomeEvidence ||
      !!input.weeklyEvidence ||
      !!input.activityEvidence ||
      objectives.length ||
      benchmarks.length ||
      needsRaceAnalysis ||
      editsWorkoutFeedback(trainingCommands) ||
      requiresLiveStrengthGrant(input, trainingCommands)
    ) {
      await assertCurrentGrant(tx, token, grant, access);
      assert(
        !needsRaceAnalysis || isRaceAnalysisEnabled(),
        'invalid_grant',
        'This grant changed. Refresh the authorized context.',
        401,
      );
    }
    return response;
  });
}
export async function preflightProposal(
  token: string,
  body: unknown,
  uploads: ProposalUpload[] = [],
) {
  return withProposal(token, body, uploads, async (tx, grant, _scope, input, simulate) => {
    const revision = await revisionFor(tx, grant.id, input);
    const simulation = await simulate(revision.predecessors);
    const { result, commands, raceScenarioOutcomes, raceEffortOutcomes } = simulation;
    await checkRaceDuplicates(
      tx,
      { id: grant.id, scope: grant.scope },
      input,
      revision,
      commands,
      result.changes,
    );
    const [past] = splitRaceEffortCommands(input.commands).pastRaces;
    return {
      status: 'checked',
      ...('matches' in simulation && simulation.matches && { workoutMatches: simulation.matches }),
      ...('conditionPreview' in result && {
        conditions: result.conditionPreview,
        changes: result.previewChanges,
      }),
      ...('fueling' in simulation && simulation.fueling && { fueling: simulation.fueling }),
      ...('outcome' in simulation && simulation.outcome && { outcome: simulation.outcome }),
      ...('weekly' in simulation && simulation.weekly && { weekly: simulation.weekly }),
      ...('objectivePreview' in result && { objective: result.objectivePreview }),
      ...('benchmarkPreview' in result && { benchmark: result.benchmarkPreview }),
      ...('feedbackPreview' in result && { raceFeedback: result.feedbackPreview }),
      ...('resultPreview' in result && { raceResult: result.resultPreview }),
      ...(past && {
        pastRace: { before: null, after: { kind: 'race', ...past.values }, createsOnlyEvent: true },
      }),
      readyForZwift: input.requirements?.zwiftWorkoutIds ?? [],
      ...(raceScenarioOutcomes.length > 0 ? { raceScenarioOutcomes } : {}),
      ...(raceEffortOutcomes.length > 0 ? { raceEffortOutcomes } : {}),
    };
  });
}
export async function submitProposal(token: string, body: unknown, uploads: ProposalUpload[] = []) {
  return withProposal(token, body, uploads, (tx, grant, scope, input, simulate, fingerprints) =>
    idempotent(
      tx,
      input.idempotencyKey,
      {
        operation: 'propose',
        grantId: grant.id,
        ...input,
        ...(fingerprints.length ? { uploads: fingerprints } : {}),
      },
      async () => {
        const revision = await revisionFor(tx, grant.id, input);
        const simulation = await simulate(revision.predecessors);
        const { result, snapshot, commands, prepared, raceContext } = simulation;
        const raceAction = await checkRaceDuplicates(
          tx,
          { id: grant.id, scope: grant.scope },
          input,
          revision,
          commands,
          result.changes,
        );
        const reviewActions = 'reviewActions' in simulation && simulation.reviewActions;
        const requirements = {
          ...(reviewActions && { reviewActions }),
          ...(input.workoutMatches && { workoutMatches: input.workoutMatches }),
          ...(input.fuelingEvidence && { fuelingEvidence: input.fuelingEvidence }),
          ...(input.outcomeEvidence && { outcomeEvidence: input.outcomeEvidence }),
          ...(input.weeklyEvidence && { weeklyEvidence: input.weeklyEvidence }),
          ...(input.activityEvidence && { activityEvidence: input.activityEvidence }),
          ...(input.strengthEvidence ? { strengthEvidence: input.strengthEvidence } : {}),
          ...(input.athleteReported ? { athleteReported: true } : {}),
          ...(input.comparisonEvidence && { comparisonEvidence: input.comparisonEvidence }),
          ...(input.splitEvidence ? { splitEvidence: input.splitEvidence } : {}),
          ...(prepared ? { workoutFiles: prepared.files } : {}),
          ...(input.requirements ? { requirements: input.requirements } : {}),
          ...(input.coachingDecision
            ? { coachingDecisionDigest: digest(canonical(input.coachingDecision)) }
            : {}),
        };
        const id = randomUUID();
        const proposalDigest = digest(
          canonical({
            ...requirements,
            ...revisionFields(revision),
            commands,
            changes: result.changes,
            contextDigest: input.contextDigest,
            summary: input.summary,
          }),
        );
        await tx`insert into host.proposals(id,grant_id,status,summary,commands,changes,context,digest,proposal_title,replaces,predecessors) values(${id},${grant.id},'pending',${input.summary},${tx.json(commands as never)},${tx.json(result.changes as never)},${tx.json(raceContext ?? ({ ...requirements, version: input.requirements ? 4 : 'version' in grant.scope ? 3 : 2, scope, digest: input.contextDigest, snapshot } as never))},${proposalDigest},${revision.title},${revision.replaces}::uuid[],${revision.predecessors}::uuid[])`;
        if (prepared) await stageFiles(tx, id, prepared.staged);
        if (input.coachingDecision)
          await tx`insert into agent_bridge.coaching_decisions(proposal_id,decision) values(${id},${tx.json(input.coachingDecision)})`;
        await checkDemoAgentStorage(tx, grant.id);
        return {
          id,
          digest: proposalDigest,
          status: 'pending',
          ...((reviewActions ||
            input.workoutMatches ||
            input.fuelingEvidence ||
            input.outcomeEvidence ||
            input.weeklyEvidence ||
            commands[0]?.action === 'conditions.report' ||
            commands[0]?.action.startsWith('objective.') ||
            commands[0]?.action.startsWith('benchmark.') ||
            commands[0]?.action === 'raceFeedback.patch' ||
            commands[0]?.action === 'raceResult.patch' ||
            (raceAction && sharesRaceStatus(grantScopeSchema.parse(grant.scope)))) && {
            ownerPath: '/agent?proposal=' + id,
          }),
          ...(commands[0]?.action === 'pastRace.create'
            ? {
                draftRef: commands[0].values.draftRef,
                ownerPath: '/agent?proposal=' + id,
                affected: [{ entity: 'event' }],
              }
            : input.workoutMatches
              ? {
                  affected: input.workoutMatches.map((m) => ({
                    entity: 'workout',
                    id: m.workoutId,
                  })),
                }
              : { affected: result.changes.map((c) => ({ entity: c.entity, id: c.id })) }),
        };
      },
    ),
  );
}
function assertCurrentReview(review: ProposalReview, reviewedContextDigest: string | undefined) {
  assert(
    reviewedContextDigest === undefined || reviewedContextDigest === review.currentContextDigest,
    'stale_context',
    'Context changed again. Review the latest context before applying.',
    409,
  );
  assert(
    (review.applicability !== 'review-required' &&
      review.raceScenarioOutcomes === undefined &&
      review.raceEffortOutcomes === undefined &&
      review.objective === undefined &&
      review.benchmark === undefined) ||
      reviewedContextDigest === review.currentContextDigest,
    'stale_context',
    'Context changed. Review the latest context before applying.',
    409,
  );
}

export async function applyProposal(body: unknown, context?: OperationContext) {
  const input = proposalApplyInputSchema.parse(body);
  const apply = async (tx: Transaction, downloaded: DownloadedRoutes) => {
    await requireDemoOwnership(tx, 'proposal', [input.id], context?.demoSessionHash);
    return idempotent(tx, input.idempotencyKey, { operation: 'apply', ...input }, async () => {
      const { proposal, result, review, workoutCopies, workoutFiles } = await evaluateProposal(
        tx,
        input,
        context,
      );
      const conflict = review.conflicts[0];
      assert(
        !conflict,
        conflict?.code ?? 'proposal_unavailable',
        conflict?.message ?? 'This proposal cannot be applied.',
        conflict?.status ?? 409,
      );
      assert(result, 'proposal_unavailable', 'This proposal cannot be applied.', 409);
      assertCurrentReview(review, input.reviewedContextDigest);
      const { trainingCommands, raceEffortCommands, links, results, pastRaces } =
        splitRaceEffortCommands(storedProposalCommands(proposal));
      if (hasSportCorrection(trainingCommands))
        assert(
          input.reviewedContextDigest &&
            input.reviewedContextDigest === review.currentContextDigest,
          'stale_context',
          'Review the recorded workouts before applying these changes.',
          409,
        );
      if (review.workoutMatches)
        assert(
          review.workoutMatches.ready &&
            result.changes.length &&
            input.reviewedContextDigest === review.currentContextDigest &&
            input.workoutReviewProof,
          'selection_required',
          'Choose an available recording and review the complete selection before applying.',
          409,
        );
      if (review.conditions)
        assert(
          input.confirmedConditions && input.reviewedContextDigest === review.currentContextDigest,
          'confirmation_required',
          'Review and confirm this athlete report first.',
          409,
        );
      if (review.fueling)
        assert(
          input.confirmedFueling && input.reviewedContextDigest === review.currentContextDigest,
          'confirmation_required',
          'Review the fueling evidence and confirm this change.',
          400,
        );
      if (review.weeklyBasis || review.outcome)
        assert(
          input.reviewedContextDigest &&
            input.reviewedContextDigest === review.currentContextDigest,
          'confirmation_required',
          review.outcome
            ? 'Review this outcome before applying the change.'
            : 'Review this weekly adjustment before applying it.',
          400,
        );
      const comparison =
        (proposal.context as { comparisonEvidence?: unknown }).comparisonEvidence ||
        (proposal.context as { activityEvidence?: unknown }).activityEvidence;
      if (comparison)
        assert(
          input.confirmedComparison && input.reviewedContextDigest === review.currentContextDigest,
          'confirmation_required',
          'Review and confirm the comparison and its destination.',
          400,
        );
      const splitEvidence = (proposal.context as { splitEvidence?: unknown }).splitEvidence;
      if (splitEvidence)
        assert(
          input.confirmedSplitEvidence &&
            input.reviewedContextDigest === review.currentContextDigest,
          'confirmation_required',
          'Review and confirm the source splits and target race.',
          400,
        );
      await acceptUploads(
        tx,
        proposal.id,
        workoutFiles,
        (!workoutFiles?.links.length || input.confirmedWorkoutFiles === true) &&
          input.reviewedContextDigest === review.currentContextDigest,
      );
      const deleted = result.changes.filter((c) => c.entity === 'injury' && c.before && !c.after);
      const confirmed = input.confirmedInjuryDeletes ?? [];
      assert(
        deleted.length === confirmed.length && deleted.every((c) => confirmed.includes(c.id)),
        'confirmation_required',
        'Confirm the deletion of each injury in the proposal.',
        400,
      );
      if (pastRaces.length)
        assert(
          input.confirmedPastRace &&
            input.reviewedContextDigest &&
            review.currentContextDigest === input.reviewedContextDigest,
          'confirmation_required',
          'Review and confirm this new past race first.',
          409,
        );
      if (results.length) {
        assert(
          (results[0]?.action === 'raceFeedback.patch'
            ? input.confirmedRaceFeedback
            : input.confirmedRaceResult) &&
            input.reviewedContextDigest &&
            input.reviewedContextDigest === review.currentContextDigest,
          'confirmation_required',
          'Review and confirm the proposed race changes before applying.',
          409,
        );
      }
      if (links.length) {
        assert(
          input.reviewedContextDigest &&
            review.currentContextDigest === input.reviewedContextDigest,
          'confirmation_required',
          'Review and confirm these race links first.',
          409,
        );
        await writeRecordedRoutes(tx, links, result.changes, downloaded);
      }
      if (raceEffortCommands.length > 0)
        await applyRaceEffortsOrRefuse(
          raceEffortCommands,
          await effectiveGrant(tx, proposal.scope),
          tx,
        );
      const confirmedFiles = input.confirmedFileDeletes ?? [];
      const toDelete = review.fileDeletes?.filter((f) => confirmedFiles.includes(f.id)) ?? [];
      assert(
        toDelete.length === confirmedFiles.length &&
          (!review.fileDeletes?.length || result.changes.length || toDelete.length),
        'confirmation_required',
        'Choose the files to permanently delete.',
        400,
      );
      const id = await persistAndAudit(
        tx,
        result.changes,
        proposal.summary,
        toDelete.length
          ? fileCleanupActor
          : raceEffortCommands.length > 0
            ? raceEffortProposalActor
            : 'agent',
        { workoutCopies, fileEdits: fileEdits(workoutFiles) },
      );
      for (const file of toDelete) await deleteUnusedOriginal(tx, file);
      await checkRetainedDemoWorkspace(tx);
      const output = {
        id,
        proposalId: proposal.id,
        changes: result.changes,
        ...(confirmedFiles.length ? { deletedFileIds: confirmedFiles } : {}),
      };
      await supersede(tx, proposal);
      await markApplied(
        tx,
        output,
        hasSportCorrection(trainingCommands) ||
          !!review.fueling ||
          !!planningScope(grantScopeSchema.parse(proposal.scope))?.workoutDates ||
          !!review.outcome ||
          !!review.weeklyBasis ||
          !!review.conditions ||
          requiresLiveStrengthGrant(proposal.context, trainingCommands) ||
          result.changes.some((c) => c.entity === 'objective' || c.entity === 'benchmark') ||
          !!comparison ||
          !!splitEvidence ||
          pastRaces.length > 0 ||
          results.length > 0 ||
          editsWorkoutFeedback(trainingCommands) ||
          links.some((c) => isRouteImport(c.route)) ||
          !!workoutFiles?.libraryRevisions,
      );
      return output;
    });
  };
  return withRecordedRoutes(apply, () => activeRouteApproval(input));
}

async function rejectActive(tx: Transaction, ids: string[]) {
  // Both rejection and application hold the domain write lock before touching any proposal.
  const changed =
    await tx`update host.proposals set status='rejected', decided_at=statement_timestamp()
   where id=any(${ids}::uuid[]) and status='pending' and ${unexpired(tx, true)} returning id`;
  if (changed.length) await clearInactiveFiles(tx);
  return changed.length;
}
export async function rejectProposals(body: unknown, context?: OperationContext) {
  const { ids, idempotencyKey } = rejectProposalsSchema.parse(body);
  return transaction(async (tx) => {
    await requireDemoOwnership(tx, 'proposal', ids, context?.demoSessionHash);
    return idempotent(tx, idempotencyKey, { operation: 'reject-proposals', ids }, async () => {
      const changed = await rejectActive(tx, ids);
      assert(
        changed === ids.length,
        'proposal_changed',
        'A selected proposal changed or expired. Nothing was rejected. Refresh proposals and check your selection.',
        409,
      );
      return { ok: true };
    });
  });
}
export async function rejectProposal(body: unknown, context?: OperationContext) {
  const { id } = z.object({ id: z.uuid() }).parse(body);
  // Legacy owner clients expect success even when there is nothing left to reject.
  await transaction(async (tx) => {
    await requireDemoOwnership(tx, 'proposal', [id], context?.demoSessionHash);
    return rejectActive(tx, [id]);
  });
  return { ok: true };
}
export { undoChange, reviewProposal };

/** Owner-only detail operation; the external grant adapter does not expose it. */
export async function proposalDetails(body: unknown, context?: OperationContext) {
  const { id } = z.object({ id: z.uuid() }).parse(body);
  const sql = connection();
  const rows =
    await sql`select p.id,case when p.context->>'kind'='raceImport' then coalesce(p.result->'receipt',p.context->'projection') end as "raceImport",${sampleFlag(sql, sql`p.grant_id`)} as sample,(select decision from agent_bridge.coaching_decisions where proposal_id=p.id) as decision,p.context->>'coachingDecisionDigest' as checksum,p.context->'activityEvidence' as "activityEvidence",p.context->'strengthEvidence' as "strengthEvidence",p.context->'athleteReported' as "athleteReported",p.context->'comparisonEvidence' as "comparisonEvidence",p.context->'splitEvidence' as "splitEvidence",case when p.status='pending' and not (${unexpired(sql, false, true)}) then 'expired' else p.status end as status,p.digest,p.created_at,c.undone_at,p.summary,p.context ? 'workoutMatches' as "workoutMatches",case when p.status='applied' and p.context ? 'workoutMatches' then p.result->'changes' else p.changes end as changes,
      case when p.context ? 'reviewActions' or p.commands @> '[{"action":"workout.correctSport"}]'::jsonb then p.context - 'snapshot' end as "actionContext",
    case when p.context ? 'reviewActions' or p.commands @> '[{"action":"workout.correctSport"}]'::jsonb then p.commands end as "actionCommands",
    p.proposal_title as title,p.replaces,p.predecessors,p.superseded_by as "supersededBy",p.decided_at
      from host.proposals p left join host.changes c on c.id = (p.result->>'id')::uuid where p.id=${id}
      ${visibleGrant(sql, sql`p.grant_id`, context?.demoSessionHash)}`;
  const row = rows[0];
  assert(row, 'not_found', 'This proposal is unavailable.', 404);
  if (row.checksum || row.decision)
    assert(
      row.decision && row.checksum === digest(canonical(row.decision)),
      'digest_mismatch',
      'This decision has changed.',
      409,
    );
  let changes = row.raceImport ? [] : entityChangeSchema.array().parse(row.changes);
  const reviewActions = row.actionContext?.reviewActions;
  if (row.actionContext) {
    assert(reviewActions, 'proposal_changed', 'This proposal needs a fresh review.', 409);
    verifyContent({
      title: row.title,
      replaces: row.replaces,
      predecessors: row.predecessors,
      commands: row.actionCommands,
      changes: row.changes,
      summary: row.summary,
      digest: row.digest,
      context: row.actionContext,
      decision: row.decision,
    });
    changes = projectSportCorrections(changes, reviewActions);
  }
  const details = proposalDetailsSchema.parse({
    ...(row.workoutMatches && { workoutMatches: true }),
    ...(row.activityEvidence && { activityEvidence: row.activityEvidence }),
    ...(row.strengthEvidence ? { strengthEvidence: row.strengthEvidence } : {}),
    ...(row.athleteReported ? { athleteReported: true } : {}),
    ...(row.comparisonEvidence ? { comparisonEvidence: row.comparisonEvidence } : {}),
    ...(row.splitEvidence ? { splitEvidence: row.splitEvidence } : {}),
    ...(row.decision ? { coachingDecision: row.decision } : {}),
    id: row.id,
    ...(row.sample && { demoSample: true }),
    status: row.status,
    digest: row.digest,
    summary: row.summary,
    changes,
    ...(reviewActions && { reviewActions }),
    ...(row.raceImport && { raceImport: row.raceImport }),
    ...revisionFields({ title: row.title, replaces: row.replaces, predecessors: row.predecessors }),
    ...(row.supersededBy && { supersededBy: row.supersededBy }),
    decidedAt: row.decided_at?.toISOString(),
    createdAt: row.created_at.toISOString(),
    ...(row.undone_at && { undoneAt: row.undone_at.toISOString() }),
    expiresAt: proposalExpiresAt(row.created_at),
    warnings: [],
  });
  // Do not serialize private legacy links, even on the owner review route.
  // Leave the stored content intact for digest checks and undo.
  for (const change of details.changes) {
    if (change.entity !== 'raceReview') continue;
    for (const side of ['before', 'after'] as const) {
      const review = change[side];
      if (review?.resultsUrl && !safeResultsUrl(review.resultsUrl)) {
        review.resultsUrl = null;
        details.withheldResultLinks = { ...details.withheldResultLinks, [side]: true };
      }
    }
  }
  return details;
}
