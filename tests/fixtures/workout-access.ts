import type {
  AgentCommand,
  WorkoutMatchRequest,
  WorkoutSportCorrection,
} from '@athlete-panel/contracts';
import { addDays } from '../../plugins/training/public/shared';
import { garminMatchFixture, running } from './garmin-matches';

/** One initial revision for both the correction and the owner's recording choice. */
export function workoutAccessFixture(today = '2026-10-12') {
  const {
    steady,
    easy,
    jog: recovery,
    river,
    town,
    canal,
    park: incoming,
    target,
  } = garminMatchFixture();
  const window = { from: addDays(today, -7), to: addDays(today, 2) };
  const performed = addDays(today, -4);
  for (const [workout, date] of [
    [steady, performed],
    [easy, window.from],
  ] as const) {
    workout.schedule = { kind: 'independent', date };
    workout.completion!.performedDate = date;
  }
  recovery.title = 'Recovery run';
  recovery.schedule = { kind: 'independent', date: window.to };
  recovery.durationSeconds = 2700;
  for (const [recording, date] of [
    [river, performed],
    [town, performed],
    [canal, window.from],
    [incoming, addDays(today, 1)],
  ] as const) {
    recording.localDate = date;
    recording.startedAt = date + recording.startedAt.slice(10);
  }
  const correction: WorkoutSportCorrection = {
    action: 'workout.correctSport',
    id: steady.id,
    expectedRevision: steady.revision,
    expectedActivityRevision: null,
    values: running,
  };
  const commands: AgentCommand[] = [
    correction,
    {
      action: 'workout.update',
      id: recovery.id,
      expectedRevision: recovery.revision,
      values: { durationSeconds: 1800 },
    },
  ];
  const request = (workout: typeof steady): WorkoutMatchRequest => ({
    ...target(workout),
    expectedActivityRevision: null,
  });
  const choose = (workout: typeof steady, recording: typeof river) => ({
    kind: 'link' as const,
    ...target(workout),
    activityId: recording.id,
    activityRevision: recording.revision,
    finalSport: running,
  });
  return {
    steady,
    recovery,
    easy,
    river,
    town,
    canal,
    incoming,
    window,
    correction,
    commands,
    workoutMatches: [request(steady)],
    workoutChoices: [choose(steady, river)],
    request,
    choose,
  };
}
