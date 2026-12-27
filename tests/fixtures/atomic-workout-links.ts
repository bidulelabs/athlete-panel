import {
  workoutSchema,
  type StoredAgentCommand,
  type WorkoutMatchPreview,
} from '@athlete-panel/contracts';
import { garminMatchFixture, running } from './garmin-matches';
import { historyId } from './historical';

export function atomicWorkoutLinks() {
  const match = garminMatchFixture();
  const { state, steady, river } = match;
  const recovery = workoutSchema.parse({
    id: historyId(55814),
    title: 'Recovery run',
    revision: 1,
    ...running,
    schedule: { kind: 'independent', date: '2026-10-14' },
    durationSeconds: 45 * 60,
  });
  state.workouts.push(recovery);
  const correction = {
    action: 'workout.correctSport',
    id: steady.id,
    expectedRevision: steady.revision,
    expectedActivityRevision: null,
    values: running,
  } satisfies StoredAgentCommand;
  const update = {
    action: 'workout.update',
    id: recovery.id,
    expectedRevision: recovery.revision,
    values: { durationSeconds: 30 * 60 },
  } satisfies StoredAgentCommand;
  const link = {
    action: 'workout.link',
    workoutId: steady.id,
    expectedRevision: steady.revision,
    expectedActivityRevision: null,
    activityId: river.id,
    activityRevision: river.revision,
    finalSport: running,
  } satisfies WorkoutMatchPreview['actions'][number];
  return { ...match, recovery, correction, update, link, commands: [correction, update] };
}
