import {
  PROPOSAL_LIFETIME_MS,
  RACE_MATCH_BATCH_SIZE,
  comparisonSensorSchema,
  yearBeforeInclusive,
  type GrantScope,
  effectiveAgentAccess,
  agentAccessSchema,
  roleScopeSchema,
  type PlanningScope,
  type RoleScope,
  type HistoryScope,
  type AgentRole,
  type proposalSubmissionSchema,
} from '@athlete-panel/contracts';
import { isRaceAnalysisEnabled } from '../../instance/race-context';
import { readRuntimePluginEnabled } from '../../packages/host/src/plugins';
import { canonical, digest } from '../../packages/host/src/crypto';
import { assert } from '../../packages/host/src/errors';
import { isPublicDemo } from '../../packages/host/src/public-demo';
import type { Transaction } from '../../packages/host/src/db';
import { addDays, todayInTimeZone } from '../training/public/shared';
import { loadProfile } from '../../instance/services';
import { proposalAccess } from './role-actions';

export function approvedRole(saved: unknown) {
  const role = roleScopeSchema.safeParse(saved);
  assert(
    role.success && role.data.demo === isPublicDemo(),
    'invalid_grant',
    'Connect again on this instance.',
    401,
  );
  return role.data;
}

type RolePlugins = { race: boolean; garmin: boolean; activities: boolean };
export async function rolePlugins(tx: Transaction): Promise<RolePlugins> {
  return {
    race: isRaceAnalysisEnabled(),
    garmin: await readRuntimePluginEnabled('garmin', tx),
    activities: await readRuntimePluginEnabled('activity-records', tx),
  };
}

function raceHistory(
  selected: NonNullable<RoleScope['pastRaces']>,
  today: string,
  activities: boolean,
): NonNullable<HistoryScope['raceHistory']> {
  const { from, to, raceIds } = selected;
  const manage = raceIds === 'all' && from < today;
  return {
    from,
    to,
    raceIds,
    read: true,
    ...(manage && { managePastRaces: { from, to: to < today ? to : addDays(today, -1) } }),
    raceIntake: { read: true },
    raceFeedback: { read: true, propose: true },
    raceResults: { read: true, propose: true, structured: true, published: true },
    raceLessons: { propose: true },
    ...(activities && {
      raceAnalysis: { read: true, intervals: true, splits: true },
      raceSensors: { read: true, intervals: true, splits: true },
    }),
  };
}

function planningForRole(scope: RoleScope, plugins: RolePlugins): PlanningScope | null {
  if (scope.role === 'Analyse') return null;
  const { approvedOn, injuries, workoutDates, files, races } = scope;
  const full = scope.role === 'Full coaching';
  const privateCoach = full && !scope.demo;
  return {
    from: approvedOn,
    to: null,
    allowEventCreation: true,
    allowPhaseChanges: true,
    includeCoachingHistory: full,
    allowCoachingDecision: full,
    includeEquipmentPreferences: full,
    allowEquipmentPreferences: full,
    includeCoachingPreferences: full,
    allowCoachingPreferences: full,
    allowProfileChanges: full,
    includeNotes: full,
    allowWorkoutLogs: full,
    allowStrengthLogs: full,
    includeFollowUp: full,
    allowFeedback: full,
    ...(full && {
      injuryManagement: {
        ...(injuries ?? { from: yearBeforeInclusive(approvedOn), to: approvedOn }),
        create: true,
        progress: true,
        correct: true,
        resolve: true,
        delete: true,
      },
    }),
    ...(privateCoach && {
      workoutDates,
      ...(plugins.activities && plugins.garmin && { allowWorkoutActivityLinks: true }),
      allowWorkoutSportCorrections: true,
      objectives: { read: true, propose: true, outcomes: true },
      ...(files && {
        workoutFiles:
          files === 'all'
            ? { shared: [], library: true, manage: true }
            : { shared: files, manage: true },
      }),
      ...(plugins.race &&
        races && {
          raceIds: races,
          includeRehearsals: true,
          includeRaceLessons: true,
          allowNutritionChanges: true,
          allowRaceScenarios: true,
        }),
    }),
  };
}

