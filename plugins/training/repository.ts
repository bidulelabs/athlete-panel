import { RecordRepository } from '../../packages/host/src/records';
import {
  planSchema,
  workoutSchema,
  noteSchema,
  eventSchema,
  periodSchema,
  racePlanSchema,
  rehearsalSchema,
  raceScenarioSchema,
  raceReviewSchema,
  type Plan,
  type Workout,
  type Note,
  type TrainingEvent,
  type Period,
  type RacePlan,
  type Rehearsal,
  type RaceScenario,
  type RaceReview,
} from '@athlete-panel/contracts';
export const trainingRepository = new RecordRepository<
  Plan | Workout | Note | TrainingEvent | Period | RacePlan | Rehearsal | RaceScenario | RaceReview
>('training', {
  plan: planSchema,
  workout: workoutSchema,
  note: noteSchema,
  event: eventSchema,
  period: periodSchema,
  racePlan: racePlanSchema,
  rehearsal: rehearsalSchema,
  raceScenario: raceScenarioSchema,
  raceReview: raceReviewSchema,
});
