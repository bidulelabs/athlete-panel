import { operationContracts } from '@athlete-panel/contracts';
import { loadWorkspace } from '../../instance/services';
import { readTransaction, transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import type { ServerPlugin } from '../../packages/plugin-sdk/src';
import {
  activeImportedActivitiesByField,
  importedActivitiesById,
} from '../activity-records/public/server';
import {
  excludeHeartRateSource,
  importHeartRateSamples,
  sweepUnmatchedHeartRate,
  workoutHeartReview,
} from './heart-rate-store';
import { readHeartRateZones } from './heart-rate-zones';
import { persistRetractions } from './import';
import { linkedWorkouts, reconcileAppleCopies } from './reconcile-copies';
import { connectionStatus, disconnect, issueToken, status } from './repository';

export default {
  schedule: sweepUnmatchedHeartRate,
  operations: {
    status: () => status(),
    'heart-review': (body) => {
      const { activityId } = operationContracts['apple-health']['heart-review'].input.parse(body);
      return readTransaction((tx) => workoutHeartReview(tx, activityId));
    },
    'decide-heart-review': (body) => {
      const action = operationContracts['apple-health']['decide-heart-review'].input.parse(body);
      return transaction((tx) => workoutHeartReview(tx, action.activityId, action));
    },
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
        await tx`update apple_health.sources set excluded=${excluded} where name=${name}`;
        if (excluded) {
          const existing = await activeImportedActivitiesByField(
            tx,
            'apple-health',
            ['appleHealth', 'recordingSource'],
            name,
          );
          // Source exclusion also withdraws retained copies that are currently
          // absent from the calendar. Including the source still requires a resend.
          const retained = await tx<{ activity_id: string }[]>`
            select i.activity_id from apple_health.workouts i
            join apple_health.workout_windows w on i.uuid=w.workout_uuid
            where w.recording_source=${name} and not i.deleted
              and i.activity_id<>all(${existing.map((a) => a.id)}::uuid[])`;
          const copies = await importedActivitiesById(
            tx,
            'apple-health',
            retained.map((r) => r.activity_id),
          );
          for (const record of copies.values()) if (record.deleted) existing.push(record.activity);
          await tx`update apple_health.workouts set issues='{}' where issues <> '{}'
            and (recording_source=${name} or activity_id=any(${existing.map((activity) => activity.id)}::uuid[]))`;
          const state = await loadWorkspace(tx, undefined, { records: 'linked' });
          const ranges = await persistRetractions(
            tx,
            existing,
            'excluded',
            linkedWorkouts(state.workouts),
          );
          await reconcileAppleCopies(tx, existing, state);
          await excludeHeartRateSource(tx, name);
          await importHeartRateSamples(tx, [], { ranges, recoverPending: true });
        }
        return connectionStatus(tx);
      });
    },
  },
} satisfies ServerPlugin;
