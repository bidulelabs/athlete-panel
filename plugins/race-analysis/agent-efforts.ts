import { createHash, randomUUID } from 'node:crypto';
import {
  RACE_EFFORT_CREATES_PER_PROPOSAL,
  RACE_EFFORT_DELETES_PER_PROPOSAL,
  canReadActivityDate,
  isRunningOrHiking,
  planningScope,
  raceEffortOutcomeSchema,
  referenceLimit,
  type GrantScope,
  type RaceEffortCommand,
  type RaceEffortOutcome,
} from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import { readActivityRoute } from '../activity-records/public/server';
import { estimateCourse, referenceTimeProblem, type ReferenceFacts } from './estimate';
import { analyzeTrack } from './geometry';
import { parseTrack } from './parse';
import { readAsset, readCourse, readReferences } from './repository';
import { sectionsFromEnds } from './section-layout';
import { addReference, bumpCourseRevision, requireRace, storeAsset } from './service';

type CreateCommand = Extract<RaceEffortCommand, { action: 'raceEffort.create' }>;
type DeleteCommand = Extract<RaceEffortCommand, { action: 'raceEffort.delete' }>;

const withLowercaseId = (command: RaceEffortCommand): RaceEffortCommand =>
  command.action === 'raceEffort.delete'
    ? { ...command, id: command.id.toLowerCase() }
    : command.values.id
      ? { ...command, values: { ...command.values, id: command.values.id.toLowerCase() } }
      : command;

const assertRaceInScope = (eventId: string, access: GrantScope) =>
  assert(
    planningScope(access)?.raceIds?.includes(eventId),
    'forbidden',
    'This connection cannot change the past efforts of this race.',
    403,
  );

const assertWithinEffortLimits = (commands: readonly RaceEffortCommand[]) =>
  assert(
    commands.filter((command) => command.action === 'raceEffort.create').length <=
      RACE_EFFORT_CREATES_PER_PROPOSAL &&
      commands.filter((command) => command.action === 'raceEffort.delete').length <=
        RACE_EFFORT_DELETES_PER_PROPOSAL,
    'too_many_efforts',
    `A proposal adds at most ${RACE_EFFORT_CREATES_PER_PROPOSAL} past efforts and removes at most ${RACE_EFFORT_DELETES_PER_PROPOSAL}.`,
  );

export function createdEffortActivityIds(
  commands: readonly RaceEffortCommand[],
  access: GrantScope,
) {
  assertWithinEffortLimits(commands);
  const creates = commands.filter((command) => command.action === 'raceEffort.create');
  for (const create of creates) assertRaceInScope(create.values.eventId, access);
  return [...new Set(creates.map((create) => create.values.activityId))];
}

async function planCreate(command: CreateCommand, access: GrantScope, tx: Transaction) {
  const { eventId, activityId, title, movingSeconds, terrain } = command.values;
  const id = command.values.id ?? randomUUID();
  assertRaceInScope(eventId, access);
  const race = await requireRace(eventId, tx);
  const route = await readActivityRoute(tx, activityId);
  assert(
    route && canReadActivityDate(access, route.activity.localDate),
    'activity_unavailable',
    'This activity is not available to this connection.',
    404,
  );
  const { activity, gpx } = route;
  assert(
    isRunningOrHiking(activity),
    'wrong_sport',
    'Past efforts come from running or hiking activities. Choose another activity.',
  );
  assert(
    (activity.appleHealth?.routeAvailable === true || activity.garminRouteAvailable === true) &&
      gpx !== null,
    'no_route',
    'This activity has no route. Choose an activity listed in routeActivities.',
  );
  const file = { name: `${activity.provider}-${activity.localDate}.gpx`, bytes: Buffer.from(gpx) };
  const parsed = parseTrack(file, 'reference');
  const track = analyzeTrack(parsed);
  const seconds = movingSeconds ?? track.movingSeconds ?? null;
  assert(
    seconds !== null,
    'moving_time_missing',
    'The route of this activity has no timestamps. Send movingSeconds.',
  );
  const timeProblem = referenceTimeProblem(track.distanceMeters, seconds);
  assert(!timeProblem, 'invalid_reference_time', timeProblem ?? '');
  return {
    race,
    activityTitle: activity.title,
    activityDate: activity.localDate,
    file,
    format: parsed.format,
    track,
    fingerprint: createHash('sha256').update(file.bytes).digest('hex'),
    reference: {
      id,
      raceId: eventId,
      title,
      durationSeconds: movingSeconds,
      terrain,
    },
    facts: {
      id,
      assetId: activityId,
      title,
      filename: file.name,
      distanceMeters: track.distanceMeters,
      ascentMeters: track.ascentMeters,
      durationSeconds: seconds,
      durationSource: movingSeconds === null ? 'file' : 'owner',
      terrain,
      hasGaps: track.hasGaps,
    } satisfies ReferenceFacts,
  };
}

