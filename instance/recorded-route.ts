import type { OwnerMatchCommand } from '@athlete-panel/contracts';
import { transaction, type Transaction } from '../packages/host/src/db';
import { AppError, RateLimitError } from '../packages/host/src/errors';
import { withServerPlugin, readRuntimePluginEnabled } from '../packages/host/src/plugins';
import { readActivityRoute, saveActivityRoute } from '../plugins/activity-records/public/server';
import { recordingGpx } from '../plugins/race-analysis/public/server';
import { downloadGarminRaceFile } from '../plugins/garmin/public/server';

export type DownloadedRoutes = ReadonlyMap<string, string>;

class GarminRequest extends Error {
  constructor(readonly ids: string[]) {
    super('Garmin tracks require an unlocked request.');
  }
}

function unavailable() {
  return new AppError(
    'no_route',
    'Route retrieval failed. Nothing changed. Retry or select link only in a new decision.',
    409,
  );
}

// Garmin token refresh may take the domain lock. Roll back the validating pass,
// fetch only approved tracks outside the lock and repeat the entire owner action,
// including idempotency, grant, review and revision checks, before committing.
export async function withRecordedRoutes<T>(
  run: (tx: Transaction, downloaded: DownloadedRoutes) => Promise<T>,
) {
  const downloaded = new Map<string, string>();
  try {
    return await transaction((tx) => run(tx, downloaded));
  } catch (error) {
    if (!(error instanceof GarminRequest)) throw error;
    for (const id of new Set(error.ids)) {
      try {
        const file = await withServerPlugin('garmin', () => downloadGarminRaceFile(id));
        if (!file) throw unavailable();
        downloaded.set(id, recordingGpx(file));
      } catch (reason) {
        if (reason instanceof RateLimitError) throw reason;
        throw unavailable();
      }
    }
  }
  return transaction((tx) => run(tx, downloaded));
}

// Called only after checking every command, including route import permission.
export async function recordedRoutes(
  tx: Transaction,
  commands: readonly OwnerMatchCommand[],
  downloaded: DownloadedRoutes,
) {
  const tracks = new Map<string, string>();
  const missing: string[] = [];
  for (const command of commands) {
    if (command.route !== 'provider') continue;
    const id = command.activityId!;
    const record = await readActivityRoute(tx, id);
    if (record?.gpx) tracks.set(id, record.gpx);
    else if (
      record?.activity.provider === 'garmin' &&
      record.activity.garminRouteAvailable &&
      (await readRuntimePluginEnabled('garmin', tx))
    ) {
      const external = record.activity.externalId;
      const gpx = downloaded.get(external);
      if (gpx) {
        // This is the revalidated transaction. Cache and race assets commit or roll back together.
        await saveActivityRoute(tx, id, gpx);
        tracks.set(id, gpx);
      } else missing.push(external);
    } else throw unavailable();
  }
  if (missing.length) {
    if (downloaded.size) throw unavailable();
    throw new GarminRequest(missing);
  }
  return tracks;
}
