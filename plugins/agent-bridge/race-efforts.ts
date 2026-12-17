import {
  hasRunningOrHikingRoute,
  type Activity,
  type PlanningScope,
  type RaceEffortCommand,
} from '../../packages/contracts/src';

const routeActivityLimit = 50;

export const isRaceEffortCommand = (command: { action: string }): command is RaceEffortCommand =>
  command.action.startsWith('raceEffort.');

export function splitRaceEffortCommands<TrainingCommand extends { action: string }>(
  commands: readonly (TrainingCommand | RaceEffortCommand)[],
) {
  return {
    raceEffortCommands: commands.filter(isRaceEffortCommand),
    trainingCommands: commands.filter(
      (command): command is TrainingCommand => !isRaceEffortCommand(command),
    ),
  };
}

export const raceEffortCommandsWithIds = (commands: readonly RaceEffortCommand[]) =>
  commands.map((command) =>
    command.action === 'raceEffort.create'
      ? { ...command, values: { ...command.values, id: command.values.id ?? crypto.randomUUID() } }
      : command,
  );

export const routeActivitiesOf = (
  activities: readonly Activity[],
  scope: Pick<PlanningScope, 'from' | 'to'>,
) =>
  activities
    .filter(
      (activity) =>
        activity.localDate >= scope.from &&
        (scope.to === null || activity.localDate <= scope.to) &&
        hasRunningOrHikingRoute(activity),
    )
    .sort((first, second) => second.startedAt.localeCompare(first.startedAt))
    .slice(0, routeActivityLimit)
    .map((activity) => ({
      id: activity.id,
      title: activity.title,
      sport: activity.sport,
      localDate: activity.localDate,
      distanceMeters: activity.distanceMeters,
      elevationMeters: activity.elevationMeters,
      durationSeconds: activity.durationSeconds,
    }));
