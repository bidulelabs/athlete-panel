import { gzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { canLinkSport } from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
import { sampleSummary } from '../../plugins/activity-records/sample-intervals';
import {
  consistentHeartRate,
  importHeartRateSamples,
} from '../../plugins/apple-health/heart-rate-store';
import { automaticSeries, reviewSeries } from '../../plugins/apple-health/heart-quality';
import { secondsInHeartRateZones } from '../../plugins/apple-health/heart-rate-zones';
import { normalizeWorkout } from '../../plugins/apple-health/normalize';
import { normalizeActivities } from '../../plugins/garmin/normalize';
import { parseUpload, readUpload } from '../../plugins/apple-health/protocol';
import { parseTrack } from '../../plugins/race-analysis/parse';
import {
  appleBatch,
  appleConnectionTest,
  appleHeartRate,
  appleRoutePoints,
  appleUuid,
  appleWorkout,
  outdoorHeart,
} from '../fixtures/apple-health';

describe('cross-source heart-rate evidence', () => {
  const stream = Array.from({ length: 61 }, (_, i) => ({ elapsedSeconds: i * 10, bpm: 140 }));
  it('uses elapsed coverage and interval weighting, including irregular sampling and equal timestamps', () => {
    const irregular = stream.flatMap((reading, i) =>
      i % 3 === 0 ? [reading] : i % 3 === 1 ? [{ ...reading, bpm: 146 }] : [],
    );
    expect(consistentHeartRate([...irregular, ...irregular].reverse(), 600, 144)).toBe(true);
    expect(consistentHeartRate(irregular, 600, 143)).toBe(false);
    expect(consistentHeartRate(irregular, 600, null)).toBe(false);
    expect(consistentHeartRate(stream.slice(3), 600, 140)).toBe(true);
    expect(consistentHeartRate(stream.slice(4), 600, 140)).toBe(false);
    expect(consistentHeartRate(stream.slice(0, 26), 250, 140)).toBe(false);
  });
  it('rejects ambient readings, internal dropouts and edge conflicts despite high coverage', () => {
    expect(
      consistentHeartRate(
        stream.filter((_, i) => i % 6 === 0),
        600,
        140,
      ),
    ).toBe(false);
    const dense = Array.from({ length: 1001 }, (_, i) => ({ elapsedSeconds: i, bpm: 140 }));
    expect(consistentHeartRate([...dense.slice(0, 5), ...dense.slice(35)], 1000, 140)).toBe(false);
    for (const elapsedSeconds of [0, 20, 600])
      expect(consistentHeartRate([...stream, { elapsedSeconds, bpm: 150 }], 600, 140)).toBe(false);
  });
});

describe('outdoor alternate writer in v0.23', () => {
  const continuous = outdoorHeart(false);
  const gap = outdoorHeart(true);
  const full = { from: 0, to: 5007 };

  it('distinguishes a missing edge from the same amount of missing time inside', () => {
    const trimmed = continuous.filter((r) => r.elapsedSeconds >= 40);
    expect(consistentHeartRate(trimmed, 5007, 146.3)).toBe(true);
    expect(consistentHeartRate(continuous.slice(50), 5007, 146.3)).toBe(false);
    const internal = continuous.filter((r) => r.elapsedSeconds <= 4700 || r.elapsedSeconds >= 4740);
    expect(consistentHeartRate(internal, 5007, 146.3)).toBe(false);
  });

  it('counts several short intervals including 30 s, but rejects even one 31 s interval', () => {
    const short = continuous.filter(
      ({ elapsedSeconds: t }) =>
        !(t > 100 && t < 120) && !(t > 500 && t < 525) && !(t > 2000 && t < 2030),
    );
    expect(sampleSummary(full, short).whole.heartRate?.coveredSeconds).toBe(5005);
    expect(consistentHeartRate(short, 5007, 146.3)).toBe(true);
    const longer = short.map((r) =>
      r.elapsedSeconds === 2030 ? { ...r, elapsedSeconds: 2031 } : r,
    );
    expect(consistentHeartRate(longer, 5007, 146.3)).toBe(false);
  });

  it('drops all 37 seconds despite matching rounded means, over 99% coverage and an intact test', () => {
    expect(sampleSummary(full, gap).whole.heartRate).toEqual({
      coveredSeconds: 4968,
      averageBpm: 146,
    });
    expect(sampleSummary({ from: 900, to: 4500 }, gap).whole.heartRate).toEqual({
      coveredSeconds: 3600,
      averageBpm: 146,
    });
    expect(consistentHeartRate(gap, 5007, 146.3)).toBe(false);
  });

  it.each([
    [146.3, 146.6, false],
    [146.1, 146.4, true],
    [146.3, 147.3, false],
    [146.3, 148.3, false],
    [146.3, 151.3, false],
    [145.51, 146.49, true],
  ] as const)('compares summary %s with a continuous %s bpm series', (summary, bpm, expected) => {
    const series = continuous.map((r) => ({ ...r, bpm }));
    expect(sampleSummary(full, series).whole.heartRate?.averageBpm).toBeCloseTo(bpm, 6);
    expect(consistentHeartRate(series, 5007, summary)).toBe(expected);
  });

  it('keeps strict agreement and continuity for automatic matching and owner review', () => {
    expect(reviewSeries(gap, 5007, 146.3, true)).toBeUndefined();
    expect(
      reviewSeries(
        continuous.map((r) => ({ ...r, bpm: 146.6 })),
        5007,
        146.3,
        true,
      ),
    ).toBeUndefined();
  });

  it('requires observed seconds, summary agreement and one dominant sensor before automatic selection', () => {
    const sensor = Array.from({ length: 600 }, (_, elapsedSeconds) => ({
      elapsedSeconds,
      bpm: 140,
    }));
    expect(automaticSeries(sensor, 600, 140, true, 606)).toEqual({
      perSecond: false,
      coverage: 599 / 600,
    });
    expect(automaticSeries(sensor, 600, 140, true, 607)).toBeUndefined();
    expect(automaticSeries(sensor, 600, null, true, 600)).toBeUndefined();
    expect(automaticSeries(sensor, 600, 141, true, 600)).toBeUndefined();
    expect(automaticSeries(sensor, 600, 140, false, 600)).toBeUndefined();
    const sparse = sensor.filter((r) => r.elapsedSeconds % 10 !== 1);
    expect(reviewSeries(sparse, 600, 140, true)).toBeDefined();
    expect(automaticSeries(sparse, 600, 140, true, sparse.length)).toBeUndefined();
    const doubled = sensor.flatMap((r) => [r, r]);
    expect(automaticSeries(doubled, 600, 140, true, 1209)?.perSecond).toBe(true);
    expect(automaticSeries(doubled, 600, 140, true, 1210)).toBeUndefined();
  });

  it('only considers close pairs from a regular whole-second series for sensor review', () => {
    const paired = Array.from({ length: 1200 }, (_, i) => ({
      elapsedSeconds: Math.floor(i / 2),
      bpm: 140 + (i % 2),
    }));
    expect(reviewSeries(paired, 600, 141, true)).toEqual({ perSecond: true, coverage: 1 });
    expect(reviewSeries(paired, 600, 141, false)).toBeUndefined();
    expect(reviewSeries(paired, 600, 143, true)).toBeUndefined();
    expect(reviewSeries(paired.slice(0, 1040), 600, 141, true)).toBeUndefined();
    expect(
      reviewSeries(
        paired.map((r, i) => (i === 1 ? { ...r, bpm: 160 } : r)),
        600,
        141,
        true,
      ),
    ).toBeUndefined();
    expect(
      reviewSeries(
        paired.map((r, i) => (i % 2 ? { ...r, bpm: 144 } : r)),
        600,
        142,
        true,
      ),
    ).toBeUndefined();
  });
});

describe('Sync for Health v1', () => {
  it('normalizes phone HR before storage and skips malformed samples individually', async () => {
    // JSONEncoder can escape the slash. HealthKit supplies uppercase UUIDs and
    // the phone can express an instantaneous sample in its local time zone.
    const sample = JSON.parse(String.raw`{
      "tipo":"HKQuantityTypeIdentifierHeartRate","uuid":"12345678-ABCD-7123-A123-123456789ABC",
      "unita":"count\/min","valore":140,"fonte":"  Synthetic Watch  ",
      "inizio":"2026-11-17T10:12:00+01:00","fine":"2026-11-17T10:12:00+01:00"
    }`);
    const upload = parseUpload(
      appleBatch({
        campioni: [
          sample,
          { ...sample, uuid: sample.uuid.toLowerCase() },
          { ...sample, uuid: '12345678-abcd-0123-a123-123456789abc' },
          appleHeartRate(3, 0, 140, { unita: 'bpm' }),
          appleHeartRate(4, 0, 140, { fonte: ' ' }),
          appleHeartRate(5, 0, 140, { inizio: '2026-11-17T10:12:00' }),
          appleHeartRate(6, 0, 140, { tipo: 'HKQuantityTypeIdentifierRestingHeartRate' }),
        ],
      }),
    );
    if (upload.kind !== 'batch') throw new Error('Expected a data batch');
    // Capture only the rows passed to the insert. No deletion hits or SQL results.
    const json = vi.fn((rows: unknown) => rows);
    const tx = Object.assign(async () => [], { json }) as unknown as Transaction;
    const result = await importHeartRateSamples(tx, upload.batch.campioni, { ranges: [] });
    expect(result.received).toBe(6);
    expect(json).toHaveBeenCalledWith([
      {
        uuid: sample.uuid.toLowerCase(),
        recording_source: 'Synthetic Watch',
        started_at: '2026-11-17T09:12:00.000Z',
        ended_at: '2026-11-17T09:12:00.000Z',
        bpm: 140,
      },
    ]);
  });

  it('reads the connection probe, diagnostic envelope, and compressed workout batch', async () => {
    expect(parseUpload(appleConnectionTest)).toEqual({ kind: 'test' });
    expect(parseUpload(appleBatch({ diagnostica: { righe: ['private diagnostic'] } }))).toEqual({
      kind: 'diagnostics',
    });
    const body = new Uint8Array(
      gzipSync(JSON.stringify(appleBatch({ allenamenti: [appleWorkout(1)] }))),
    );
    const request = new Request('https://athlete.example/api/apple-health/workouts', {
      method: 'POST',
      body,
      headers: { 'Content-Encoding': 'gzip' },
    });
    await expect(readUpload(request)).resolves.toMatchObject({
      kind: 'batch',
      batch: { allenamenti: [appleWorkout(1)] },
    });
    expect(() => parseUpload({ ...appleConnectionTest, allenamenti: [appleWorkout(1)] })).toThrow();
    expect(() => parseUpload({ ...appleConnectionTest, versione: 2 })).toThrow();
  });

  it.each(['identity', 'gzip'])(
    'reads a 64 MiB workout batch with %s encoding',
    async (encoding) => {
      const workout = appleWorkout(1, { percorso: appleRoutePoints });
      const json = JSON.stringify(appleBatch({ allenamenti: [workout] })).padEnd(64 * 1024 * 1024);
      const request = new Request('https://athlete.example/api/apple-health/workouts', {
        method: 'POST',
        body: encoding === 'gzip' ? new Uint8Array(gzipSync(json)) : json,
        headers: { 'Content-Encoding': encoding },
      });
      await expect(readUpload(request)).resolves.toMatchObject({
        kind: 'batch',
        batch: { allenamenti: [workout] },
      });
    },
  );

  it('accepts the phone page overflow and caps the combined upload entries', () => {
    const sample = appleHeartRate(1, 0, 150);
    const batch = appleBatch({
      campioni: Array(5098).fill(sample),
      allenamenti: [appleWorkout(2)],
      eliminati: [appleUuid(3)],
    });
    expect(parseUpload(batch)).toMatchObject({ kind: 'batch' });
    expect(() => parseUpload({ ...batch, eliminati: [appleUuid(3), appleUuid(4)] })).toThrow();
    expect(() => parseUpload({ ...appleConnectionTest, campioni: [sample] })).toThrow();
    expect(() => parseUpload(appleBatch({ diagnostica: {}, campioni: [] }))).toThrow();
  });
  it('allows exactly 24 hours of send-clock skew regardless of the workout date', () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-30T12:00:00Z'));
    try {
      expect(parseUpload(appleBatch({ inviato: '2026-12-01T12:00:00Z' })).kind).toBe('batch');
      expect(() => parseUpload(appleBatch({ inviato: '2026-12-01T12:00:00.001Z' }))).toThrow(
        /iPhone date and time/,
      );
    } finally {
      now.mockRestore();
    }
  });

  it.each([
    ['1 km', 1000],
    ['150 cm', 1.5],
  ] as const)('converts recorded elevation of %s to meters', (value, expected) => {
    const workout = appleWorkout(1, {
      metadati: { HKElevationAscended: value, HKElevationDescended: value },
    });
    expect(normalizeWorkout(workout, 'UTC')?.facts).toMatchObject({
      elevationMeters: expected,
      elevationLossMeters: expected,
    });
  });

  it('bounds both the wire bytes and the gzip expansion', async () => {
    const url = 'https://athlete.example/api/apple-health/workouts';
    const overLimit = 64 * 1024 * 1024 + 1;
    await expect(
      readUpload(
        new Request(url, {
          method: 'POST',
          body: '{}',
          headers: { 'Content-Length': String(overLimit) },
        }),
      ),
    ).rejects.toMatchObject({ status: 413 });
    const body = new Uint8Array(gzipSync(Buffer.alloc(overLimit)));
    await expect(
      readUpload(
        new Request(url, {
          method: 'POST',
          body,
          headers: { 'Content-Encoding': 'gzip' },
        }),
      ),
    ).rejects.toMatchObject({ status: 413 });
  });

  it.each([
    ['2026-01-01T00:30:00Z', 'America/Los_Angeles', '2025-12-31'],
    ['2026-03-29T22:30:00Z', 'Europe/Paris', '2026-03-30'],
  ])('assigns both imports the same local day at %s in %s', (instant, zone, day) => {
    const garmin = normalizeActivities([{ activityId: '1', startTimeGMT: instant }], zone)[0];
    const apple = normalizeWorkout(
      appleWorkout(1, {
        inizio: instant,
        fine: instant,
        metadati: { HKTimeZone: 'Unknown/Zone' },
      }),
      zone,
    );
    expect(garmin).toMatchObject({ localDate: day, dateSource: 'inferred' });
    expect(apple?.facts).toMatchObject({ localDate: day, dateSource: 'inferred' });
  });

  it('preserves provider facts and zeroes and falls back to the profile timezone', () => {
    const run = normalizeWorkout(
      appleWorkout(1, {
        inizio: '2026-11-17T23:30:00Z',
        fine: '2026-11-18T00:15:00Z',
        durata_s: 0,
        distanza_m: null,
        metadati: {
          HKTimeZone: 'Europe/Paris',
          HKIndoorWorkout: '1',
          HKElevationAscended: '10 ft',
        },
      }),
      'UTC',
    );
    expect(run?.facts).toMatchObject({
      localDate: '2026-11-18',
      dateSource: 'provider',
      durationSeconds: 0,
      distanceMeters: null,
      elevationMeters: 3.048,
      sport: 'running',
      sportSubgroup: 'indoor_running',
      averageHeartRateBpm: 148,
      maxHeartRateBpm: 171,
    });
    expect(
      normalizeWorkout(
        appleWorkout(2, {
          inizio: '2026-11-17T23:30:00Z',
          fine: '2026-11-18T00:15:00Z',
          attivita: 'activity_444',
          metadati: undefined,
        }),
        'Europe/Paris',
      )?.facts,
    ).toMatchObject({
      localDate: '2026-11-18',
      dateSource: 'inferred',
      sportResolution: 'unresolved',
    });
  });

  it.each([
    ['swim_bike_run', 'multi_sport', null],
    ['multisport', 'multi_sport', null],
    ['pilates', 'fitness_equipment', 'pilates'],
    ['elliptical', 'fitness_equipment', 'elliptical'],
    ['traditional_strength_training', 'fitness_equipment', 'strength_training'],
    ['mixed_cardio', 'fitness_equipment', 'indoor_cardio'],
    ['tennis', 'racket_sports', 'tennis_v2'],
    ['rowing', 'water_sports', 'rowing_v2'],
    ['cross_country_skiing', 'winter_sports', 'cross_country_skiing_ws'],
    ['paddle_sports', 'water_sports', 'paddling_v2'],
    ['kayaking', 'water_sports', 'kayaking_v2'],
    ['wheelchair_walk_pace', 'para_sports', 'wheelchair_push_walk'],
    ['wheelchair_run_pace', 'para_sports', 'wheelchair_push_run'],
    ['high_intensity_interval_training', 'fitness_equipment', 'hiit'],
    ['other', 'other', null],
  ])('matches the phone workout type %s to a planned session', (attivita, sport, sportSubgroup) => {
    const activity = normalizeWorkout(appleWorkout(1, { attivita }), 'UTC')!.facts;
    expect(activity).toMatchObject({
      sport,
      sportSubgroup,
      sportResolution: 'resolved',
      appleHealth: { workoutType: attivita },
    });
    expect(canLinkSport({ sport: sport!, sportSubgroup }, activity)).toBe(true);
  });

  it('links explicitly indoor rowing to the indoor rowing subgroup', () => {
    const activity = normalizeWorkout(
      appleWorkout(1, { attivita: 'rowing', metadati: { HKIndoorWorkout: '1' } }),
      'UTC',
    )!.facts;
    expect(
      canLinkSport({ sport: 'fitness_equipment', sportSubgroup: 'indoor_rowing' }, activity),
    ).toBe(true);
    expect(canLinkSport({ sport: 'water_sports', sportSubgroup: 'rowing_v2' }, activity)).toBe(
      false,
    );
  });

  it('round-trips the GPX with elevation and time while keeping route-derived ascent separate', () => {
    const result = normalizeWorkout(
      appleWorkout(1, {
        percorso: appleRoutePoints,
        metadati: {},
      }),
      'UTC',
    )!;
    expect(result.facts.elevationMeters).toBeNull();
    expect(result.facts.appleHealth.estimatedElevationMeters).toBeGreaterThan(0);
    const track = parseTrack(
      { name: 'run.gpx', bytes: Buffer.from(result.route!.gpx) },
      'reference',
    );
    expect(track.points).toHaveLength(6);
    expect(track.points[0]).toMatchObject({
      latitude: 45.46,
      longitude: 9.19,
      elevation: 122,
      time: Date.parse(appleRoutePoints[0]!.t),
    });
    expect(normalizeWorkout(appleWorkout(2, { percorso: [{ lat: 1000 }] }), 'UTC')).toMatchObject({
      invalidRoute: true,
      facts: { appleHealth: { routeAvailable: false } },
    });
  });
});

describe('Apple activity zone time', () => {
  const reading = (seconds: number, bpm: number) => ({ timestampMs: seconds * 1000, bpm });

  it('uses inclusive upper bounds, the earlier reading, and only gaps of up to 30 seconds', () => {
    expect(
      secondsInHeartRateZones(
        [
          reading(45, 151),
          reading(5, 120),
          reading(195, 130),
          reading(15, 150),
          reading(100, 151),
          reading(115, 130),
        ],
        [120, 150],
      ),
    ).toEqual([10, 30, 15]);
  });

  it('deduplicates equal readings and breaks both intervals at a conflicting timestamp', () => {
    expect(
      secondsInHeartRateZones(
        [
          reading(0, 110),
          reading(0, 110),
          reading(5, 130),
          reading(10, 135),
          reading(10, 132),
          reading(10, 132),
          reading(20, 155),
          reading(25, 145),
          reading(25, 145),
        ],
        [120, 150],
      ),
    ).toEqual([5, 0, 5]);
    expect(secondsInHeartRateZones([reading(0, 110), reading(30.001, 130)], [])).toEqual([0]);
  });
});