async function planDelete(command: DeleteCommand, access: GrantScope, tx: Transaction) {
  const [row] =
    await tx`select race_id from race_analysis.reference_efforts where id=${command.id}`;
  const raceId = row?.race_id as string | undefined;
  assert(
    raceId && planningScope(access)?.raceIds?.includes(raceId),
    'reference_missing',
    'This past effort is not available to this connection.',
    404,
  );
  return { race: await requireRace(raceId, tx), id: command.id };
}

async function raceEffortOutcome(
  race: { id: string; title: string; date: string },
  additions: Awaited<ReturnType<typeof planCreate>>[],
  removedIds: ReadonlySet<string>,
  tx: Transaction,
): Promise<RaceEffortOutcome> {
  const saved = await readCourse(race.id, tx);
  const references = await readReferences(race.id, tx);
  const keptFingerprints = await tx<{ sha256: string }[]>`
    select a.sha256 from race_analysis.assets a join race_analysis.reference_efforts r on r.asset_id=a.id
    where r.race_id=${race.id} and r.id<>all(${[...removedIds]}::uuid[])`;
  const seenFingerprints = new Set(keptFingerprints.map(({ sha256 }) => sha256));
  for (const { fingerprint } of additions) {
    assert(
      !seenFingerprints.has(fingerprint),
      'duplicate_reference',
      'This route is already a past effort of the race.',
    );
    seenFingerprints.add(fingerprint);
  }
  const kept = references.filter((reference) => !removedIds.has(reference.id));
  assert(
    kept.length + additions.length <= referenceLimit,
    'reference_limit',
    `A race keeps at most ${referenceLimit} past efforts. Remove one first.`,
  );
  const course = saved.assetId ? await readAsset(saved.assetId, tx) : null;
  const track = course && {
    ...course.analysis,
    sections: sectionsFromEnds(course.analysis.points, saved.sections),
  };
  const estimateWithReferences = (facts: ReferenceFacts[]) =>
    estimateCourse(track, saved.terrain, saved.sectionTerrain, facts);
  const estimateNow = estimateWithReferences(references);
  const estimateAfterApplying = estimateWithReferences([
    ...kept,
    ...additions.map(({ facts }) => facts),
  ]);
  const finishEstimateOf = (estimate: typeof estimateNow.estimate) =>
    estimate && {
      seconds: estimate.seconds,
      lowSeconds: estimate.lowSeconds,
      highSeconds: estimate.highSeconds,
    };
  return raceEffortOutcomeSchema.parse({
    eventId: race.id,
    raceTitle: race.title,
    raceDate: race.date,
    efforts: [
      ...additions.map((addition) => ({
        action: 'add',
        title: addition.reference.title,
        activityTitle: addition.activityTitle,
        date: addition.activityDate,
        distanceMeters: addition.facts.distanceMeters,
        ascentMeters: addition.facts.ascentMeters,
        movingSeconds: addition.facts.durationSeconds,
        terrain: addition.facts.terrain,
      })),
      ...references
        .filter((reference) => removedIds.has(reference.id))
        .map((reference) => ({
          action: 'remove',
          title: reference.title,
          activityTitle: null,
          date: null,
          distanceMeters: reference.distanceMeters,
          ascentMeters: reference.ascentMeters,
          movingSeconds: reference.durationSeconds,
          terrain: reference.terrain,
        })),
    ],
    estimateBefore: finishEstimateOf(estimateNow.estimate),
    estimateAfter: finishEstimateOf(estimateAfterApplying.estimate),
    estimateReason: estimateAfterApplying.estimate
      ? null
      : estimateAfterApplying.estimateReasons.join(' '),
  });
}

