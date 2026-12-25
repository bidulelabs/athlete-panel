import {
  RACE_MATCH_BATCH_SIZE,
  isRouteImport,
  type OwnerMatchCommand,
} from '@athlete-panel/contracts';
import { transaction, type Transaction } from '../packages/host/src/db';
import { AppError, RateLimitError } from '../packages/host/src/errors';
import { readRuntimePluginEnabled, withServerPlugin } from '../packages/host/src/plugins';
import {
  readActivityRoute,
  saveActivityRoute,
  cachedGarminRecording,
  garminRecordingKey,
} from '../plugins/activity-records/public/server';
import { decodeRecording, decodeStoredRoute } from '../plugins/race-analysis/public/server';
import { downloadGarminRaceFile, garminRaceAccess } from '../plugins/garmin/public/server';

type Original = ReturnType<typeof decodeRecording>;
export type DownloadedRoutes = ReadonlyMap<string, Original>;
type RecordedTrack = {
  gpx: string;
  measurements: Original['normalized'] | string | null;
  garminKey: string | null;
};

export async function raceDownloadAccess(tx: Transaction) {
  // Metadata is read in the caller's snapshot. Never consult a disabled provider.
  return (await readRuntimePluginEnabled('garmin', tx)) ? garminRaceAccess(tx) : null;
}

class GarminRequest extends Error {
  constructor(
    readonly id: string,
    readonly revision: string,
  ) {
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

// Share only concurrent reads of the same original for the same verified
// connection. Each transaction still validates the full decision independently.
const pending = new Map<string, Promise<Original>>();
async function readOriginal(id: string, revision: string, beforeDispatch: () => Promise<void>) {
  const key = JSON.stringify([revision, id]);
  const active = pending.get(key);
  if (active) return active;
  const read = withServerPlugin('garmin', () =>
    downloadGarminRaceFile(id, revision, beforeDispatch),
  )
    .then((file) => {
      if (!file) throw unavailable();
      const original = decodeRecording(file);
      if (!original.gpx)
        throw new AppError(
          'no_gps',
          'The Garmin original contains no GPS track. Your activity is unchanged. Review a link-only choice or upload a GPX or FIT.',
          409,
        );
      return original;
    })
    .finally(() => pending.delete(key));
  pending.set(key, read);
  return read;
}

// Garmin token refresh may take the domain lock. Roll back the validating pass,
// fetch only approved tracks outside the lock and repeat the entire owner action,
// including idempotency, grant, review and revision checks, before committing.
export async function withRecordedRoutes<T>(
  run: (tx: Transaction, downloaded: DownloadedRoutes) => Promise<T>,
  checkLiveGrant?: () => Promise<void>,
) {
  const downloaded = new Map<string, Original>();
  // The provider queue, token refresh or request spacing may take time. Replay
  // the decision after those waits. Only the exact same outstanding request is
  // permitted. Always roll back this probe before any network I/O.
  async function beforeDispatch(expected: GarminRequest) {
    try {
      await transaction(async (tx) => {
        await run(tx, downloaded);
        throw unavailable();
      });
    } catch (current) {
      if (current instanceof AppError && current.code === 'invalid_grant') throw current;
      if (
        !(current instanceof GarminRequest) ||
        current.id !== expected.id ||
        current.revision !== expected.revision
      )
        throw new AppError(
          'stale_context',
          'Recording access or evidence changed. Review the selection again.',
          409,
        );
    }
    // Grant expiry can also pass during the replay itself.
    await checkLiveGrant?.();
  }

  // A grant can change while a previous file is in flight. Validate the
  // complete batch before each next request as well as before the write.
  while (true) {
    try {
      return await transaction((tx) => run(tx, downloaded));
    } catch (error) {
      if (!(error instanceof GarminRequest)) throw error;
      if (downloaded.has(error.id) || downloaded.size >= RACE_MATCH_BATCH_SIZE) throw unavailable();
      try {
        downloaded.set(
          error.id,
          await readOriginal(error.id, error.revision, () => beforeDispatch(error)),
        );
      } catch (reason) {
        if (
          reason instanceof RateLimitError ||
          (reason instanceof AppError &&
            ['no_gps', 'invalid_grant', 'stale_context'].includes(reason.code))
        )
          throw reason;
        if (
          reason instanceof AppError &&
          reason.code === 'garmin_unavailable' &&
          reason.status === 502
        )
          throw new AppError(
            'garmin_unavailable',
            'Garmin could not return a readable original. Nothing changed. Retry later or review a link-only choice.',
            502,
          );
        throw unavailable();
      }
    }
  }
}

// Called only after checking every command, including route import permission.
export async function recordedRoutes(
  tx: Transaction,
  commands: readonly OwnerMatchCommand[],
  downloaded: DownloadedRoutes,
) {
  const tracks = new Map<string, RecordedTrack>();
  let missing: string | undefined;
  const save = new Map<string, string>();
  let access: Awaited<ReturnType<typeof raceDownloadAccess>> | undefined;
  for (const command of commands) {
    if (!isRouteImport(command.route) && command.route !== 'enrich') continue;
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
      if (isRouteImport(command.route)) {
        tracks.set(id, { ...decodeStoredRoute(record.gpx), garminKey: null });
        continue;
      }
    }
    const external = record.activity.externalId;
    if (
      !garmin ||
      (!record.gpx && command.route !== 'tryGarmin' && !record.activity.garminRouteAvailable)
    )
      throw unavailable();
    access ??= await raceDownloadAccess(tx);
    if (access?.status(external) !== 'ready') throw unavailable();
    const original = downloaded.get(external);
    if (!original?.gpx) {
      missing ??= external;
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
    save.set(id, gpx);
    tracks.set(id, { gpx, measurements: normalized, garminKey: garminRecordingKey(id, gpx) });
  }
  if (missing) {
    if (!access?.revision) throw unavailable();
    throw new GarminRequest(missing, access.revision);
  }
  // Only the revalidated transaction writes the routes and their measurements.
  for (const [id, gpx] of save) await saveActivityRoute(tx, id, gpx);
  return tracks;
}
