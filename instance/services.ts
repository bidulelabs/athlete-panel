/** Explicit product composition: host infrastructure has no training tables or rules. */
import { athleteRepository } from '../plugins/athlete/repository';
import { trainingRepository } from '../plugins/training/repository';
import { recordsRepository } from '../plugins/activity-records/repository';
import {
  type EntityKind,
  type Entity,
  type EntityChange,
  type WorkspaceState,
  emptyWorkspace,
  profileSchema,
} from '../packages/contracts/src';
import { type Transaction } from '../packages/host/src/db';
import type { RecordSelection } from '../packages/host/src/records';
import { validateWorkspace } from '../plugins/training/engine';

export const repositories = {
  profile: athleteRepository,
  injury: athleteRepository,
  plan: trainingRepository,
  workout: trainingRepository,
  note: trainingRepository,
  event: trainingRepository,
  period: trainingRepository,
  racePlan: trainingRepository,
  rehearsal: trainingRepository,
  raceScenario: trainingRepository,
  objectiveReport: trainingRepository,
  objective: trainingRepository,
  benchmark: trainingRepository,
  raceLink: trainingRepository,
  raceReview: trainingRepository,
  condition: recordsRepository,
  activity: recordsRepository,
  health: recordsRepository,
};
export const collections = {
  plan: 'plans',
  workout: 'workouts',
  note: 'notes',
  event: 'events',
  period: 'periods',
  racePlan: 'racePlans',
  rehearsal: 'rehearsals',
  raceScenario: 'raceScenarios',
  condition: 'conditions',
  objectiveReport: 'objectiveReports',
  objective: 'objectives',
  benchmark: 'benchmarks',
  raceLink: 'raceLinks',
  raceReview: 'raceReviews',
  injury: 'injuries',
  activity: 'activities',
  health: 'health',
} as const;
export type WorkspaceLoadOptions = {
  /** Full reads are for explicit exports/tests. Runtime mutations load linked facts plus named records. */
  records?: 'all' | 'linked';
  activityIds?: readonly string[];
  conditionIds?: readonly string[];
  benchmarkId?: string;
  activityDates?: readonly string[];
  activityExternalIds?: readonly string[];
  healthIds?: readonly string[];
  healthExternalIds?: readonly string[];
  trainingSelection?: { workout: string[]; rehearsal: string[] };
};
export async function loadProfile(tx?: Transaction): Promise<WorkspaceState['profile']> {
  const values = await athleteRepository.list('profile', tx);
  return values[0] ? profileSchema.parse(values[0]) : null;
}
export async function loadWorkspace(
  tx?: Transaction,
  range?: { from: string; to: string },
  options: WorkspaceLoadOptions = {},
): Promise<WorkspaceState> {
  const state = emptyWorkspace();
  for (const [kind, repository] of Object.entries(repositories)) {
    let selection: RecordSelection | undefined;
    if (kind === 'condition') selection = { ids: options.conditionIds };
    else if (options.trainingSelection && (kind === 'workout' || kind === 'rehearsal')) {
      selection = { ids: options.trainingSelection[kind] };
    } else if (
      (kind === 'activity' || kind === 'health') &&
      (range || options.records === 'linked')
    ) {
      selection = {
        range,
        dates: kind === 'activity' ? options.activityDates : undefined,
        ids:
          kind === 'activity'
            ? [
                ...state.workouts.flatMap((w) =>
                  w.completion?.activityId ? [w.completion.activityId] : [],
                ),
                ...(options.activityIds ?? []),
                ...(options.benchmarkId
                  ? (state.benchmarks
                      .find((b) => b.id === options.benchmarkId)
                      ?.links.flatMap((l) => (l.source.activityId ? [l.source.activityId] : [])) ??
                    [])
                  : []),
              ]
            : options.healthIds,
        externalIds: kind === 'activity' ? options.activityExternalIds : options.healthExternalIds,
      };
    }
    const values = selection
      ? await repository.select(kind, selection, tx)
      : await repository.list(kind, tx);
    if (kind === 'profile') state.profile = values[0] ? profileSchema.parse(values[0]) : null;
    else
      (state as unknown as Record<string, unknown>)[collections[kind as keyof typeof collections]] =
        values;
  }
  return validateWorkspace(state);
}
export function findEntity(state: WorkspaceState, kind: EntityKind, id: string): Entity | null {
  return kind === 'profile'
    ? state.profile
    : (state[collections[kind]].find((e) => e.id === id) ?? null);
}
export function stateWithChanges(state: WorkspaceState, changes: EntityChange[]): WorkspaceState {
  const next = structuredClone(state);
  for (const change of changes) {
    if (change.entity === 'profile') next.profile = change.after as WorkspaceState['profile'];
    else {
      const key = collections[change.entity];
      const kept = (next[key] as Entity[]).filter((entity) => entity.id !== change.id);
      (next as unknown as Record<string, Entity[]>)[key] = change.after
        ? [...kept, change.after]
        : kept;
    }
  }
  return next;
}
export async function persistChanges(changes: EntityChange[], tx: Transaction) {
  const createdIds = changes
    .filter((change) => change.before === null && change.after?.revision === 1)
    .map((change) => change.id);
  if (createdIds.length) {
    for (const repository of new Set(Object.values(repositories))) {
      const old =
        await tx`select id from ${tx(repository.schema + '.records')} where id=any(${createdIds}) limit 1`;
      if (old.length)
        throw new (await import('../packages/host/src/errors')).AppError(
          'reserved_identity',
          'This identity belongs to an existing or deleted record.',
          409,
        );
    }
  }
  const groups = new Map<EntityKind, EntityChange[]>();
  for (const change of changes) {
    const group = groups.get(change.entity) ?? [];
    group.push(change);
    groups.set(change.entity, group);
  }
  // Release every old unique association before installing any final records.
  for (const [kind, group] of groups)
    await repositories[kind].removeMany(
      kind,
      group.filter((change) => change.before).map((change) => change.id),
      tx,
    );
  for (const [kind, group] of groups)
    await repositories[kind].saveMany(
      kind,
      group.flatMap((change) => (change.after ? [change.after] : [])),
      tx,
    );
}
