import type { OwnerMatchCommand } from '@athlete-panel/contracts';
import { transaction, type Transaction } from '../packages/host/src/db';
import { AppError, RateLimitError } from '../packages/host/src/errors';
import { isDeployedPluginEnabled } from '../packages/host/src/plugins';
import {
  readActivityRoute,
  saveActivityRoute,
  cachedGarminRecording,
  garminRecordingKey,
} from '../plugins/activity-records/public/server';
import { decodeRecording } from '../plugins/race-analysis/public/server';
import { downloadGarminRaceFile } from '../plugins/garmin/public/server';

type Original = ReturnType<typeof decodeRecording>;
export type DownloadedRoutes = ReadonlyMap<string, Original>;
type RecordedTrack = {
  gpx: string;
  measurements: Original['normalized'] | string;
  garminKey: string | null;
};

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
  const downloaded = new Map<string, Original>();
  try {
    return await transaction((tx) => run(tx, downloaded));
  } catch (error) {
    if (!(error instanceof GarminRequest)) throw error;
    for (const id of new Set(error.ids)) {
      try {
        const file = await downloadGarminRaceFile(id);
        if (!file) throw unavailable();
        const original = decodeRecording(file);
        if (!original.gpx) throw unavailable();
        downloaded.set(id, original);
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
  const tracks = new Map<string, RecordedTrack>();
  const missing: string[] = [];
  for (const command of commands) {
    if (command.route !== 'provider' && command.route !== 'enrich') continue;
    const id = command.activityId!;
    const record = await readActivityRoute(tx, id);
    if (!record) throw unavailable();
    const garmin = record.activity.provider === 'garmin';
    if (record.gpx) {
      const key = garmin ? garminRecordingKey(id, record.gpx) : null;
      const cached = key && (await cachedGarminRecording(tx, key));
      if (cached) {
        tracks.set(id, { gpx: record.gpx, measurements: cached, garminKey: key });
        continue;
      }
      if (command.route === 'provider') {
        const { normalized, gpx } = decodeRecording({
          name: 'route.gpx',
          bytes: Buffer.from(record.gpx),
        });
        tracks.set(id, { gpx: gpx!, measurements: normalized, garminKey: null });
        continue;
      }
    }
    if (
      !garmin ||
      !isDeployedPluginEnabled('garmin') ||
      (!record.gpx && !record.activity.garminRouteAvailable)
    )
      throw unavailable();
    const external = record.activity.externalId;
    const original = downloaded.get(external);
    if (!original?.gpx) {
      missing.push(external);
      continue;
    }
    const { gpx, normalized } = original;
    if (command.route === 'enrich') {
      const { series, recordedPauses } = normalized.coverage;
      if (
        gpx !== record.gpx ||
        !(series.heartRate || series.cadence || series.distance || recordedPauses)
      )
        throw new AppError(
          'no_enrichment',
          'No additional measurements for this exact track. Your recording is unchanged.',
          409,
        );
    }
    // Only the revalidated transaction writes the route and its measurements.
    await saveActivityRoute(tx, id, gpx);
    tracks.set(id, { gpx, measurements: normalized, garminKey: garminRecordingKey(id, gpx) });
  }
  if (missing.length) {
    if (downloaded.size) throw unavailable();
    throw new GarminRequest(missing);
  }
  return tracks;
}
