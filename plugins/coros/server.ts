import { corosFitImportSchema } from '@athlete-panel/contracts';
import { assert } from '../../packages/host/src/errors';
import type { ServerPlugin } from '../../packages/plugin-sdk/src';
import { FIT_LIMIT_BYTES, parseFitActivity } from './fit';
import {
  configure,
  disconnect,
  fitContext,
  importFitActivity,
  pause,
  runCorosJob,
  scheduleRecent,
  sleepAuthorize,
  sleepDisconnect,
  status,
  sync,
} from './service';
import { applyProfile, profileSuggestion } from './profile-sync';
import {
  pushWorkouts,
  runWorkoutJob,
  scheduleWorkoutPush,
  workoutSettings,
  workoutSync,
} from './workout-sync';

const ownerOperation =
  (handler: (body: unknown) => Promise<unknown>): ServerPlugin['operations'][string] =>
  async (body, context) => {
    assert(
      context.actor === 'owner',
      'owner_required',
      'COROS settings require the owner session.',
      403,
    );
    return handler(body);
  };

export default {
  operations: {
    status: () => status(),
    configure: ownerOperation(configure),
    sync: ownerOperation(sync),
    pause: ownerOperation(pause),
    disconnect: ownerOperation(disconnect),
    'sleep-authorize': ownerOperation(sleepAuthorize),
    'sleep-disconnect': ownerOperation(sleepDisconnect),
    'workout-sync': () => workoutSync(),
    'push-workouts': ownerOperation(pushWorkouts),
    'workout-settings': ownerOperation(workoutSettings),
    'profile-suggestion': () => profileSuggestion(),
    'apply-profile': ownerOperation(applyProfile),
  },
  uploads: {
    fit: {
      maxBytes: FIT_LIMIT_BYTES,
      handle: async (file, _metadata, context) => {
        assert(
          context.actor === 'owner',
          'owner_required',
          'Only the owner can import FIT files.',
          403,
        );
        assert(
          file.name.toLowerCase().endsWith('.fit'),
          'invalid_fit',
          'Choose a .fit file exported from COROS.',
        );
        const { timeZone, accountId } = await fitContext();
        const activity = parseFitActivity(file.bytes, timeZone, accountId);
        return corosFitImportSchema.parse(await importFitActivity(activity));
      },
    },
  },
  jobs: {
    'coros-recent': runCorosJob,
    'coros-history': runCorosJob,
    'coros-workouts': runWorkoutJob,
  },
  schedule: async () => {
    await scheduleRecent();
    await scheduleWorkoutPush();
  },
} satisfies ServerPlugin;
