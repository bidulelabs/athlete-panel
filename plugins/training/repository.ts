import {
  objectiveReportSchema,
  type ObjectiveReport,
  phaseObjectiveSchema,
  type PhaseObjective,
} from '@athlete-panel/contracts';
import { RecordRepository } from '../../packages/host/src/records';
import {
  benchmarkSchema,
  type Benchmark,
  planSchema,
  workoutSchema,
  noteSchema,
  eventSchema,
  periodSchema,
  racePlanSchema,
  rehearsalSchema,
  raceScenarioSchema,
  raceLinkSchema,
  type RaceLink,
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
  | ObjectiveReport
  | PhaseObjective
  | Benchmark
  | Plan
  | Workout
  | Note
  | TrainingEvent
  | Period
  | RacePlan
  | Rehearsal
  | RaceScenario
  | RaceReview
  | RaceLink
>('training', {
  objectiveReport: objectiveReportSchema,
  objective: phaseObjectiveSchema,
  benchmark: benchmarkSchema,
  plan: planSchema,
  workout: workoutSchema,
  note: noteSchema,
  event: eventSchema,
  period: periodSchema,
  racePlan: racePlanSchema,
  rehearsal: rehearsalSchema,
  raceScenario: raceScenarioSchema,
  raceLink: raceLinkSchema,
  raceReview: raceReviewSchema,
});
