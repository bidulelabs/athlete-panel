import {
  PROPOSAL_LIFETIME_MS,
  RACE_MATCH_BATCH_SIZE,
  assistantAccess,
  recommendedPermissions,
  effectiveAgentAccess,
  agentAccessSchema,
  grantScopeSchema,
  roleScopeSchema,
  pastRaceRange,
  type RoleScope,
  type GrantScope,
  type AgentRole,
  type proposalSubmissionSchema,
} from '@athlete-panel/contracts';
import { isRaceAnalysisEnabled } from '../../instance/race-context';
import { readRuntimePluginEnabled } from '../../packages/host/src/plugins';
import { canonical, digest } from '../../packages/host/src/crypto';
import { assert } from '../../packages/host/src/errors';
import { isPublicDemo } from '../../packages/host/src/public-demo';
import type { Transaction } from '../../packages/host/src/db';
import { proposalAccess } from './role-actions';

export function isRoleGrant(saved: unknown): saved is RoleScope {
  return typeof saved === 'object' && saved !== null && 'version' in saved && saved.version === 3;
}

export type RolePlugins = { race: boolean; garmin: boolean; activities: boolean };
export async function rolePlugins(tx: Transaction): Promise<RolePlugins> {
  return {
    race: isRaceAnalysisEnabled(),
    garmin: await readRuntimePluginEnabled('garmin', tx),
    activities: await readRuntimePluginEnabled('activity-records', tx),
  };
}

// Only the approved dates and resource selectors persist. Terms 1 includes future
// capabilities within the selected role. New categories of access need new terms.
export function projectRole(saved: RoleScope, plugins: RolePlugins) {
  const { role, approvedOn, history, planning, recordings, files, races, pastRaces, injuries } =
    roleScopeSchema.parse(saved);
  const full = role === 'Full coaching';
  const race = full && plugins.race;
  const rights = recommendedPermissions(role, false, race, plugins.garmin && plugins.activities);
  rights.workoutDates = !!planning?.workoutDates;
  // Older history and matching selections can be different. A longer history
  // list must never expand matching to 'all' or be silently truncated.
  const matching = race && (saved.matchingRaceIds ?? pastRaces?.raceIds);
  rights.allPastRaces = matching === 'all';
  rights.activityComparisons = !!recordings && plugins.activities;
  const categories = history.categories.filter((c) => c !== 'activities' || plugins.activities);
  const selected = race && pastRaces;
  const manage =
    selected &&
    selected.raceIds === 'all' &&
    pastRaceRange(selected.creation ?? selected, approvedOn);
  const access = assistantAccess({
    profile: role,
    rights,
    history: { from: history.from, to: history.to },
    categories,
    weekStartsOn: history.weekStartsOn,
    planning: planning ? { from: planning.from, to: planning.to } : { from: approvedOn, to: null },
    today: approvedOn,
    recordings,
    workoutDates: planning?.workoutDates ?? undefined,
    injuries,
    sharedFiles: files === 'all' ? [] : files,
    races: race && races ? { raceIds: races } : undefined,
    pastRaceIds:
      matching && matching !== 'all' && matching.length <= RACE_MATCH_BATCH_SIZE ? matching : [],
    raceHistory: selected
      ? {
          from: selected.from,
          to: selected.to,
          raceIds: selected.raceIds,
          read: true,
          ...(manage && { managePastRaces: { from: manage.from, to: manage.to } }),
          raceIntake: { read: true },
          raceFeedback: { read: true, propose: true },
          raceResults: { read: true, propose: true, structured: true, published: true },
          raceLessons: { propose: true },
          raceAnalysis: { read: true, intervals: true, splits: true },
          raceSensors: { read: true, intervals: true, splits: true },
        }
      : null,
  });
  if (!categories.length && !selected) access.history = null;
  if (!access.history && !access.planning) return null;
  return agentAccessSchema.parse(access);
}

export async function approvedGrant(tx: Transaction, saved: unknown): Promise<GrantScope> {
  if (!isRoleGrant(saved)) return grantScopeSchema.parse(saved);
  assert(!isPublicDemo(), 'forbidden', 'Private role access is unavailable in the demo.', 403);
  const access = projectRole(saved, await rolePlugins(tx));
  assert(access, 'forbidden', 'The shared data source is disabled.', 403);
  return access;
}
export async function resolveGrant(tx: Transaction, saved: unknown, today: string) {
  return effectiveAgentAccess(await approvedGrant(tx, saved), today);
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
  if (!isRoleGrant(saved)) return;
  const { role } = roleScopeSchema.parse(saved);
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
export async function scopeRevision(tx: Transaction, saved: unknown) {
  return digest(
    canonical(isRoleGrant(saved) ? { saved, access: await approvedGrant(tx, saved) } : saved),
  );
}

export async function bindProposal(tx: Transaction, id: string, saved: unknown) {
  if (!isRoleGrant(saved)) return;
  await tx`delete from agent_bridge.proposal_access where expires_at<=now()`;
  await tx`insert into agent_bridge.proposal_access(proposal_id,revision,expires_at)
  select id,${await scopeRevision(tx, saved)},created_at+${PROPOSAL_LIFETIME_MS}*interval '1 millisecond' from host.proposals where id=${id}`;
}
export async function currentProposal(tx: Transaction, id: string, saved: unknown) {
  if (!isRoleGrant(saved)) return true;
  const [row] = await tx`select 1 from agent_bridge.proposal_access where proposal_id=${id}
  and revision=${await scopeRevision(tx, saved)} and expires_at>clock_timestamp()`;
  return !!row;
}

export async function recordDecision(
  tx: Transaction,
  grantId: string,
  saved: RoleScope,
  reason: 'pairing' | 'switch' | 'workout-dates',
) {
  const scope = roleScopeSchema.parse(saved);
  const access = await approvedGrant(tx, scope);
  await tx`insert into agent_bridge.role_approvals(id,grant_id,receipt)
 values(${scope.decisionId},${grantId},${tx.json({ reason, scope, access })})`;
}
