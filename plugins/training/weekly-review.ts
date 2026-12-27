import { loadSport } from './multisport';
import type { Transaction } from '../../packages/host/src/db';
import { weekTargets } from './phase-targets';
import {
  type HistoryRecordOf,
  type HistoryScope,
  type WeeklyReview,
  type WeeklyReviewQuery,
  type ObjectivePage,
  type WorkspaceState,
  isRest,
  periodSchema,
} from '@athlete-panel/contracts';
import { assert } from '../../packages/host/src/errors';
import { addDays, effectiveDate } from './dates';
import { countLimitations } from './reported-feedback';
import { possibleDuplicateWorkoutIds, sportBreakdown, sportVolume } from './summary';

type WorkoutRow = HistoryRecordOf<'workouts'>;
type Recording = HistoryRecordOf<'activities'>;
type Range = { from: string; to: string };
export function reviewWindow(
  weekStart: string,
  bounds: { from: string | null; to: string | null },
) {
  const weekEnd = addDays(weekStart, 6);
  const from = bounds.from && bounds.from > weekStart ? bounds.from : weekStart;
  const to = bounds.to && bounds.to < weekEnd ? bounds.to : weekEnd;
  return from > to
    ? null
    : { weekStart, weekEnd, from, to, partial: from !== weekStart || to !== weekEnd };
}

const within = ({ from, to }: Range, day?: string | null): day is string =>
  !!day && from <= day && day <= to;
const calendar = (day: string, id?: string) =>
  '/calendar?date=' + day + (id ? '&workout=' + encodeURIComponent(id) : '');

// Only cite an accepted objective that actually applies to one of the shared windows.
// The page digest also pins the selected plan, protocol, race and live source versions.
export function weeklyObjective(
  page: ObjectivePage,
  ref: NonNullable<WeeklyReviewQuery['objective']>,
  windows: Range[],
): NonNullable<WeeklyReview['basis']['objective']> {
  const row = page.objectives.find(({ objective }) => objective.id === ref.objectiveId);
  assert(
    row && row.evidenceStatus !== 'withheld',
    'forbidden',
    'Choose an objective with shared evidence.',
    403,
  );
  const { objective, evidenceStatus, ownerPath } = row;
  const { source, phaseId, title, startDate, reviewFrom, reviewDate } = objective;
  const sourceRevision =
    source?.kind === 'benchmark' ? source.ref.sourceRevision : (source?.sourceRevision ?? null);
  assert(
    evidenceStatus !== 'changed' &&
      objective.status === 'active' &&
      phaseId === page.phaseId &&
      phaseId === ref.phaseId &&
      page.phaseRevision === ref.phaseRevision &&
      objective.phaseRevision === page.phaseRevision &&
      objective.revision === ref.objectiveRevision &&
      sourceRevision === ref.sourceRevision &&
      page.contextDigest === ref.contextDigest,
    'stale_objective',
    'Refresh the phase, objective and supporting evidence.',
    409,
  );
  assert(
    windows.some(({ from, to }) => startDate <= to && reviewDate >= from),
    'out_of_scope',
    'Choose an objective relevant to a shared week.',
    403,
  );
  return {
    phaseId,
    phaseRevision: page.phaseRevision,
    objectiveId: objective.id,
    objectiveRevision: objective.revision,
    sourceRevision,
    title,
    startDate,
    reviewFrom,
    reviewDate,
    evidenceStatus,
    ownerPath,
  };
}

function session(row: WorkoutRow | Recording, date: string, workoutId?: string) {
  const d = row.data;
  return {
    id: row.id,
    revision: d.revision ?? null,
    title: d.title ?? null,
    date,
    sport: d.sport ?? null,
    sportSubgroup: d.subgroup ?? null,
    durationSeconds: d.durationSeconds ?? null,
    distanceMeters: d.distanceMeters ?? null,
    ownerPath: calendar(date, workoutId),
  };
}

export function weeklyPrescriptions(workouts: WorkoutRow[], range: Range) {
  return workouts.flatMap((row) => {
    const d = row.data;
    if (d.kind === 'rest' || !within(range, d.scheduledDate)) return [];
    return [
      {
        ...session(row, d.scheduledDate, row.id),
        plannedElevationGainMeters: d.elevationMeters,
        status: d.completionStatus ?? 'pending',
        performedDate: d.performedDate ?? null,
      },
    ];
  });
}

export function prescribedRest(workouts: WorkoutRow[], range: Range) {
  return workouts.flatMap(({ id, data: d }) =>
    d.kind === 'rest' && within(range, d.scheduledDate)
      ? [{ id, revision: d.revision, date: d.scheduledDate }]
      : [],
  );
}

