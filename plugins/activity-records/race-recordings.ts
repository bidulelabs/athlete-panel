import { createHash } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import {
  recordingCoverageSchema,
  recordingDataSchema,
  type RecordingCoverage,
  type RecordingData,
} from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';

type Measurements = {
  data: RecordingData;
  coverage: RecordingCoverage;
  first: number | null;
  last: number | null;
};

const keyPrefix = 'v1:';
export const garminRecordingKey = (id: string, gpx: string) =>
  createHash('sha256').update(keyPrefix).update(id).update(gpx).digest('hex');

// Check the same UTF-8 cache key as garminRecordingKey in one query. Only
// digests leave Activity Records, even when the owner selects twenty long tracks.
export async function uncachedGarminTrackDigests(tx: Transaction, ids: string[]) {
  const rows = await tx<{ activity_id: string; fingerprint: string }[]>`select activity_id,
    encode(sha256(convert_to(gpx,'UTF8')), 'hex') as fingerprint
    from activity_records.routes
    where activity_id=any(${ids}) and not exists (
      select 1 from activity_records.race_recordings
      where garmin_key=encode(sha256(convert_to(${keyPrefix}::text || activity_id || gpx, 'UTF8')), 'hex')
    )`;
  return new Map(rows.map((row) => [row.activity_id, row.fingerprint]));
}

// Only a confirmed original download gets a cache key. GPX-only legacy bindings
// must remain eligible for a separately confirmed enrichment.
export async function cachedGarminRecording(tx: Transaction, key: string) {
  const [row] = await tx<
    { digest: string }[]
  >`select digest from activity_records.race_recordings where garmin_key=${key} limit 1`;
  return row?.digest;
}

export async function bindRecording(
  tx: Transaction,
  id: string,
  recording: Measurements | string,
  garminKey: string | null,
) {
  let digest: string;
  if (typeof recording === 'string') digest = recording;
  else {
    const { coverage, data, first, last } = recording;
    const raw = Buffer.from(JSON.stringify(data));
    digest = createHash('sha256').update(raw).update(JSON.stringify(coverage)).digest('hex');
    const [existing] =
      await tx`select 1 from activity_records.recording_data where digest=${digest}`;
    if (!existing) {
      const payload = gzipSync(raw, { level: 1 });
      const [usage] =
        await tx`select coalesce(sum(octet_length(payload)),0) as bytes from activity_records.recording_data`;
      assert(
        payload.byteLength <= 16 * 1024 * 1024 &&
          Number(usage?.bytes ?? 0) + payload.byteLength <= 512 * 1024 * 1024,
        'storage_limit',
        'Race recording storage is full. Review retained recordings before importing more.',
      );
      await tx`insert into activity_records.recording_data(digest,payload,coverage,first_ms,last_ms)
        values (${digest},${payload},${tx.json(coverage)},${first},${last})
        on conflict (digest) do nothing`;
    }
  }
  await tx`insert into activity_records.race_recordings(recording_id,digest,garmin_key) values (${id},${digest},${garminKey})`;
}

// Private service for calculations. Never expose the payload through a workspace operation.
export async function recordedMeasurements(tx: Transaction, id: string) {
  const [row] = await tx<{ payload: Uint8Array }[]>`
    select payload from activity_records.race_recordings join activity_records.recording_data using(digest)
    where recording_id=${id}`;
  if (!row) return null;
  const raw = gunzipSync(row.payload, { maxOutputLength: 32 * 1024 * 1024 });
  return recordingDataSchema.parse(JSON.parse(raw.toString('utf8')));
}

export async function recordingMetadataById(tx: Transaction, ids: string[]) {
  const values = new Map<
    string,
    { coverage: RecordingCoverage; original: boolean; first: number | null; last: number | null }
  >();
  if (!ids.length) return values;
  const rows = await tx<
    {
      recording_id: string;
      coverage: unknown;
      first_ms: string | null;
      last_ms: string | null;
      original: boolean;
    }[]
  >`
    select recording_id,coverage,first_ms,last_ms,garmin_key is not null as original from activity_records.race_recordings
    join activity_records.recording_data using(digest) where recording_id=any(${ids})`;
  for (const row of rows)
    values.set(row.recording_id, {
      coverage: recordingCoverageSchema.parse(row.coverage),
      original: row.original,
      first: row.first_ms === null ? null : Number(row.first_ms),
      last: row.last_ms === null ? null : Number(row.last_ms),
    });
  return values;
}

export async function recordingMetadata(tx: Transaction, id: string) {
  return (await recordingMetadataById(tx, [id])).get(id);
}
