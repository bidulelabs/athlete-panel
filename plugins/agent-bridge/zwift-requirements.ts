import { workoutValidators } from '../../instance/registry.workout-validators';
import type {
  AgentCommand,
  Command,
  ProposalRequirements,
  WorkspaceState,
} from '@athlete-panel/contracts';
import { assert, AppError } from '../../packages/host/src/errors';

export const zwiftValidator = () => workoutValidators['cycling-zwo-export'];
export function validateZwiftRequirements(
  requirements: ProposalRequirements | undefined,
  commands: readonly (Command | AgentCommand)[],
  state: WorkspaceState,
) {
  if (!requirements) return;
  const validator = zwiftValidator();
  assert(
    validator,
    'zwift_unavailable',
    'The Cycling ZWO export plugin must be enabled for this proposal.',
    409,
  );
  const touched = new Set(
    commands.flatMap((command) =>
      command.action === 'workout.update'
        ? [command.id]
        : command.action === 'workout.create'
          ? [command.values.id]
          : [],
    ),
  );
  const workouts = new Map(state.workouts.map((workout) => [workout.id, workout]));
  for (const id of requirements.zwiftWorkoutIds) {
    assert(
      touched.has(id),
      'invalid_requirement',
      'Each Zwift requirement must name a workout created or edited in this proposal.',
    );
    const workout = workouts.get(id);
    assert(
      workout,
      'invalid_requirement',
      'A required workout must exist after the proposed edits.',
    );
    const issues = validator.issues(workout, state.profile?.ftpWatts);
    if (issues.length)
      throw new AppError(
        'zwift_incompatible',
        `Workout ${id}: ${issues[0]!.message}`,
        422,
        issues.map((i) => ({
          path: i.path.startsWith('profile.')
            ? i.path.split('.')
            : ['workouts', id, ...i.path.split('.')],
          message: i.message,
        })),
      );
  }
}
