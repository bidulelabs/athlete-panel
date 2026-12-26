import {
  type Completion,
  type PerformedSet,
  type RecordedSets,
  type StrengthExercise,
  type StrengthHistoryQuery,
  type StrengthHistoryResult,
  type StrengthLoad,
  type StrengthSession,
  type StrengthTarget,
  type Workout,
  totalEquipmentWeight,
} from '@athlete-panel/contracts';

// A prescription row ID (including slot-N) is only meaningful in its own workout.
export const normalizedMovement = (s: string) => s.trim().replace(/\s+/gu, ' ').toLowerCase();
export function strengthTarget(exercise: StrengthExercise): StrengthTarget {
  const { name, movementId, variant, equipment = [], weightKg, repetitions = '' } = exercise;
  const assisted = /\bassisted\b/i.test(name + ' ' + (exercise.loadDescription ?? ''));
  const loadKind =
    exercise.loadKind ??
    (assisted
      ? 'assisted'
      : (totalEquipmentWeight(equipment) ?? weightKg ?? 0) > 0
        ? 'external'
        : weightKg === 0 ||
            equipment.some((e) => e.equipmentId === 'bodyweight') ||
            /^bodyweight$/i.test(exercise.loadDescription ?? '')
          ? 'bodyweight'
          : 'unknown');
  return {
    name,
    movementId,
    variant,
    equipment,
    loadKind,
    perSide: exercise.perSide ?? /\b(?:per|each) side\b|\/side\b/i.test(repetitions),
    measure:
      exercise.measure ??
      (/\d\s*(?:s|secs?|seconds?|mins?|minutes?)\b|\bhold\b/i.test(repetitions) ? 'hold' : 'reps'),
  };
}

