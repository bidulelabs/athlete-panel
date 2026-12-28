import { approvedGrant } from './role-policy';
import {
  effectiveAgentAccess,
  includesAgentDate,
  planningScope,
  readableActivityDates,
  type Command,
  type AgentCommand,
  type HistoryScope,
  planningWindowSchema,
  type GrantScope,
  type PlanningScope,
  type PlanningWindow,
  type WorkspaceState,
  workoutSchema,
} from '@athlete-panel/contracts';
import { loadProfile, loadWorkspace, repositories } from '../../instance/services';
import type { Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import { addDays, todayInTimeZone } from '../training/public/shared';
import { calendarTrainingSelection } from '../training/public/server';
import { planningSelection } from './connection-periods';

export async function effectiveGrant(tx: Transaction, saved: unknown): Promise<GrantScope> {
  const access = await approvedGrant(tx, saved);
  if (!planningScope(access)?.workoutDates) return access;
  return effectiveAgentAccess(access, todayInTimeZone((await loadProfile(tx))?.timezone));
}

export function resolveWorkoutWindow(
  scope: PlanningScope,
  today: string,
  requested?: PlanningWindow,
) {
  const dates = scope.workoutDates;
  if (!dates) {
    assert(!requested, 'invalid_window', 'This connection uses its original planning dates.', 400);
    return undefined;
  }
  if (requested) {
    const window = planningWindowSchema.parse(requested);
    assert(
      includesAgentDate(dates, window.from) && includesAgentDate(dates, window.to),
      'out_of_scope',
      'Choose a workout window within the approved dates.',
      403,
    );
    return window;
  }
  // Keep the first view useful even when the owner chose a wholly past or future range.
  const anchor =
    dates.from && today < dates.from ? dates.from : dates.to && today > dates.to ? dates.to : today;
  const from = anchor < '0001-01-29' ? '0001-01-01' : addDays(anchor, -28);
  const to = anchor > '9999-10-01' ? '9999-12-31' : addDays(anchor, 91);
  return {
    from: dates.from && dates.from > from ? dates.from : from,
    to: dates.to && dates.to < to ? dates.to : to,
  };
}

/** Reuse the exact requested dates at submission, review and Apply, including across midnight. */
export async function planningWorkspace(
  tx: Transaction,
  scope: PlanningScope,
  window?: PlanningWindow,
  planIds: string[] = [],
) {
  if (!scope.workoutDates) return loadWorkspace(tx, planningSelection(scope));
  assert(window, 'stale_context', 'Refresh workout dates before proposing changes.', 409);
  resolveWorkoutWindow(scope, scope.from, window);
  const trainingSelection = await calendarTrainingSelection(tx, window, [], false, {
    planIds,
    raceIds: scope.raceIds,
  });
  assert(
    trainingSelection.workout.length <= 1500,
    'context_too_large',
    'Choose a shorter workout window. Browse older workouts with history records.',
    413,
  );
  return loadWorkspace(tx, window, { trainingSelection });
}

// Complete only the totals for the owner's calendar or an independently
// authorized weekly review. Never add these rows to the read or simulation.
export async function loadComparisonStates(
  tx: Transaction,
  window: PlanningWindow | undefined,
  range: PlanningWindow,
  before: WorkspaceState,
  after: WorkspaceState,
): Promise<[WorkspaceState, WorkspaceState]> {
  if (!window || (window.from <= range.from && window.to >= range.to)) return [before, after];
  const known = new Set(before.workouts.map((w) => w.id));
  const selection = await calendarTrainingSelection(tx, range, [], false);
  const ids = selection.workout.filter((id) => !known.has(id));
  if (!ids.length) return [before, after];
  const rows = await repositories.workout.select('workout', { ids }, tx);
  const unchanged = rows.map((row) => workoutSchema.parse(row));
  const complete = (state: WorkspaceState) => ({
    ...state,
    workouts: [...state.workouts, ...unchanged],
  });
  return [complete(before), complete(after)];
}

export function windowScope(
  scope: PlanningScope,
  window: PlanningWindow | undefined,
  history: HistoryScope | null,
): PlanningScope {
  if (!window || !scope.workoutDates) return scope;
  return {
    ...scope,
    workoutDates: window,
    includeNotes:
      scope.includeNotes && (!history || window.from > history.to || history.includeNotes),
  };
}

// Route candidates in a planning read use the same bounded evidence as other recordings.
export function routeActivityDates(access: GrantScope, window?: PlanningWindow) {
  const allowed = readableActivityDates(access);
  if (!window) return allowed;
  return allowed.flatMap((dates) => {
    const from = dates.from && dates.from > window.from ? dates.from : window.from;
    const to = dates.to && dates.to < window.to ? dates.to : window.to;
    return from <= to ? [{ from, to }] : [];
  });
}

export function affectedPlans(commands: readonly (Command | AgentCommand)[]) {
  return commands.flatMap((c) => (c.action.startsWith('plan.') && 'id' in c ? [c.id] : []));
}
