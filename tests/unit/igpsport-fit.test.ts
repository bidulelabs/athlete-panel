import { describe, expect, it } from 'vitest';
import { classifyGarminSport, hasStoredRoute } from '@athlete-panel/contracts';
import { localDateFromActivity, readFitFacts, trackGpx } from '../../plugins/igpsport/fit';
import { fitSportKey, normalizeRide } from '../../plugins/igpsport/normalize';
import { IgpsportError } from '../../plugins/igpsport/transport';
import { FIT_EPOCH_MS, fitLocalTimestamp, rideFit } from '../fixtures/igpsport';

describe('iGPSPORT FIT decoding', () => {
  it('reads the session summary, device and track from an original file', () => {
    const facts = readFitFacts(rideFit());
    expect(facts).toMatchObject({
      startedAt: '2026-10-24T06:00:00.000Z',
      localDate: '2026-10-24',
      durationSeconds: 7200,
      distanceMeters: 58_400,
      elevationMeters: 812,
      elevationLossMeters: 806,
      averageHeartRateBpm: 143,
      maxHeartRateBpm: 176,
      averagePowerWatts: 207,
      normalizedPowerWatts: 224,
      trainingStressScore: 94.6,
      intensityFactor: 0.812,
      sport: 'cycling',
      subSport: 'road',
      deviceName: 'iGPSPORT iGS630',
      fileIdentity: 'device:3456789012:2026-10-24T05:59:00.000Z',
    });
    expect(facts.points).toHaveLength(30);
    expect(facts.points[0]).toMatchObject({ elevation: 900, time: '2026-10-24T06:00:00.000Z' });
    expect(facts.points[0]?.latitude).toBeCloseTo(45.1, 5);
    expect(facts.points[0]?.longitude).toBeCloseTo(6.2, 5);
  });

  it('leaves a measurement the device never recorded unknown rather than zero', () => {
    const facts = readFitFacts(rideFit({ power: false }));
    expect(facts).toMatchObject({
      averagePowerWatts: null,
      normalizedPowerWatts: null,
      trainingStressScore: null,
      intensityFactor: null,
      averageHeartRateBpm: 143,
    });
  });

  it('identifies a file without a device serial by the recording start instant', () => {
    expect(readFitFacts(rideFit({ serialNumber: null })).fileIdentity).toBe(
      'start:2026-10-24T06:00:00.000Z',
    );
    // Two copies of one recording resolve to the same identity whichever route brought them.
    expect(readFitFacts(rideFit()).fileIdentity).toBe(readFitFacts(rideFit()).fileIdentity);
    expect(readFitFacts(rideFit({ timeCreated: '2026-10-25T05:59:00Z' })).fileIdentity).not.toBe(
      readFitFacts(rideFit()).fileIdentity,
    );
  });

  it('refuses a damaged, empty or multi-session file with a legible message', () => {
    const bytes = rideFit();
    expect(() => readFitFacts(bytes.slice(0, bytes.length - 20))).toThrow(/incomplete or damaged/);
    expect(() => readFitFacts(rideFit({ sessions: 2 }))).toThrow(/more than one session/);
    expect(() => readFitFacts(rideFit({ sessions: 0 }))).toThrow(/records no session/);
    expect(() => readFitFacts(new Uint8Array(32))).toThrow(IgpsportError);
  });
});

describe('the rider’s calendar day', () => {
  const activity = (localWallTime: string | null, timestamp = '2026-10-24T08:00:00Z') => ({
    timestamp: new Date(timestamp),
    ...(localWallTime === null ? {} : { localTimestamp: fitLocalTimestamp(localWallTime) }),
  });

  it('counts the FIT epoch from the last day of 1989', () => {
    expect(FIT_EPOCH_MS).toBe(631_065_600_000);
    expect(new Date(FIT_EPOCH_MS).toISOString()).toBe('1989-12-31T00:00:00.000Z');
  });

  it('takes the day from the device’s own offset, not from UTC', () => {
    // A ride that starts at 22:30 UTC belongs to the next day for a rider two hours ahead.
    const startedAt = new Date('2026-10-23T22:30:00Z');
    expect(
      localDateFromActivity(startedAt, activity('2026-10-24T02:30:00Z', '2026-10-24T00:30:00Z')),
    ).toBe('2026-10-24');
    expect(
      localDateFromActivity(startedAt, activity('2026-10-24T00:30:00Z', '2026-10-24T00:30:00Z')),
    ).toBe('2026-10-23');
    // Nepal's quarter-hour offset is a real offset and is kept.
    expect(
      localDateFromActivity(startedAt, activity('2026-10-24T06:15:00Z', '2026-10-24T00:30:00Z')),
    ).toBe('2026-10-24');
  });

  it('stays unknown when the file carries no local timestamp or an impossible offset', () => {
    const startedAt = new Date('2026-10-24T06:00:00Z');
    expect(localDateFromActivity(startedAt, activity(null))).toBeNull();
    // The SDK leaves a localDateTime field as a raw count, so a Date here is not an offset.
    expect(
      localDateFromActivity(startedAt, {
        timestamp: new Date('2026-10-24T08:00:00Z'),
        localTimestamp: new Date(),
      }),
    ).toBeNull();
    expect(localDateFromActivity(startedAt, activity('2026-10-25T20:00:00Z'))).toBeNull();
    expect(localDateFromActivity(startedAt, activity('2026-10-24T08:07:00Z'))).toBeNull();
  });

  it('falls back to the athlete timezone and says the date was inferred', () => {
    const ride = { rideId: '7781', title: 'Col ride' };
    const withOffset = normalizeRide(readFitFacts(rideFit()), ride, 'America/New_York', true);
    expect(withOffset).toMatchObject({ localDate: '2026-10-24', dateSource: 'provider' });
    const withoutOffset = normalizeRide(
      readFitFacts(rideFit({ startTime: '2026-10-24T02:00:00Z', localWallTime: null })),
      ride,
      'America/New_York',
      true,
    );
    expect(withoutOffset).toMatchObject({ localDate: '2026-10-23', dateSource: 'inferred' });
  });
});