// A stored approval contains the owner's selections. Only this projection
// translates those selections and enabled plugins into domain capabilities.
export function projectRole(scope: RoleScope, plugins: RolePlugins): GrantScope {
  const { role, demo, weekStartsOn, recordings, pastRaces, approvedOn } = scope;
  const full = role === 'Full coaching',
    privateCoach = full && !demo;
  const categories: HistoryScope['categories'] = ['health', 'training', 'context'];
  if (plugins.activities) categories.unshift('activities');
  const past = privateCoach && plugins.race && pastRaces;
  const match =
    past &&
    plugins.activities &&
    (past.raceIds === 'all' || past.raceIds.length <= RACE_MATCH_BATCH_SIZE);
  const history: HistoryScope = {
    from: null,
    to: approvedOn,
    weekStartsOn,
    categories,
    includePerformedExercises: true,
    includeNotes: full,
    includeFollowUp: full,
    ...(privateCoach && {
      conditions: { read: true, propose: true },
      benchmarks: { results: true, define: true, link: true, schedule: true },
      ...(plugins.activities &&
        recordings && {
          activityComparisons: {
            ...((recordings === 'all' ||
              recordings.some((r) => r.sensors.includes('heartRate'))) && {
              heartRateReadings: true,
            }),
            gpsCoordinates: true,
            recordings,
            sensors: [...comparisonSensorSchema.options],
          },
        }),
    }),
    ...(past && { raceHistory: raceHistory(past, approvedOn, plugins.activities) }),
    ...(match && { raceMatching: { raceIds: past.raceIds, propose: true, importRoutes: true } }),
  };
  const planning = planningForRole(scope, plugins);
  return agentAccessSchema.parse({
    version: 2,
    history,
    planning,
    ...((past || planning?.raceIds?.length) && { raceProposalStatus: true }),
  });
}

export async function approvedGrant(tx: Transaction, saved: unknown) {
  const scope = approvedRole(saved);
  return projectRole(scope, await rolePlugins(tx));
}
async function projectDates(tx: Transaction, access: GrantScope, today?: string) {
  if (!access.planning?.workoutDates) return access;
  return effectiveAgentAccess(access, today ?? todayInTimeZone((await loadProfile(tx))?.timezone));
}
export async function effectiveGrant(tx: Transaction, saved: unknown) {
  return projectDates(tx, await approvedGrant(tx, saved));
}
export function roleAllows(role: AgentRole, action: string) {
  if (role === 'Analyse' || !Object.hasOwn(proposalAccess, action)) return false;
  return (
    role === 'Full coaching' ||
    (role === 'Plan' && proposalAccess[action as keyof typeof proposalAccess] === 'planning')
  );
}
export function requireRoleProposal(
  saved: unknown,
  input: (typeof proposalSubmissionSchema)['_output'],
) {
  const { role } = approvedRole(saved);
  const extras =
    input.workoutMatches ||
    input.libraryRevisions ||
    input.attachments ||
    input.deleteUnusedFileIds ||
    input.coachingDecision;
  assert(
    role !== 'Analyse' &&
      (role === 'Full coaching' || (!extras && input.commands.length > 0)) &&
      input.commands.every((c) => roleAllows(role, c.action)),
    'forbidden',
    'This proposal includes an action outside the approved role.',
    403,
  );
}
// An ordinary midnight rollover refreshes history and its citations independently.
// A different approval or a changed plugin projection invalidates every draft.
export async function resolveProposalAccess(tx: Transaction, saved: unknown, today?: string) {
  const approved = await approvedGrant(tx, saved);
  return {
    access: await projectDates(tx, approved, today),
    accessDigest: digest(canonical({ saved, access: approved })),
  };
}

export async function bindProposal(tx: Transaction, id: string, accessDigest: string) {
  await tx`delete from agent_bridge.proposal_access where expires_at<=now()`;
  await tx`insert into agent_bridge.proposal_access(proposal_id,revision,expires_at)
  select id,${accessDigest},created_at+${PROPOSAL_LIFETIME_MS}*interval '1 millisecond' from host.proposals where id=${id}`;
}
export async function currentProposal(tx: Transaction, id: string, accessDigest: string) {
  const [row] = await tx`select 1 from agent_bridge.proposal_access where proposal_id=${id}
  and revision=${accessDigest} and expires_at>clock_timestamp()`;
  return !!row;
}

export async function recordDecision(
  tx: Transaction,
  grantId: string,
  saved: RoleScope,
  reason: 'pairing' | 'workout-dates',
  preview?: GrantScope,
) {
  const scope = approvedRole(saved);
  const access = preview ?? (await approvedGrant(tx, scope));
  await tx`insert into agent_bridge.role_approvals(id,grant_id,receipt)
 values(${scope.decisionId},${grantId},${tx.json({ reason, scope, access })})`;
}
