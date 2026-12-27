import {
  canLinkSport,
  validSportSelection,
  type Activity,
  type Workout,
  type WorkspaceState,
} from '@athlete-panel/contracts';
import { isLinkableWorkout, matchingDate } from './activity-matching';
import { effectiveDate } from './dates';
import { total, type TrainingSummary } from './summary';

type Sport = { sport: string | null; sportSubgroup: string | null };
type Target = { workoutId: string; expectedRevision: number };
export type GarminMatchTarget = Target & {
  /** The result of Training's correction check, never inferred from an activity title. */
  finalSport?: Sport;
};

// Only the authorized, normalized records for this read. Occupancy can include
// links outside the visible workouts without disclosing their owners.
export type GarminMatchEvidence = Pick<WorkspaceState, 'workouts' | 'plans' | 'activities'> & {
  from: string;
  to: string;
  today: string;
  occupiedActivityIds: ReadonlySet<string>;
};

export type GarminMatchChoice = Target &
  (
    | { kind: 'skip' }
    | { kind: 'link'; activityId: string; activityRevision: number; finalSport: Sport }
  );

export type GarminMeasurements = Pick<
  Activity,
  'durationSeconds' | 'distanceMeters' | 'elevationMeters'
>;
type Recording = GarminMeasurements &
  Pick<Activity, 'id' | 'revision' | 'title' | 'localDate' | 'startedAt'> &
  Sport;
export type GarminCandidate = Recording & {
  exclusion: 'linked' | 'claimed' | 'sport' | null;
  durationDifferenceSeconds: number | null;
  distanceDifferenceMeters: number | null;
};

export type GarminMatch = Target & {
  title: string;
  date: string;
  plannedDate: string;
  planned: GarminMeasurements & Sport;
  finalSport: Sport;
  manual:
    | (GarminMeasurements & { status: 'partial' | 'completed'; reason: string; rpe: number | null })
    | null;
  candidates: GarminCandidate[];
  selected: GarminCandidate | null;
  status: 'selected' | 'choose' | 'excluded' | 'skipped' | 'stale';
};

function sportOf(value: Pick<Workout, 'sport' | 'sportSubgroup'>): Sport {
  return { sport: value.sport, sportSubgroup: value.sportSubgroup ?? null };
}

function difference(value: number | null, reference: number | null | undefined) {
  return value == null || reference == null ? null : value - reference;
}

export function chooseGarminMatch(
  row: GarminMatch,
  recording: GarminCandidate | null,
): GarminMatchChoice {
  const target = { workoutId: row.workoutId, expectedRevision: row.expectedRevision };
  return recording
    ? {
        ...target,
        kind: 'link',
        activityId: recording.id,
        activityRevision: recording.revision,
        finalSport: row.finalSport,
      }
    : { ...target, kind: 'skip' };
}

function selectedCandidate(
  choice: Extract<GarminMatchChoice, { kind: 'link' }>,
  candidates: GarminCandidate[],
  sport: Sport,
) {
  if (
    choice.finalSport.sport !== sport.sport ||
    choice.finalSport.sportSubgroup !== sport.sportSubgroup
  )
    return null;
  return (
    candidates.find(
      (c) => !c.exclusion && c.id === choice.activityId && c.revision === choice.activityRevision,
    ) ?? null
  );
}

function candidatesFor(
  activities: readonly Activity[],
  match: Pick<GarminMatch, 'date' | 'workoutId' | 'finalSport' | 'manual'>,
  choices: readonly GarminMatchChoice[],
  occupied: ReadonlySet<string>,
) {
  const { date, finalSport, manual, workoutId } = match;
  const candidates: GarminCandidate[] = [];
  for (const activity of activities) {
    if (
      activity.provider !== 'garmin' ||
      activity.localDate !== date ||
      !canLinkSport({ sport: finalSport.sport }, activity)
    )
      continue;
    const claimed = choices.some(
      (c) => c.kind === 'link' && c.workoutId !== workoutId && c.activityId === activity.id,
    );
    // Project fields explicitly. Do not copy provenance, private notes, sensor data or provider IDs.
    candidates.push({
      ...sportOf(activity),
      id: activity.id,
      revision: activity.revision,
      title: activity.title,
      localDate: activity.localDate,
      startedAt: activity.startedAt,
      durationSeconds: activity.durationSeconds,
      distanceMeters: activity.distanceMeters,
      elevationMeters: activity.elevationMeters,
      durationDifferenceSeconds: difference(activity.durationSeconds, manual?.durationSeconds),
      distanceDifferenceMeters: difference(activity.distanceMeters, manual?.distanceMeters),
      exclusion: occupied.has(activity.id)
        ? 'linked'
        : claimed
          ? 'claimed'
          : !canLinkSport(finalSport, activity)
            ? 'sport'
            : null,
    });
  }
  candidates.sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.id.localeCompare(b.id));
  return candidates;
}

