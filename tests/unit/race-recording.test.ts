import { randomUUID } from 'node:crypto';
import { Encoder, Profile, type SessionMesg } from '@garmin/fitsdk';
import { expect, it } from 'vitest';
import {
  recordingDataSchema,
  raceRecordingSchema,
  raceLinkCommandSchema,
  ownerMatchCommandSchema,
} from '@athlete-panel/contracts';
import { decodeRecording } from '../../plugins/race-analysis/parse';
import { recordedFit } from '../fixtures/race-recording';
import { syntheticGpx } from '../fixtures/race-analysis';

it.each(['stationary', 'short'] as const)(
  'retains the timed samples independently of %s FIT positions',
  (mode) => {
    const recording = decodeRecording(recordedFit(mode));
    expect(recording.gpx).toBeNull();
    expect(recording.normalized.coverage).toMatchObject({
      timestampedSamples: 6,
      elapsedSeconds: 210,
      series: { position: { samples: 6 }, heartRate: { samples: 5 } },
    });
  },
);
it.each(['stationary', false] as const)(
  'keeps a timed FIT with pause evidence and no other sensors, GPS %s',
  (gps) => {
    const { gpx, normalized } = decodeRecording(recordedFit(gps, undefined, { sensors: false }));
    expect(gpx).toBeNull();
    expect(normalized.coverage.recordedPauses).toEqual({ count: 1, seconds: 90 });
    expect(Object.keys(normalized.coverage.series)).toEqual(gps ? ['position'] : []);
  },
);

it('retains stationary position samples alone but rejects an empty clock', () => {
  const sparse = { sensors: false, pause: false };
  expect(
    decodeRecording(recordedFit('stationary', undefined, sparse)).normalized.coverage.series
      .position?.samples,
  ).toBe(6);
  expect(() => decodeRecording(recordedFit(false, undefined, sparse))).toThrow(
    /timestamped measurements/,
  );
});

const gpx = (xml: string) => decodeRecording({ name: 'watch.gpx', bytes: Buffer.from(xml) });
it.each([true, false])('keeps elapsed time and a 90 s recorded pause, GPS %s', (gps) => {
  const { normalized, gpx } = decodeRecording(recordedFit(gps));
  expect(!!gpx).toBe(gps);
  expect(normalized.coverage).toMatchObject({
    format: 'fit',
    elapsedSeconds: 210,
    timestampedSamples: 6,
    recordedPauses: { count: 1, seconds: 90 },
    series: {
      distance: { samples: 6, unit: 'm' },
      heartRate: { samples: 5, unit: 'bpm' },
      cadence: { samples: 6, unit: 'cycles/min' },
    },
  });
  const { samples } = recordingDataSchema.parse(normalized.data);
  expect(samples[2]![4]).toEqual(samples[3]![4]);
  expect(samples[2]![5]).toBeNull();
  expect(samples[3]![6]).toEqual(0);
  expect(samples[3]![7]).toEqual('gap');
  expect(!!normalized.coverage.series.position).toBe(gps);
  expect(gpx ?? '').not.toMatch(/heartRate|cadence|personal-watch/);
});

const point = (seconds?: number, extension = '') =>
  '<trkpt lat="45.00" lon="6">' +
  (seconds === undefined
    ? ''
    : '<time>' + new Date(1700000000000 + seconds * 1000).toISOString() + '</time>') +
  extension +
  '</trkpt>';
it('keeps repeated clocks, marks gaps and missing timestamps, and reads only point extensions', () => {
  const { normalized } = gpx(
    '<gpx xmlns:t="urn:test"><trk><trkseg>' +
      point(
        0,
        '<extensions><t:TrackPointExtension><t:hr>144</t:hr><t:cad>85</t:cad></t:TrackPointExtension></extensions>',
      ) +
      point(0) +
      point() +
      point(30) +
      point(100) +
      '</trkseg><trkseg>' +
      point(105) +
      '</trkseg></trk></gpx>',
  );
  expect(normalized.coverage).toMatchObject({
    duplicateTimestamps: 1,
    gaps: 3,
    missingTimestamps: 1,
    recordedPauses: null,
    timestampedSamples: 5,
    series: { heartRate: { samples: 1 }, cadence: { samples: 1 } },
  });
  expect(normalized.data.samples.map((s) => s[7])).toEqual([
    null,
    null,
    'missing-time',
    'gap',
    'segment',
  ]);
  expect(normalized.coverage.series.elevation).toBeUndefined();
  expect(() => gpx('<gpx><trk><trkseg>' + point(5) + point(4) + '</trkseg></trk></gpx>')).toThrow(
    /ordered timestamps/,
  );
});
it('keeps geometry-only GPX distinct and returns bounded metadata for long sensor-free tracks', () => {
  const untimed = gpx(syntheticGpx()).normalized.coverage;
  expect(untimed.series).toEqual({});
  expect(untimed.elapsedSeconds).toBeNull();
  const { coverage, data } = gpx(syntheticGpx({ count: 20000, seconds: 19999 })).normalized;
  expect(data.samples.length).toBe(20000);
  expect(coverage.series.heartRate).toBeUndefined();
  expect(coverage.series.cadence).toBeUndefined();
  expect(JSON.stringify(coverage).length).toBeLessThan(512);
  const response = raceRecordingSchema.parse({
    raceId: randomUUID(),
    recordingRevision: 1,
    source: 'manual',
    provenance: 'owner-upload',
    status: 'recorded',
    sensorsShared: false,
    coverage,
  });
  expect(raceRecordingSchema.safeParse({ ...response, data }).success).toBe(false);
  const sensors = decodeRecording(recordedFit()).normalized.coverage;
  expect(raceRecordingSchema.safeParse({ ...response, coverage: sensors }).success).toBe(false);
  expect(
    raceRecordingSchema.safeParse({ ...response, coverage: sensors, sensorsShared: true }).success,
  ).toBe(true);
});

it('limits enrichment to owner decisions and rejects multisport recording uploads', () => {
  const command = ownerMatchCommandSchema.parse({
    action: 'raceLink.set',
    operation: 'relink',
    raceId: randomUUID(),
    activityId: randomUUID(),
    expectedRaceRevision: 1,
    expectedLinkRevision: 1,
    expectedActivityRevision: 1,
    matchDigest: 'a'.repeat(64),
    route: 'enrich',
  });
  expect(raceLinkCommandSchema.safeParse(command).success).toBe(false);
  const encoder = new Encoder();
  const session: SessionMesg = { sport: 'multisport' };
  encoder.onMesg(Profile.MesgNum.SESSION, session);
  expect(() => decodeRecording({ name: 'multi.fit', bytes: encoder.close() })).toThrow(
    expect.objectContaining({ code: 'invalid_fit' }),
  );
});
