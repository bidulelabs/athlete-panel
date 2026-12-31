import {
  isRest,
  type PlannedLoad,
  type ProposalDetails,
  type WorkspaceState,
} from '@athlete-panel/contracts';
import type { WeekStartsOn } from '../../packages/ui/src/calendar-dates';
import {
  addDays,
  scheduleDate,
  sessionVolume,
  total,
  type MetricTotal,
} from '../training/public/shared';
import { groupChangesByWeek, withPlanScheduleDates } from './proposal-weeks';

type Duration = number | null | undefined | MetricTotal;

function knownSeconds(duration: Duration) {
  if (duration == null || typeof duration === 'number') return duration;
  return duration.missingCount ? null : duration.value;
}

export function durationDelta(now: Duration, proposed: Duration) {
  const before = knownSeconds(now);
  const after = knownSeconds(proposed);
  return before == null || after == null ? null : after - before;
}

const lastSupportedDate = '9999-12-31';
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);
export const lastDateOfWeek = (weekStart: string) =>
  addDays(weekStart, Math.min(6, daysBetween(weekStart, lastSupportedDate)));

// Index the two owner snapshots by scheduled day. Use Training's planned
// sessions and coverage rules for both scales, including unchanged workouts.
function plannedDays(state: WorkspaceState) {
  const days = new Map<string, WorkspaceState['workouts']>();
  for (const workout of state.workouts) {
    if (isRest(workout)) continue;
    const date = scheduleDate(workout.schedule, state.plans);
    if (!date) continue;
    const sessions = days.get(date) ?? [];
    sessions.push(workout);
    days.set(date, sessions);
  }
  const sessionsOn = (date: string) => days.get(date) ?? [];
  return {
    week: (dates: string[]) => sessionVolume(dates.flatMap(sessionsOn)),
    duration: (date: string) => total(sessionsOn(date).map((w) => w.durationSeconds)),
  };
}

export function plannedLoadOfProposal(
  saved: WorkspaceState,
  afterProposal: WorkspaceState,
  changes: ProposalDetails['changes'],
  weekStartsOn: WeekStartsOn,
): PlannedLoad {
  const movedOutWorkouts = changes.flatMap((change) => {
    if (change.entity !== 'workout' || !change.before || !change.after) return [];
    const date = scheduleDate(change.before.schedule, saved.plans);
    return date && date !== scheduleDate(change.after.schedule, afterProposal.plans)
      ? [{ workoutId: change.id, date }]
      : [];
  });
  const weeks = groupChangesByWeek(
    withPlanScheduleDates(changes),
    weekStartsOn,
    movedOutWorkouts.map(({ date }) => date),
  ).flatMap(({ weekStart }) => (weekStart ? [weekStart] : []));
  const current = plannedDays(saved);
  const proposed = plannedDays(afterProposal);
  return {
    weeks: weeks.map((weekStart) => {
      const length = daysBetween(weekStart, lastDateOfWeek(weekStart)) + 1;
      const dates = Array.from({ length }, (_, index) => addDays(weekStart, index));
      const now = current.week(dates);
      const afterProposal = proposed.week(dates);
      // Include only affected weeks, even for moves across long gaps. A week
      // with only notes still has a place in a multi-week comparison.
      const dailyDurationSeconds =
        weeks.length > 1 || now.sessions || afterProposal.sessions
          ? dates.map((date) => ({
              date,
              now: current.duration(date),
              afterProposal: proposed.duration(date),
            }))
          : undefined;
      return { weekStart, now, afterProposal, dailyDurationSeconds };
    }),
    movedOutWorkouts,
  };
}
