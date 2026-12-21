import { raceFileLimit, igpsportFileImportSchema } from '@athlete-panel/contracts';
import { transaction } from '../../packages/host/src/db';
import { AppError, assert } from '../../packages/host/src/errors';
import type { ServerPlugin } from '../../packages/plugin-sdk/src';
import { importRideFile, RideImportError } from './import';
import { readStatus } from './service';
import { connect, disconnect, pause, runIgpsportJob, scheduleSync, syncNow } from './service';
import { IgpsportError } from './transport';

export default {
  operations: {
    status: () => readStatus(),
    connect,
    sync: syncNow,
    pause,
    disconnect,
  },
  uploads: {
    /**
     * Imports an original FIT copied from the bike computer over USB. It needs no
     * account, so it keeps working when the unofficial endpoints change.
     */
    fit: {
      maxBytes: raceFileLimit,
      handle: async (file) => {
        assert(
          file.name.toLowerCase().endsWith('.fit'),
          'file_type',
          'Choose a .fit file from the computer’s iGPSPORT/Activities folder.',
        );
        try {
          const result = await transaction((tx) =>
            importRideFile(tx, { ride: { rideId: null, title: null }, bytes: file.bytes }),
          );
          return igpsportFileImportSchema.parse(result);
        } catch (error) {
          if (error instanceof RideImportError) throw new AppError('ride_conflict', error.message);
          if (error instanceof IgpsportError) throw new AppError(error.code, error.message);
          throw error;
        }
      },
    },
  },
  jobs: {
    'igpsport-sync': runIgpsportJob,
  },
  schedule: scheduleSync,
} satisfies ServerPlugin;
