import {
  sportTypeLabel,
  strengthExerciseId,
  totalEquipmentWeight,
  type StrengthExercise,
  type Workout,
} from '@athlete-panel/contracts';
import {
  SportIcon,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@athlete-panel/ui';
import { ArrowRight } from 'lucide-react';
import { equipmentName, strengthTarget, weightText } from '../training/public/shared';
import { reviewDistance, reviewDuration, type ReviewRow } from './proposal-diff';
import { durationDelta } from './proposal-week-load';
import { compactDistance, compactTime } from './proposal-presentation';

type Units = 'metric' | 'imperial';
type WorkoutPair = { before: Workout; after: Workout; units: Units };

export const workoutIcon = (workout: Workout | null) =>
  workout?.sportSubgroup === 'strength_training' ? workout.sportSubgroup : workout?.sport;

export function changedMeasures(before: Workout | null, after: Workout | null) {
  return (
    before &&
    after &&
    (before.durationSeconds !== after.durationSeconds ||
      before.distanceMeters !== after.distanceMeters)
  );
}

export const workoutSport = (workout: Workout) =>
  workout.sportSubgroup === 'strength_training'
    ? 'Strength'
    : sportTypeLabel(workout.sportSubgroup ?? workout.sport);

const countExercises = (n: number) => `${n} exercise${n === 1 ? '' : 's'}`;

function measured(workout: Workout, units: Units) {
  const time = workout.durationSeconds;
  return [
    time == null ? 'Time unknown' : time % 60 ? reviewDuration(time) : compactTime(time),
    workout.distanceMeters != null && compactDistance(workout.distanceMeters, units),
  ]
    .filter(Boolean)
    .join(' · ');
}

function SportChange({ before, after, units }: WorkoutPair) {
  const side = (label: string, workout: Workout) => (
    <div>
      <span>{label}</span>
      <span>
        <SportIcon sport={workoutIcon(workout)} size={18} />
        {workoutSport(workout)}
      </span>
      <strong>{workout.title}</strong>
      <span>{measured(workout, units)}</span>
    </div>
  );
  const delta = durationDelta(before.durationSeconds, after.durationSeconds);
  const effect = (workout: Workout, sign: string) =>
    workout.distanceMeters != null &&
    workout.distanceMeters > 0 && (
      <span>
        {sign}
        {compactDistance(workout.distanceMeters, units)} {workoutSport(workout).toLowerCase()}
      </span>
    );
  return (
    <section className="proposal-swap" aria-label="Planned sport change">
      <div className="proposal-swap-sides">
        {side('Current', before)}
        <ArrowRight size={18} aria-hidden="true" />
        {side('Proposed', after)}
      </div>
      <div className="proposal-swap-effect">
        {delta != null && (
          <span>
            {delta === 0
              ? 'Same duration'
              : (delta > 0 ? '+' : '−') + reviewDuration(Math.abs(delta)) + ' total'}
          </span>
        )}
        {effect(before, '−')}
        {effect(after, '+')}
      </div>
    </section>
  );
}

function exerciseDose(exercise: StrengthExercise) {
  const { sets, repetitions, perSide, measure } = exercise;
  const target = repetitions?.trim();
  if (!target) return sets ? `${sets} set${sets === 1 ? '' : 's'}` : 'Not set';
  const hold = measure === 'hold' && /^\d+$/.test(target) ? ' hold' : '';
  const side = perSide && !/\bside\b/i.test(target) ? ' each side' : '';
  return (sets ? sets + ' × ' : '') + target + hold + side;
}

function exerciseWeight(
  { equipment, weightKg }: StrengthExercise,
  units: Units,
  bodyweight: boolean,
) {
  const total = totalEquipmentWeight(equipment);
  const kg = total ?? weightKg;
  if (kg == null || (bodyweight && kg === 0)) return '';
  const weighted = equipment?.filter((item) => item.unitWeightKg != null);
  const item = weighted?.length === 1 ? weighted[0] : undefined;
  if (total != null && item?.unitWeightKg != null && (item.quantity ?? 1) > 1)
    return `${item.quantity} × ${weightText(item.unitWeightKg, units === 'imperial')}`;
  return weightText(kg, units === 'imperial');
}

function exerciseLoad(exercise: StrengthExercise, units: Units) {
  const { loadKind } = strengthTarget(exercise);
  const label =
    loadKind === 'bodyweight' ? 'Bodyweight' : loadKind === 'assisted' ? 'Assisted' : '';
  const load = exerciseWeight(exercise, units, loadKind === 'bodyweight');
  const description = exercise.loadDescription?.trim();
  return (
    [label, load, description?.toLowerCase() !== label.toLowerCase() && description]
      .filter(Boolean)
      .join(' · ') || 'Not set'
  );
}

function ExerciseTable({
  workout,
  units,
  removed,
}: {
  workout: Workout;
  units: Units;
  removed: boolean;
}) {
  const exercises = workout.exercises ?? [];
  const equipment = new Set(
    exercises.flatMap((e) =>
      (e.equipment ?? []).filter((item) => item.equipmentId !== 'bodyweight').map(equipmentName),
    ),
  );
  return (
    <section className="proposal-exercises">
      <div>
        <strong>
          {removed ? 'Removing ' : ''}
          {countExercises(exercises.length)}
        </strong>
        <span>{[...equipment].join(' · ')}</span>
      </div>
      <Table aria-label={`Exercises in ${workout.title}`}>
        <TableHeader>
          <TableRow>
            <TableHead scope="col">Exercise</TableHead>
            <TableHead scope="col">Sets × reps or time</TableHead>
            <TableHead scope="col">Load</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {exercises.map((exercise, index) => (
            <TableRow key={strengthExerciseId(exercise, index)}>
              <TableHead scope="row">{exercise.name}</TableHead>
              <TableCell>{exerciseDose(exercise)}</TableCell>
              <TableCell>{exerciseLoad(exercise, units)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}

function MeasurePair({
  label,
  before,
  after,
  format,
}: {
  label: string;
  before: number | null;
  after: number | null;
  format: (value: number) => string;
}) {
  if (before == null && after == null) return null;
  return (
    <span>
      <span className="sr-only">{label} </span>
      {before !== after && (
        <>
          <span>
            <span className="sr-only">Before </span>
            {before === null ? 'Not set' : format(before)}
          </span>
          <ArrowRight size={14} aria-hidden="true" />
          <span className="sr-only"> After </span>
        </>
      )}
      <strong>{after === null ? 'Not set' : format(after)}</strong>
    </span>
  );
}

function hasSportChange(before: Workout, after: Workout) {
  return (
    before.sport !== after.sport || (before.sportSubgroup ?? null) !== (after.sportSubgroup ?? null)
  );
}

function exerciseCount(workout: Workout, single: boolean, rows: ReviewRow[]) {
  if (!single && !rows.some((row) => row.field.startsWith('Strength exercises'))) return 0;
  return workout.exercises?.length ?? 0;
}

function measuredChange(
  { before, after, units }: WorkoutPair,
  rows: ReviewRow[],
  prescription: React.ReactNode,
) {
  const a = before.distanceMeters,
    b = after.distanceMeters;
  // A rounded pair such as 5 km → 5 km would conceal a real change.
  const precise =
    a != null && b != null && a !== b && compactDistance(a, units) === compactDistance(b, units);
  const formatDistance = (meters: number) =>
    precise ? reviewDistance(meters, units) : compactDistance(meters, units);
  const more = rows.filter((r) => r.field !== 'Duration' && r.field !== 'Distance').length;
  return {
    preview: (
      <span className="proposal-field-preview proposal-measures">
        <MeasurePair
          label="Duration"
          before={before.durationSeconds}
          after={after.durationSeconds}
          format={reviewDuration}
        />
        <MeasurePair
          label="Distance"
          before={before.distanceMeters}
          after={after.distanceMeters}
          format={formatDistance}
        />
        {more > 0 && (
          <span className="proposal-preview-more">
            +{more}
            <span className="sr-only"> more {more === 1 ? 'field' : 'fields'}</span>
          </span>
        )}
      </span>
    ),
    detail: prescription,
  };
}

// Only compare the two snapshots of the same planned workout. A delete and a
// creation on the same day stay separate, as do recording corrections.
export function workoutScan(
  before: Workout | null,
  after: Workout | null,
  units: Units,
  rows: ReviewRow[],
): { title?: string; preview: React.ReactElement; detail: React.ReactNode } | null {
  const workout = after ?? before;
  if (!workout || before?.kind === 'rest' || after?.kind === 'rest') return null;
  const exercises = exerciseCount(workout, !before || !after, rows);
  const prescription = exercises > 0 && (
    <ExerciseTable workout={workout} units={units} removed={!after} />
  );
  if (before && after) {
    if (hasSportChange(before, after))
      return {
        title: `${workoutSport(before)} → ${workoutSport(after)}`,
        preview: (
          <span className="proposal-field-preview proposal-sport-preview">
            <span>
              <span className="sr-only">Current </span>
              <SportIcon sport={workoutIcon(before)} size={15} />
              {measured(before, units)}
            </span>
            <ArrowRight size={15} aria-hidden="true" />
            <strong>
              <span className="sr-only">Proposed </span>
              <SportIcon sport={workoutIcon(after)} size={15} />
              {measured(after, units)}
            </strong>
          </span>
        ),
        detail: (
          <>
            <SportChange before={before} after={after} units={units} />
            {prescription}
          </>
        ),
      };

    if (changedMeasures(before, after))
      return measuredChange({ before, after, units }, rows, prescription);
  }
  if (exercises)
    return {
      preview: (
        <span className="proposal-field-preview">
          {measured(workout, units)} · <strong>{countExercises(exercises)}</strong>
        </span>
      ),
      detail: prescription,
    };
  return null;
}
