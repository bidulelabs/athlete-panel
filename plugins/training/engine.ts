import { recordObjectiveReport } from './engine/handlers/objective-report';
import { handleObjective } from './engine/handlers/objective';
import { handleBenchmark, guardTrackedWorkouts } from './engine/handlers/benchmark';
import {
  storedAgentCommandSchema,
  AGENT_COMMAND_LIMIT,
  commandsSchema,
  type AgentCommand,
  type StoredAgentCommand,
  type Command,
  type CommandInput,
  type MutationResult,
  type WorkspaceState,
} from '@athlete-panel/contracts';
import { createCommandContext, type EngineOptions } from './engine/context';
import { fail } from './engine/errors';
import { finalize } from './engine/finalize';
import { handleCompletion } from './engine/handlers/completion';
import { handleEvent } from './engine/handlers/event';
import { handleInjury } from './engine/handlers/injury';
import { handleNote } from './engine/handlers/note';
import { handleNutrition } from './engine/handlers/nutrition';
import { handlePeriod } from './engine/handlers/period';
import { handlePlan } from './engine/handlers/plan';
import { handleProfile } from './engine/handlers/profile';
import { handleRacePlan } from './engine/handlers/race-plan';
import { handleRaceReview } from './engine/handlers/race-review';
import { handleRaceScenario } from './engine/handlers/race-scenario';
import { handleRehearsal } from './engine/handlers/rehearsal';
import { correctRecordedSports, handleWorkout } from './engine/handlers/workout';
import { validateWorkspace } from './engine/state';
export { effectiveDate } from './dates';
export { DomainError } from './engine/errors';
export { validateWorkspace } from './engine/state';
const agentActions = new Set<string>(
  storedAgentCommandSchema.options.map((option) => option.shape.action.value),
);
type Batch =
  | readonly CommandInput[]
  | readonly Command[]
  | readonly AgentCommand[]
  | readonly StoredAgentCommand[];
/** Commands use initial-snapshot revisions; newly created entities can be addressed at revision 1.
 * Finalization increments each changed entity once. Callers own transactions, audit and idempotency.
 */
export function applyCommands(
  input: WorkspaceState,
  inputs: Batch,
  options: EngineOptions,
): MutationResult {
  const { initial, state, workoutIdsCompletedByAgent } = stageCommands(input, inputs, options);
  const result = finalize(initial, state, workoutIdsCompletedByAgent);
  if (options.actor === 'agent') guardTrackedWorkouts(initial, result.state, result.changes);
  return result;
}

// Internal only. The match preview appends validated owner choices to this draft
// before the single normalization, revision increment and tracked-workout check.
export function stageCommands(input: WorkspaceState, inputs: Batch, options: EngineOptions) {
  const initial = validateWorkspace(input);
  // Validate the narrower agent payload before owner defaults can fill missing fields.
  if (options.actor === 'agent')
    for (const command of inputs) {
      if (!agentActions.has(command.action))
        fail('FORBIDDEN', 'This command is not available to the training agent.');
      storedAgentCommandSchema.parse(command);
    }
  const commands = (
    options.actor === 'agent'
      ? commandsSchema.element.array().min(1).max(AGENT_COMMAND_LIMIT)
      : commandsSchema
  ).parse(inputs);
  const state: WorkspaceState = structuredClone(initial);
  const context = createCommandContext(initial, state, options);
  correctRecordedSports(context, commands);
  for (const command of commands) {
    switch (command.action) {
      case 'workout.correctSport':
        break;
      case 'objectiveReport.save':
        if (commands.length !== 1) fail('FORBIDDEN', 'Save one test at a time.');
        recordObjectiveReport(context, command);
        break;
      case 'objective.create':
      case 'objective.revise':
      case 'objective.retire':
        if (commands.length !== 1)
          fail('FORBIDDEN', 'Change one objective separately from other edits.');
        handleObjective(context, command);
        break;
      case 'benchmark.define':
      case 'benchmark.revise':
      case 'benchmark.attach':
      case 'benchmark.detach':
      case 'benchmark.schedule':
        handleBenchmark(context, command);
        break;
      case 'equipmentPreferences.update':
      case 'coachingPreferences.update':
      case 'profile.set':
        handleProfile(context, command);
        break;
      case 'plan.create':
      case 'plan.update':
      case 'plan.delete':
      case 'plan.duplicate':
        handlePlan(context, command);
        break;
      case 'workout.create':
      case 'workout.update':
      case 'workout.delete':
      case 'workout.duplicate':
      case 'workout.reorder':
        handleWorkout(context, command);
        break;
      case 'workout.complete':
      case 'workout.logStrengthLoads':
      case 'workout.clearCompletion':
      case 'workout.link':
      case 'workout.unlink':
        handleCompletion(context, command);
        break;
      case 'note.create':
      case 'note.update':
      case 'note.delete':
        handleNote(context, command);
        break;
      case 'event.create':
      case 'event.update':
      case 'event.delete':
        handleEvent(context, command);
        break;
      case 'nutrition.update':
        handleNutrition(context, command);
        break;
      case 'period.create':
      case 'period.update':
      case 'period.delete':
        handlePeriod(context, command);
        break;
      case 'racePlan.create':
      case 'racePlan.update':
        handleRacePlan(context, command);
        break;
      case 'rehearsal.create':
      case 'rehearsal.update':
      case 'rehearsal.delete':
        handleRehearsal(context, command);
        break;
      case 'raceScenario.create':
      case 'raceScenario.update':
      case 'raceScenario.delete':
        handleRaceScenario(context, command);
        break;
      case 'raceReview.create':
      case 'raceReview.update':
      case 'raceReview.delete':
        handleRaceReview(context, command);
        break;
      case 'injury.addProgress':
      case 'injury.updateProgress':
      case 'injury.resolve':
      case 'injury.create':
      case 'injury.update':
      case 'injury.delete':
        handleInjury(context, command);
        break;

      default: {
        const unreachable: never = command;
        fail('INVALID_COMMAND', String(unreachable));
      }
    }
  }
  const workoutIdsCompletedByAgent = new Set(
    options.actor === 'agent'
      ? commands.flatMap((command) => (command.action === 'workout.complete' ? [command.id] : []))
      : [],
  );
  return { initial, state, workoutIdsCompletedByAgent };
}