export async function checkRaceEfforts(
  submittedCommands: readonly RaceEffortCommand[],
  access: GrantScope,
  tx: Transaction,
) {
  const commands = submittedCommands.map(withLowercaseId);
  const creates = commands.filter((command) => command.action === 'raceEffort.create');
  const deletes = commands.filter((command) => command.action === 'raceEffort.delete');
  assertWithinEffortLimits(commands);
  assert(
    new Set(deletes.map((command) => command.id)).size === deletes.length,
    'duplicate_command',
    'Remove each past effort once.',
  );
  const chosenIds = creates.flatMap((command) => command.values.id ?? []);
  assert(
    new Set(chosenIds).size === chosenIds.length,
    'duplicate_command',
    'Each new past effort needs its own id.',
  );
  const takenIds =
    await tx`select id from race_analysis.reference_efforts where id=any(${chosenIds}::uuid[])`;
  assert(
    takenIds.every(({ id }) => deletes.some((command) => command.id === id)),
    'duplicate_command',
    'A past effort with this id already exists. Leave the id out.',
  );
  const additions = [];
  for (const command of creates) additions.push(await planCreate(command, access, tx));
  const removals = [];
  for (const command of deletes) removals.push(await planDelete(command, access, tx));
  const races = new Map([...additions, ...removals].map(({ race }) => [race.id, race]));
  const outcomes: RaceEffortOutcome[] = [];
  const reviewedSources: {
    eventId: string;
    courseRevision: number;
    sourceRoutes: { activityId: string; fingerprint: string }[];
  }[] = [];
  for (const race of [...races.values()].sort((a, b) => a.date.localeCompare(b.date))) {
    const removedIds = new Set(
      removals.filter((removal) => removal.race.id === race.id).map(({ id }) => id),
    );
    const raceAdditions = additions.filter((addition) => addition.race.id === race.id);
    outcomes.push(await raceEffortOutcome(race, raceAdditions, removedIds, tx));
    reviewedSources.push({
      eventId: race.id,
      courseRevision: (await readCourse(race.id, tx)).revision,
      sourceRoutes: raceAdditions
        .map(({ facts, fingerprint }) => ({ activityId: facts.assetId, fingerprint }))
        .sort((first, second) => first.activityId.localeCompare(second.activityId)),
    });
  }
  return { additions, removals, outcomes, reviewedSources };
}

export async function applyRaceEfforts(
  commands: readonly RaceEffortCommand[],
  access: GrantScope,
  tx: Transaction,
) {
  const { additions, removals } = await checkRaceEfforts(commands, access, tx);
  const raceIds = new Set([...additions, ...removals].map(({ race }) => race.id));
  for (const raceId of raceIds) await bumpCourseRevision(raceId, await readCourse(raceId, tx), tx);
  for (const { id } of removals)
    await tx`delete from race_analysis.reference_efforts where id=${id}`;
  for (const addition of additions) {
    const assetId = await storeAsset(
      {
        raceId: addition.reference.raceId,
        file: addition.file,
        format: addition.format,
        fingerprint: addition.fingerprint,
        track: addition.track,
      },
      tx,
    );
    await addReference(addition.reference, assetId, addition.track.movingSeconds ?? null, tx);
  }
}
