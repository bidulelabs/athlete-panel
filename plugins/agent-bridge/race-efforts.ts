import {
  canReadActivityDate,
  hasRunningOrHikingGarminRoute,
  hasRunningOrHikingRoute,
  type Activity,
  type GrantScope,
  type RaceEffortCommand,
  type RaceLinkCommand,
} from '../../packages/contracts/src';

const routeActivityLimit = 200;

export const isRaceEffortCommand = (command: { action: string }): command is RaceEffortCommand =>
  command.action.startsWith('raceEffort.');

export function splitRaceEffortCommands<TrainingCommand extends { action: string }>(
  commands: readonly (TrainingCommand | RaceEffortCommand | RaceLinkCommand)[],
) {
  return {
    raceEffortCommands: commands.filter(isRaceEffortCommand),
    links: commands.filter((c): c is RaceLinkCommand => c.action === 'raceLink.set'),
    trainingCommands: commands.filter(
      (command): command is Exclude<TrainingCommand, RaceEffortCommand | RaceLinkCommand> =>
        !isRaceEffortCommand(command) && command.action !== 'raceLink.set',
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