export function performedSets(sets: RecordedSets, load?: StrengthLoad): PerformedSet[] {
  return sets.reps.map((reps, index) => {
    const detail = sets.details?.[index];
    const weight = detail
      ? (totalEquipmentWeight(detail.equipment) ?? detail.weightKg)
      : load?.weightKg;
    const loadKind =
      detail?.loadKind ?? (weight === 0 ? 'bodyweight' : weight == null ? 'unknown' : 'external');
    return {
      position: index + 1,
      setId: detail?.id ?? 'slot-' + (index + 1),
      reps,
      durationSeconds: detail?.durationSeconds ?? null,
      loadKind,
      equipment: detail?.equipment ?? [],
      description: detail ? detail.description : load?.equipment,
      totalKg: loadKind === 'bodyweight' ? 0 : loadKind === 'external' ? (weight ?? null) : null,
      assistanceKg: detail?.assistanceKg ?? null,
    };
  });
}
function equipmentKey(equipment: StrengthTarget['equipment']) {
  return equipment
    .filter((e) => e.equipmentId !== 'bodyweight')
    .map((e) => e.equipmentId + '*' + (e.quantity ?? 1))
    .sort()
    .join('|');
}
export function matchesStrengthTarget(exercise: StrengthExercise, target: StrengthTarget) {
  const planned = strengthTarget(exercise);
  return (
    planned.movementId === target.movementId &&
    (!!target.movementId || normalizedMovement(planned.name) === normalizedMovement(target.name)) &&
    normalizedMovement(planned.variant ?? '') === normalizedMovement(target.variant ?? '') &&
    planned.measure === target.measure &&
    planned.perSide === target.perSide &&
    planned.loadKind === target.loadKind &&
    equipmentKey(planned.equipment) === equipmentKey(target.equipment)
  );
}
function mismatch(t: StrengthTarget, set: PerformedSet) {
  if (
    (set.loadKind === 'assisted' && t.loadKind !== 'assisted') ||
    (t.loadKind === 'assisted' && set.loadKind !== 'assisted')
  )
    return 'Different assistance';
  if (t.loadKind !== 'unknown' && set.loadKind !== 'unknown' && t.loadKind !== set.loadKind)
    return 'Different load type';
  if (set.description && !set.equipment.length) return 'Unverified equipment description';
  if (equipmentKey(t.equipment) !== equipmentKey(set.equipment))
    return 'Different or unconfirmed equipment or quantity';
}
type Candidate = Pick<Workout, 'id' | 'revision'> & { completion: Completion };
function candidate(
  { completion: c, id, revision }: Candidate,
  target: StrengthTarget,
  feedback: boolean,
) {
  const ref = { workoutId: id, performedDate: c.performedDate };
  const exclude = (reason: string) => ({ excluded: { ...ref, reason } });
  if (c.status === 'skipped') return exclude('Skipped · No sets recorded');
  const named = Object.entries(c.strengthSets ?? {}).filter(([, s]) =>
    target.movementId
      ? s.movementId === target.movementId
      : normalizedMovement(s.exerciseName) === normalizedMovement(target.name),
  );
  if (!named.length) return exclude('No sets recorded');
  const matching = named.filter(
    ([, s]) =>
      s.movementId === target.movementId &&
      normalizedMovement(s.variant ?? '') === normalizedMovement(target.variant ?? ''),
  );
  if (!matching.length) return exclude('Different movement or variant');
  if (matching.length > 1) return exclude('Ambiguous exercise rows');
  const [exerciseId, recorded] = matching[0]!;
  if ((recorded.measure ?? 'reps') !== target.measure)
    return exclude('Holds and repetitions differ');
  if (!!recorded.perSide !== target.perSide) return exclude('Different counting per side');
  const all = performedSets(recorded, c.strengthLoads?.[exerciseId]);
  const sets = all.filter((s) => !mismatch(target, s));
  if (!sets.length) return exclude(mismatch(target, all[0]!)!);
  const session: StrengthSession = {
    ...ref,
    revision,
    exerciseId,
    exerciseName: recorded.exerciseName,
    movementId: recorded.movementId,
    variant: recorded.variant,
    perSide: target.perSide,
    measure: target.measure,
    ownerPath: '/calendar?date=' + c.performedDate + '&workout=' + id,
    status: c.status,
    source: c.source,
    sets,
    ...(feedback && { rpe: c.rpe }),
    ...(feedback && c.feedback && Object.keys(c.feedback).length > 0 && { feedback: c.feedback }),
  };
  return {
    session,
    ...(sets.length !== all.length ? exclude('Some sets used a different load or equipment') : {}),
  };
}
function delta(a: number | null, b: number | null) {
  return a == null || b == null ? null : a - b;
}
function compare([latest, prior]: StrengthSession[]): StrengthHistoryResult['changes'] {
  if (!latest || !prior) return [];
  return latest.sets.flatMap((s) => {
    const p = prior.sets.find((other) => other.position === s.position);
    if (!p || s.loadKind !== p.loadKind || s.loadKind === 'assisted') return [];
    const equalLoad = s.totalKg !== null && s.totalKg === p.totalKg;
    return [
      {
        position: s.position,
        reps: equalLoad ? delta(s.reps, p.reps) : null,
        durationSeconds: equalLoad ? delta(s.durationSeconds, p.durationSeconds) : null,
        totalKg: s.loadKind === 'external' ? delta(s.totalKg, p.totalKg) : null,
      },
    ];
  });
}
export const strengthScanLimit = 40;
export function comparableStrength(
  rows: Candidate[],
  q: StrengthHistoryQuery,
  from: string | null,
  to: string,
  feedback: boolean,
): StrengthHistoryResult {
  const sessions: StrengthSession[] = [],
    excluded: StrengthHistoryResult['excluded'] = [];
  let next: StrengthHistoryResult['next'] = null;
  let scanned = 0;
  for (const row of rows) {
    if (scanned === strengthScanLimit || sessions.length === (q.limit ?? 3)) {
      const previous = rows[scanned - 1]!;
      next = { workoutId: previous.id, performedDate: previous.completion.performedDate };
      break;
    }
    scanned++;
    const entry = candidate(row, q.target, feedback);
    if ('session' in entry) sessions.push(entry.session);
    if (entry.excluded) excluded.push(entry.excluded);
  }
  return { target: q.target, from, to, sessions, excluded, next, changes: compare(sessions) };
}