function manualResult(workout: Workout): GarminMatch['manual'] {
  const log = workout.completion;
  if (!log || log.status === 'skipped') return null;
  return {
    status: log.status,
    durationSeconds: log.durationSeconds,
    distanceMeters: log.distanceMeters,
    elevationMeters: log.elevationGainMeters ?? null,
    reason: log.reason,
    rpe: log.rpe,
  };
}

function selection(
  choice: GarminMatchChoice | undefined,
  candidates: GarminCandidate[],
  sport: Sport,
  revision: number,
): Pick<GarminMatch, 'selected' | 'status'> {
  if (!choice) {
    const available = candidates.some((c) => !c.exclusion || c.exclusion === 'sport');
    return { selected: null, status: available ? 'choose' : 'excluded' };
  }
  if (choice.expectedRevision !== revision) return { selected: null, status: 'stale' };
  if (choice.kind === 'skip') return { selected: null, status: 'skipped' };
  const selected = selectedCandidate(choice, candidates, sport);
  return { selected, status: selected ? 'selected' : 'stale' };
}

function readMatch(
  evidence: GarminMatchEvidence,
  target: GarminMatchTarget,
  choices: readonly GarminMatchChoice[],
  occupied: ReadonlySet<string>,
): GarminMatch | null {
  const workout = evidence.workouts.find((w) => w.id === target.workoutId);
  if (
    !workout ||
    workout.revision !== target.expectedRevision ||
    !isLinkableWorkout(workout, evidence.plans)
  )
    return null;
  const plannedDate = effectiveDate(workout, evidence.plans);
  const date = matchingDate(workout, evidence.plans);
  const within = (value: string) => value >= evidence.from && value <= evidence.to;
  if (!plannedDate || !date || !within(plannedDate) || !within(date) || date > evidence.today)
    return null;

  const finalSport = sportOf(target.finalSport ?? workout);
  if (!validSportSelection(finalSport)) return null;
  const manual = manualResult(workout);
  const candidates = candidatesFor(
    evidence.activities,
    { date, workoutId: workout.id, finalSport, manual },
    choices,
    occupied,
  );
  const choice = choices.find((c) => c.workoutId === workout.id);
  return {
    workoutId: workout.id,
    expectedRevision: workout.revision,
    title: workout.title,
    date,
    plannedDate,
    planned: {
      ...sportOf(workout),
      durationSeconds: workout.durationSeconds,
      distanceMeters: workout.distanceMeters,
      elevationMeters: workout.plannedElevationGainMeters ?? null,
    },
    finalSport,
    manual,
    candidates,
    ...selection(choice, candidates, finalSport, workout.revision),
  };
}

/** A local projection only. Never return a partial decision set after evidence changes. */
export function reviewGarminMatches(
  evidence: GarminMatchEvidence,
  targets: readonly GarminMatchTarget[],
  choices: readonly GarminMatchChoice[],
) {
  const targetIds = new Set(targets.map((t) => t.workoutId));
  const occupied = new Set(evidence.occupiedActivityIds);
  for (const w of evidence.workouts)
    if (w.completion?.activityId) occupied.add(w.completion.activityId);
  const rows = targets
    .map((t) => readMatch(evidence, t, choices, occupied))
    .filter((row) => row !== null);
  const stale =
    rows.length !== targets.length ||
    targetIds.size !== targets.length ||
    choices.some((c) => !targetIds.has(c.workoutId)) ||
    new Set(choices.map((c) => c.workoutId)).size !== choices.length ||
    rows.some((row) => row.status === 'stale');
  const ready = !stale && !rows.some((row) => row.status === 'choose');
  // Target order, not click order. Disclosure and filtering never enter this result.
  const decisions = ready
    ? rows.flatMap((row) =>
        row.selected || row.status === 'skipped' ? [chooseGarminMatch(row, row.selected)] : [],
      )
    : null;
  return { rows, stale, decisions };
}

// The authorized week already counts every imported recording. Only remove the
// overlapping manual contributions. Never infer a zero for missing measurements.
export function garminMatchTime(week: TrainingSummary, rows: readonly GarminMatch[]) {
  const recorded = new Set(
    week.recordedSessions.filter((s) => s.kind === 'activity').map((s) => s.id),
  );
  const replaced = new Set(
    rows.filter((r) => r.selected && recorded.has(r.selected.id)).map((r) => r.workoutId),
  );
  return {
    planned: week.planned.durationSeconds,
    before: week.actual.durationSeconds,
    after: total(
      week.recordedSessions
        .filter((s) => s.kind !== 'workout' || !replaced.has(s.id))
        .map((s) => s.durationSeconds),
    ),
  };
}
