import { randomUUID } from 'node:crypto';
import type { Activity, CommandInput } from '@athlete-panel/contracts';
import { indoorPower } from './benchmarks';
import { recordsRepository } from '../../plugins/activity-records/repository';
import { savePowerStream } from '../../plugins/activity-records/public/server';
import { transaction } from '../../packages/host/src/db';
import { mutate } from '../../plugins/training/service';
import { ownerBenchmarks } from '../../plugins/training/benchmark-read';

export const benchmarkWorkoutId = 'df5ed652-85d5-4cab-bd29-111122223333';
export const benchmarkActivityId = 'df5ed652-85d5-4cab-bd29-111122224444';
export const owner = (commands: CommandInput[]) =>
  mutate({ commands, idempotencyKey: randomUUID() });
export function ride(
  date: string,
  power: number,
  seconds = 1200,
  id: string = randomUUID(),
): Activity {
  return {
    id,
    revision: 1,
    externalId: id,
    title: 'Indoor time trial',
    provider: 'garmin',
    sport: 'cycling',
    sportSubgroup: 'indoor_cycling',
    localDate: date,
    startedAt: date + 'T12:00:00.000Z',
    dateSource: 'provider',
    durationSeconds: seconds,
    elapsedSeconds: seconds,
    averagePowerBasis: 'elapsed',
    distanceMeters: 10000,
    elevationMeters: 100,
    averagePowerWatts: power,
    averageHeartRateBpm: null,
  };
}
export async function seedBenchmarks(tracking = true) {
  const efforts = [
    ride('2025-11-04', 221, 900),
    ride('2025-11-18', 194),
    ride('2025-12-02', 200),
    ride('2025-12-09', 218, 1112),
    ride('2025-12-16', 160, 2400, benchmarkActivityId),
  ];
  const last = efforts.at(-1)!;
  await transaction(async (tx) => {
    await recordsRepository.saveMany('activity', efforts, tx);
    const lapIndex = Array.from({ length: 2400 }, (_, i) => (i < 720 ? 0 : i < 1920 ? 1 : 2));
    await savePowerStream(tx, {
      activityId: last.id,
      startedAt: last.startedAt,
      localDate: last.localDate,
      sampleSeconds: 1,
      watts: lapIndex.map((i) => (i === 1 ? 210 : 110)),
      lapIndex,
      distanceMeters: null,
    });
  });
  const commands: CommandInput[] = [
    {
      action: 'workout.create',
      values: {
        id: benchmarkWorkoutId,
        title: last.title,
        sport: last.sport,
        sportSubgroup: last.sportSubgroup,
        schedule: { kind: 'independent', date: last.localDate },
        durationSeconds: 2400,
        notes: 'Use the same trainer and riding position. Start a new lap for the work interval.',
      },
    },
    { action: 'workout.link', id: benchmarkWorkoutId, expectedRevision: 1, activityId: last.id },
  ];
  await owner(commands);
  const { name, sport, id } = indoorPower;
  if (tracking) {
    const changes: CommandInput[] = [
      {
        action: 'benchmark.define',
        name,
        sport,
        id,
        protocol: {
          metric: 'averagePower',
          timing: 'elapsed',
          direction: 'higher',
          unit: 'W',
          durationSeconds: 900,
        },
      },
    ];
    for (const [i, a] of efforts.entries()) {
      if (i === 1)
        changes.push({
          action: 'benchmark.revise',
          id,
          expectedRevision: 1,
          protocol: indoorPower.protocols[0]!,
        });
      const source = {
        activityId: a.id,
        ...(a === last && { lap: 2, workoutId: benchmarkWorkoutId }),
      };
      const { source: evidence } = await ownerBenchmarks({ activityId: a.id });
      changes.push({
        action: 'benchmark.attach',
        id,
        expectedRevision: 1,
        attemptId: randomUUID(),
        source,
        sourceRevision: evidence!.revision,
      });
    }
    await owner(changes);
  }
  return efforts;
}
