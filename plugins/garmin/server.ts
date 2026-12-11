import {
  configure,
  setKeyExpiry,
  sync,
  pause,
  disconnect,
  coveragePage,
  runGarminJob,
  scheduleRecent,
} from './service';
import type { ServerPlugin } from '../../packages/plugin-sdk/src';
export default {
  operations: {
    configure,
    'set-key-expiry': setKeyExpiry,
    sync,
    pause,
    disconnect,
    coverage: coveragePage,
  },
  jobs: {
    'garmin-recent': runGarminJob,
    'garmin-history': runGarminJob,
    'garmin-catchup': runGarminJob,
    'garmin-late-uploads': runGarminJob,
    'garmin-reconcile': runGarminJob,
    'garmin-match-activities': runGarminJob,
  },
  schedule: scheduleRecent,
} satisfies ServerPlugin;
