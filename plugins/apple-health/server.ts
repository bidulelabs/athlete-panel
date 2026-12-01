import { operationContracts } from '@athlete-panel/contracts';
import { loadWorkspace } from '../../instance/services';
import { transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import type { ServerPlugin } from '../../packages/plugin-sdk/src';
import { activeImportedActivitiesByField } from '../activity-records/public/server';
import { excludeHeartRateSource, sweepUnmatchedHeartRate } from './heart-rate-store';
import { readHeartRateZones } from './heart-rate-zones';
import { linkedWorkouts, persistRetractions } from './import';
import { connectionStatus, disconnect, issueToken, status } from './repository';

export default {
  schedule: sweepUnmatchedHeartRate,
  operations: {
    status: () => status(),
    'heart-rate-zones': (body) => {
      const { activityId } =
        operationContracts['apple-health']['heart-rate-zones'].input.parse(body);
      return readHeartRateZones(activityId);
    },
    'issue-token': () => issueToken(),
    disconnect: () => disconnect(),
    'set-source': async (body) => {
      const { name, excluded } = operationContracts['apple-health']['set-source'].input.parse(body);
      return transaction(async (tx) => {
        const [source] = await tx<{ excluded: boolean }[]>`
          select excluded from apple_health.sources where name=${name}`;
        assert(source, 'not_found', 'This recording source has not uploaded any workouts.', 404);
        if (source.excluded === excluded) return connectionStatus(tx);
        if (excluded) {
          const existing = await activeImportedActivitiesByField(
            tx,
            'apple-health',
            ['appleHealth', 'recordingSource'],
            name,
          );
          await tx`update apple_health.workouts set issues='{}' where issues <> '{}'
            and (recording_source=${name} or activity_id=any(${existing.map((activity) => activity.id)}::uuid[]))`;
          const state = await loadWorkspace(tx, undefined, { records: 'linked' });
          await persistRetractions(tx, existing, 'excluded', linkedWorkouts(state.workouts));
          await excludeHeartRateSource(tx, name);
        }
        await tx`update apple_health.sources set excluded=${excluded} where name=${name}`;
        return connectionStatus(tx);
      });
    },
  },
} satisfies ServerPlugin;