/** Input rows have already passed historical date, category and field checks. */
export function reviewTrainingWeek(
  range: NonNullable<ReturnType<typeof reviewWindow>>,
  today: string,
  scope: HistoryScope,
  workouts: WorkoutRow[],
  recordings: Recording[],
) {
  const training = scope.categories.includes('training');
  const activities = scope.categories.includes('activities');
  const planned = weeklyPrescriptions(workouts, range);
  const restDates = [...new Set(prescribedRest(workouts, range).map((r) => r.date))].sort();
  const performed = workouts.filter(
    ({ data: d }) =>
      d.kind !== 'rest' &&
      within(range, d.performedDate) &&
      (d.completionStatus === 'completed' || d.completionStatus === 'partial'),
  );
  const linked = new Map(
    performed.flatMap((row) => (row.data.activityId ? [[row.data.activityId, row] as const] : [])),
  );
  const manual = performed.flatMap((row) => {
    const d = row.data;
    if (d.completionSource !== 'manual') return [];
    return [
      {
        ...session(row, d.performedDate!, row.id),
        localDate: d.performedDate!,
        source: 'manual' as const,
        scheduledDate: d.scheduledDate ?? null,
        workoutId: row.id,
        status: d.completionStatus ?? 'unknown',
        durationSeconds: d.actualDurationSeconds ?? null,
        distanceMeters: d.actualDistanceMeters ?? null,
        elevationMeters: d.actualElevationGainMeters,
      },
    ];
  });
  // Activity Records has already reconciled provider identities. Never add link snapshots.
  const byId = new Map<string, Recording>();
  for (const record of recordings) {
    const previous = byId.get(record.id);
    if (!previous || (record.data.revision ?? 0) > (previous.data.revision ?? 0))
      byId.set(record.id, record);
  }
  const imported = [...byId.values()].map((row) => {
    const w = linked.get(row.id);
    const resolution = row.data.sportResolution;
    return {
      ...session(row, row.date),
      localDate: row.date,
      source: 'activity' as const,
      sportResolution:
        resolution === 'unresolved' || (!resolution && row.data.sport === 'other')
          ? ('unresolved' as const)
          : ('resolved' as const),
      elevationMeters: row.data.elevationMeters,
      ...(training && {
        workoutId: w?.id ?? null,
        scheduledDate: w?.data.scheduledDate ?? null,
        status: w?.data.completionStatus ?? undefined,
      }),
    };
  });
  const actual = [...manual, ...imported].sort(
    (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id),
  );
  const seen = new Set([...planned, ...actual].map((s) => s.date).concat(restDates));
  const daysWithoutRecords: string[] = [];
  for (let day = range.from; day <= range.to; day = addDays(day, 1))
    if (!seen.has(day)) daysWithoutRecords.push(day);
  const basis: WeeklyReview['basis'] = {
    ...range,
    inProgress: today >= range.weekStart && today <= range.weekEnd,
    training,
    activities,
    planned: training ? sportVolume(planned, true) : null,
    actual: sportVolume(actual, false),
    skipped: training ? planned.filter((s) => s.status === 'skipped').length : null,
    partialSessions: training ? planned.filter((s) => s.status === 'partial').length : null,
    possibleDuplicateWorkoutIds: possibleDuplicateWorkoutIds(
      manual,
      imported.filter((a) => !a.workoutId),
    ),
    daysWithoutRecords,
    calendarPath: calendar(range.from),
  };
  return {
    basis,
    sports: sportBreakdown(planned, actual)
      .filter((s) => !s.sportSubgroup)
      .map((s) => ({ ...s, planned: training ? s.planned : null })),
    ...(training && { plannedSessions: planned, restDates }),
    recordedSessions: actual,
    ...(training &&
      scope.includeFollowUp && {
        limitations: countLimitations(performed.map((r) => r.data.feedback?.limiters)),
      }),
  };
}

export function plannedWeekChange(before: WorkspaceState, after: WorkspaceState, range: Range) {
  const selected = (state: WorkspaceState) =>
    state.workouts.filter((w) => !isRest(w) && within(range, effectiveDate(w, state.plans)));
  const current = selected(before),
    revised = selected(after);
  const groups = new Map<string, { sport: string; sportSubgroup: string | null }>();
  for (const w of [...current, ...revised]) {
    const { sport, sportSubgroup } = loadSport(w);
    groups.set(JSON.stringify([sport, sportSubgroup]), { sport, sportSubgroup });
  }
  const sports = [...groups.values()].sort(
    (a, b) =>
      a.sport.localeCompare(b.sport) ||
      (a.sportSubgroup ?? '').localeCompare(b.sportSubgroup ?? ''),
  );
  return {
    now: sportVolume(current, true),
    afterProposal: sportVolume(revised, true),
    sports: sports.map(({ sport, sportSubgroup }) => {
      const match = (w: WorkspaceState['workouts'][number]) =>
        w.sport === sport && loadSport(w).sportSubgroup === sportSubgroup;
      return {
        sport,
        sportSubgroup,
        now: sportVolume(current.filter(match), true),
        afterProposal: sportVolume(revised.filter(match), true),
      };
    }),
  };
}

// Planning already shares overlapping phases. A target belongs to the phase
// containing the first day of the week and cannot describe a clipped window.
export async function weeklyPhases(
  tx: Transaction,
  range: NonNullable<ReturnType<typeof reviewWindow>>,
) {
  const rows = await tx<
    { data: unknown }[]
  >`select data from training.records where kind='period' and not deleted
    and data->>'startDate'<=${range.to} and data->>'endDate'>=${range.from} order by id`;
  return rows.map(({ data }) => {
    const phase = periodSchema.parse(data);
    const { id, revision, name, role, focus, startDate, endDate } = phase;
    return {
      id,
      revision,
      name,
      role,
      focus,
      from: startDate < range.from ? range.from : startDate,
      to: endDate > range.to ? range.to : endDate,
      targets: range.partial ? null : weekTargets([phase], range.weekStart),
    };
  });
}