describe('FIT sport and sub-sport mapping', () => {
  it('maps the pairs a bike computer records to the pinned catalog', () => {
    expect(fitSportKey('cycling', 'road')).toBe('road_biking');
    expect(fitSportKey('cycling', 'gravelCycling')).toBe('gravel_cycling');
    expect(fitSportKey('cycling', 'indoorCycling')).toBe('indoor_cycling');
    expect(fitSportKey('cycling', 'virtualActivity')).toBe('virtual_ride');
    expect(fitSportKey('cycling', 'generic')).toBe('cycling');
    expect(fitSportKey('running', 'treadmill')).toBe('treadmill_running');
    expect(fitSportKey('swimming', 'openWater')).toBe('open_water_swimming');
    expect(fitSportKey('eBiking', 'eBikeMountain')).toBe('e_bike_mountain');
  });

  it('leaves a sport it does not know unresolved instead of guessing one', () => {
    expect(fitSportKey(null, null)).toBe('unknown');
    expect(fitSportKey('paddling', 'generic')).toBe('paddling');
    expect(fitSportKey('generic', 'generic')).toBe('unknown');
    for (const key of ['unknown', 'paddling'])
      expect(classifyGarminSport({ typeKey: key, typeId: null, parentTypeId: null })).toMatchObject(
        {
          sportResolution: 'unresolved',
        },
      );
  });

  it('keeps an unmapped sub-sport in the sport group the device recorded', () => {
    // A commuting ride is still cycling; dropping to the group states what is known
    // without inventing a sub-sport the catalog has no key for.
    expect(fitSportKey('cycling', 'commuting')).toBe('cycling');
    expect(fitSportKey('running', 'obstacle')).toBe('running');
    expect(
      classifyGarminSport({ typeKey: 'cycling', typeId: null, parentTypeId: null }),
    ).toMatchObject({ sport: 'cycling', sportSubgroup: null, sportResolution: 'resolved' });
  });

  it('classifies a decoded ride and keeps the device facts beside it', () => {
    const activity = normalizeRide(
      readFitFacts(rideFit()),
      { rideId: '7781', title: '  ' },
      'UTC',
      true,
    );
    expect(activity).toMatchObject({
      provider: 'igpsport',
      externalId: '7781',
      title: 'iGPSPORT ride',
      sport: 'cycling',
      sportSubgroup: 'road_biking',
      sportResolution: 'resolved',
      igpsport: {
        deviceName: 'iGPSPORT iGS630',
        fitSport: 'cycling',
        fitSubSport: 'road',
        routeAvailable: true,
      },
    });
    const unresolved = normalizeRide(
      readFitFacts(rideFit({ sport: 'paddling', subSport: 'generic', points: 0 })),
      { rideId: '7782', title: 'Lake outing' },
      'UTC',
      false,
    );
    expect(unresolved).toMatchObject({
      title: 'Lake outing',
      sportResolution: 'unresolved',
      igpsport: { routeAvailable: false },
    });
  });
});

describe('the recorded track', () => {
  it('writes GPX only when there are at least two positions', () => {
    const gpx = trackGpx(readFitFacts(rideFit()).points);
    expect(gpx).toMatch(/<trkpt lat="45\.0999999\d" lon="6\.1999999\d">/);
    expect(gpx).toContain('<ele>900.000</ele>');
    expect(gpx).toContain('<time>2026-10-24T06:00:00.000Z</time>');
    expect(trackGpx(readFitFacts(rideFit({ points: 1 })).points)).toBeNull();
    expect(trackGpx([])).toBeNull();
  });

  it('says a route is available only when one was stored, never because one was recorded', () => {
    // A recording can carry positions whose GPX is still dropped for being oversized.
    // The flag is what offers the owner a download, so it follows the stored file.
    const ride = { rideId: '7781', title: 'Col ride' };
    const facts = readFitFacts(rideFit());
    expect(facts.points.length).toBeGreaterThan(2);
    const dropped = normalizeRide(facts, ride, 'UTC', false);
    expect(dropped.igpsport).toMatchObject({ routeAvailable: false });
    expect(hasStoredRoute(dropped)).toBe(false);
    const kept = normalizeRide(facts, ride, 'UTC', true);
    expect(kept.igpsport).toMatchObject({ routeAvailable: true });
    expect(hasStoredRoute(kept)).toBe(true);
  });
});
