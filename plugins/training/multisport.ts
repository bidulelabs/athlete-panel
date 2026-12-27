import {
  type HistoryRecordOf,
  type HistoryScope,
  type LoadPeriod,
  type Profile,
  type SportLoad,
  type SportSelection,
  isUnresolvedActivitySport,
} from '@athlete-panel/contracts';
import { sessionLoad, type HeartRateRange } from './session-load';
import { sportVolume, total } from './summary';
import type { reviewTrainingWeek } from './weekly-review';

export function periodChange(current: LoadPeriod, previous: LoadPeriod) {
  function difference(
    key: 'elevationMeters' | 'runningDescentMeters' | 'enduranceSeconds' | 'runningSeconds',
  ) {
    const a = previous[key],
      b = current[key];
    return current.possibleDuplicateWorkoutIds.length ||
      previous.possibleDuplicateWorkoutIds.length ||
      !a.knownCount ||
      !b.knownCount ||
      a.missingCount ||
      b.missingCount ||
      a.value === null ||
      b.value === null
      ? null
      : b.value - a.value;
  }
  return {
    elevationMeters: difference('elevationMeters'),
    runningDescentMeters: difference('runningDescentMeters'),
    enduranceSeconds: difference('enduranceSeconds'),
    runningSeconds: difference('runningSeconds'),
  };
}

type Reading = SportLoad['recordings'][number];
export type ReviewedWeek = {
  facts: ReturnType<typeof reviewTrainingWeek>;
  workouts: HistoryRecordOf<'workouts'>[];
  activities: HistoryRecordOf<'activities'>[];
};

// Keep subtypes that describe distinct activities. Road, trail and indoor variants
// of one sport share a row. Never guess a sport from a title or a heart rate.
export function loadSport(item: SportSelection) {
  const sport = item.sport ?? 'other';
  const unresolved = isUnresolvedActivitySport(item) || !item.sport;
  const sportSubgroup = [
    'winter_sports',
    'fitness_equipment',
    'water_sports',
    'para_sports',
    'other',
  ].includes(sport)
    ? (item.sportSubgroup ?? null)
    : null;
  const endurance =
    !unresolved &&
    (['running', 'cycling', 'swimming', 'walking', 'hiking'].includes(sport) ||
      [
        'backcountry_skiing',
        'cross_country_skiing_ws',
        'skate_skiing_ws',
        'indoor_rowing',
        'rowing_v2',
        'wheelchair_push_run',
        'wheelchair_push_walk',
      ].includes(sportSubgroup ?? ''));
  return {
    sport,
    sportSubgroup,
    sportResolution: unresolved ? ('unresolved' as const) : ('resolved' as const),
    endurance,
  };
}

export function profileRange(
  profile: Profile | null,
  scope: HistoryScope,
): HeartRateRange | undefined {
  if (!scope.categories.includes('context') || !scope.categories.includes('activities')) return;
  const { restingHeartRateBpm, maxHeartRateBpm } = profile ?? {};
  if (restingHeartRateBpm && maxHeartRateBpm && maxHeartRateBpm > restingHeartRateBpm)
    return { restingHeartRateBpm, maxHeartRateBpm };
}

function coverage(rows: Reading[], scope: HistoryScope, limits?: HeartRateRange) {
  const training = scope.categories.includes('training');
  return {
    ...(scope.categories.includes('activities') && {
      heartRateSessions: rows.filter((r) => r.averageHeartRateBpm != null).length,
    }),
    ...(limits && { estimatedTrimp: total(rows.map((r) => r.estimatedTrimp ?? null)) }),
    ...(training &&
      scope.includePerformedExercises && {
        performedSets: total(rows.map((r) => r.performedSets ?? null)),
      }),
    ...(training &&
      scope.includeFollowUp && {
        reports: {
          feelings: rows.filter((r) => r.feeling != null).length,
          hard: rows.filter((r) => r.feeling === 'hard' || r.feeling === 'very hard').length,
          rpe: rows.filter((r) => r.rpe != null).length,
        },
      }),
  };
}

