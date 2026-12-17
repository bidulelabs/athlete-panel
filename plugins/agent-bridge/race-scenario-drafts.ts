import type {
  AgentCommand,
  Command,
  CourseEstimate,
  EntityChange,
  PlanningScope,
  RacePlan,
  RaceScenario,
  WorkspaceState,
} from '../../packages/contracts/src';
import { includesAgentDate } from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import {
  readRaceCourseIfEnabled,
  readRaceScenarioOutcomesOrRefuse,
  scenarioBasedOn,
} from '../../instance/race-context';

export const RACE_SCENARIO_DRAFTS_PER_RACE = 3;
const WEATHER_READ_CLOCK_TOLERANCE_MS = 5 * 60 * 1000;

type RaceScenarioDraft = Extract<AgentCommand, { action: 'raceScenario.create' }>;
type RaceScenarioCourse = { courseId: string; estimate: CourseEstimate | null };

const isDraft = (command: Command | AgentCommand): command is RaceScenarioDraft =>
  command.action === 'raceScenario.create' && 'courseId' in command.values;

export function assertRaceScenarioDrafts(
  commands: readonly (Command | AgentCommand)[],
  state: WorkspaceState,
  scope: PlanningScope,
) {
  const draftCountByRace = new Map<string, number>();
  const racesWithPlanChange = new Set(
    commands.flatMap((command) => {
      if (command.action === 'racePlan.create') return [command.values.eventId];
      if (command.action === 'racePlan.update')
        return state.racePlans.flatMap((plan) => (plan.id === command.id ? [plan.eventId] : []));
      return [];
    }),
  );
  for (const command of commands) {
    if (command.action !== 'raceScenario.create') continue;
    const { eventId, weatherSource } = command.values;
    assert(
      scope.allowRaceScenarios === true && scope.raceIds?.includes(eventId) === true,
      'forbidden',
      'This grant does not allow race scenario drafts for this race. Approve a new connection with this race selected and race scenarios shared.',
      403,
    );
    assert(
      state.racePlans.some((plan) => plan.eventId === eventId),
      'no_race_plan',
      'This race has no saved race plan to compare a scenario with. The owner saves the plan first.',
      409,
    );
    assert(
      !racesWithPlanChange.has(eventId),
      'scenario_with_plan_change',
      'A proposal that drafts scenarios for a race cannot also create or change the plan of that race. Submit the plan first, then the scenarios.',
      400,
    );
    assert(
      !weatherSource ||
        Date.parse(weatherSource.readAt) <= Date.now() + WEATHER_READ_CLOCK_TOLERANCE_MS,
      'invalid_weather_source',
      'The weather source was read in the future. Send the time the forecast was read.',
      400,
    );
    const draftCount = (draftCountByRace.get(eventId) ?? 0) + 1;
    draftCountByRace.set(eventId, draftCount);
    assert(
      draftCount <= RACE_SCENARIO_DRAFTS_PER_RACE,
      'too_many_scenarios',
      `A proposal drafts at most ${RACE_SCENARIO_DRAFTS_PER_RACE} scenarios per race.`,
      400,
    );
  }
}

export function raceScenarioCreateFromDraft(
  { values: { courseId, stops, ...scenario } }: RaceScenarioDraft,
  plan: RacePlan,
  course: RaceScenarioCourse | null,
): Extract<Command, { action: 'raceScenario.create' }> {
  assert(
    courseId === (course?.courseId ?? null),
    'stale_context',
    'The race course changed. Read the training context again and review your race scenario.',
    409,
  );
  const stopSecondsByStationId = new Map(stops.map((stop) => [stop.stationId, stop.stopSeconds]));
  assert(
    stops.every((stop) => plan.stations.some((station) => station.id === stop.stationId)),
    'unknown_station',
    'Each stop must name an aid station of the race plan. Read the training context again.',
    400,
  );
  return {
    action: 'raceScenario.create',
    values: {
      ...scenario,
      stops: plan.stations.map((station) => ({
        stationId: station.id,
        stopSeconds: stopSecondsByStationId.get(station.id) ?? station.stopSeconds,
      })),
      basedOn: scenarioBasedOn(plan, courseId, course?.estimate ?? null),
    },
  };
}

export async function withStoredRaceScenarios(
  commands: readonly (Command | AgentCommand)[],
  state: WorkspaceState,
  tx: Transaction,
): Promise<Command[]> {
  const courseByRaceId = new Map<string, RaceScenarioCourse | null>();
  const stored: Command[] = [];
  for (const command of commands) {
    if (!isDraft(command)) {
      stored.push(command as Command);
      continue;
    }
    const { eventId } = command.values;
    if (!courseByRaceId.has(eventId))
      courseByRaceId.set(eventId, await readRaceCourseIfEnabled(eventId, tx));
    stored.push(
      raceScenarioCreateFromDraft(
        command,
        state.racePlans.find((plan) => plan.eventId === eventId)!,
        courseByRaceId.get(eventId)!,
      ),
    );
  }
  return stored;
}

export function assertRaceScenarioChange(
  change: EntityChange,
  after: WorkspaceState,
  scope: PlanningScope,
) {
  const race = after.events.find((event) => event.id === (change.after as RaceScenario).eventId)!;
  assert(
    includesAgentDate(scope, race.date),
    'out_of_scope',
    'The race must be within the proposal dates.',
    403,
  );
}

export function readDraftedScenarioOutcomes(
  changes: readonly EntityChange[],
  state: WorkspaceState,
  tx: Transaction,
) {
  return readRaceScenarioOutcomesOrRefuse(
    changes.flatMap((change) =>
      change.entity === 'raceScenario' && change.after ? [change.after as RaceScenario] : [],
    ),
    state,
    tx,
  );
}
