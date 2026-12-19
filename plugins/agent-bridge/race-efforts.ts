import {
  canReadActivityDate,
  hasRunningOrHikingGarminRoute,
  hasRunningOrHikingRoute,
  type Activity,
  type GrantScope,
  type RaceEffortCommand,
} from '../../packages/contracts/src';

const routeActivityLimit = 200;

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

export const routeActivitiesOf = (activities: readonly Activity[], access: GrantScope) =>
  activities
    .filter(
      (activity) =>
        canReadActivityDate(access, activity.localDate) &&
        (hasRunningOrHikingRoute(activity) || hasRunningOrHikingGarminRoute(activity)),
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
