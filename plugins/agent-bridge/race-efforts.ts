import {
  canReadActivityDate,
  isRunningOrHiking,
  type Activity,
  type GrantScope,
  type RaceEffortCommand,
  type ConditionCommand,
  type ObjectiveCommand,
  type BenchmarkCommand,
  type RaceLinkCommand,
  type RaceResultCommand,
  type RaceFeedbackCommand,
  type PastRaceCommand,
} from '../../packages/contracts/src';

const routeActivityLimit = 200;

export const isRaceEffortCommand = (command: { action: string }): command is RaceEffortCommand =>
  command.action.startsWith('raceEffort.');

export function splitRaceEffortCommands<TrainingCommand extends { action: string }>(
  commands: readonly (
    | TrainingCommand
    | RaceEffortCommand
    | ConditionCommand
    | ObjectiveCommand
    | BenchmarkCommand
    | RaceLinkCommand
    | RaceResultCommand
    | RaceFeedbackCommand
    | PastRaceCommand
  )[],
) {
  return {
    raceEffortCommands: commands.filter(isRaceEffortCommand),
    pastRaces: commands.filter((c): c is PastRaceCommand => c.action === 'pastRace.create'),
    results: commands.filter(
      (c): c is RaceResultCommand | RaceFeedbackCommand =>
        c.action === 'raceResult.patch' || c.action === 'raceFeedback.patch',
    ),
    conditions: commands.filter((c): c is ConditionCommand => c.action === 'conditions.report'),
    objectives: commands.filter((c): c is ObjectiveCommand => c.action.startsWith('objective.')),
    benchmarks: commands.filter((c): c is BenchmarkCommand => c.action.startsWith('benchmark.')),
    links: commands.filter((c): c is RaceLinkCommand => c.action === 'raceLink.set'),
    trainingCommands: commands.filter(
      (
        command,
      ): command is Exclude<
        TrainingCommand,
        | RaceEffortCommand
        | ConditionCommand
        | ObjectiveCommand
        | BenchmarkCommand
        | RaceLinkCommand
        | RaceResultCommand
        | RaceFeedbackCommand
        | PastRaceCommand
      > =>
        command.action !== 'conditions.report' &&
        !command.action.startsWith('objective.') &&
        !command.action.startsWith('benchmark.') &&
        !isRaceEffortCommand(command) &&
        command.action !== 'raceLink.set' &&
        command.action !== 'pastRace.create' &&
        command.action !== 'raceFeedback.patch' &&
        command.action !== 'raceResult.patch',
    ),
  };
}

export const raceEffortCommandsWithIds = (commands: readonly RaceEffortCommand[]) =>
  commands.map((command) =>
    command.action === 'raceEffort.create'
      ? { ...command, values: { ...command.values, id: command.values.id ?? crypto.randomUUID() } }
      : command,
  );

export const routeActivitiesOf = (activitiesWithRoute: readonly Activity[], access: GrantScope) =>
  activitiesWithRoute
    .filter(
      (activity) => canReadActivityDate(access, activity.localDate) && isRunningOrHiking(activity),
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