function workoutDetails(w: HistoryRecordOf<'workouts'>['data'], scope: HistoryScope) {
  return {
    workoutRevision: w.revision,
    ...(scope.includePerformedExercises && { performedSets: w.performedSets ?? null }),
    ...(scope.includeFollowUp && { feeling: w.feedback?.feeling ?? null, rpe: w.rpe ?? null }),
  };
}

function recordings(
  { facts, workouts, activities }: ReviewedWeek,
  scope: HistoryScope,
  limits?: HeartRateRange,
) {
  const linked = new Map(workouts.map((r) => [r.id, r.data]));
  const key = (id: string, revision: number | null | undefined, date: string) =>
    JSON.stringify([id, revision, date]);
  const activity = new Map(activities.map((r) => [key(r.id, r.data.revision, r.date), r.data]));
  return facts.recordedSessions.map((s) => {
    const a = s.source === 'activity' ? activity.get(key(s.id, s.revision, s.date)) : undefined;
    const w = s.workoutId ? linked.get(s.workoutId) : undefined;
    const averageHeartRateBpm = a?.averageHeartRateBpm ?? null;
    const { source, id, revision, date, ownerPath, title, durationSeconds, distanceMeters } = s;
    const row: Reading = {
      source,
      id,
      revision,
      date,
      ownerPath,
      title,
      durationSeconds,
      distanceMeters,
      subgroup: s.sportSubgroup,
      elevationMeters: s.elevationMeters ?? null,
      elevationLossMeters: a?.elevationLossMeters ?? null,
      ...(a && {
        provider: a.provider,
        combinedWith: a.combinedWith,
        averageHeartRateBpm,
        zoneSource: a.zoneSource,
      }),
      ...(limits && {
        estimatedTrimp: sessionLoad({ averageHeartRateBpm, durationSeconds }, limits),
      }),
      ...(w && {
        workoutId: s.workoutId!,
        ...workoutDetails(w, scope),
      }),
    };
    return { ...loadSport(s), row };
  });
}

export function loadPeriod(
  week: ReviewedWeek,
  scope: HistoryScope,
  limits?: HeartRateRange,
): LoadPeriod {
  const {
    facts: { basis, plannedSessions = [] },
  } = week;
  const actual = recordings(week, scope, limits);
  const rows = actual.map((a) => a.row);
  const running = actual.filter((a) => a.sport === 'running' && a.endurance).map((a) => a.row);
  const groups = new Map<
    string,
    ReturnType<typeof loadSport> & { planned: typeof plannedSessions; rows: Reading[] }
  >();
  function group(item: SportSelection) {
    const sport = loadSport(item);
    const key = JSON.stringify(sport);
    if (!groups.has(key)) groups.set(key, { ...sport, planned: [], rows: [] });
    return groups.get(key)!;
  }
  for (const s of plannedSessions) group(s).planned.push(s);
  for (const s of actual) group(s).rows.push(s.row);
  const sports = Array.from(groups.values(), ({ planned, rows, ...sport }) => ({
    ...sport,
    planned: basis.training ? sportVolume(planned, true) : null,
    actual: sportVolume(
      rows.map((r) => ({ ...r, sport: sport.sport })),
      false,
    ),
    ...coverage(rows, scope, limits),
    recordings: rows,
  }));
  const { from, to, daysWithoutRecords, possibleDuplicateWorkoutIds } = basis;
  return {
    from,
    to,
    daysWithoutRecords,
    possibleDuplicateWorkoutIds,
    sessions: rows.length,
    durationSeconds: basis.actual.durationSeconds,
    enduranceSeconds: total(actual.filter((a) => a.endurance).map((a) => a.row.durationSeconds)),
    runningSeconds: total(running.map((r) => r.durationSeconds)),
    elevationMeters: basis.actual.elevationMeters,
    runningDescentMeters: total(running.map((r) => r.elevationLossMeters)),
    ...coverage(rows, scope, limits),
    sports,
  };
}
