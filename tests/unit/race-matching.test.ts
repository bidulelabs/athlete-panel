import { describe, expect, it } from 'vitest';
import { activitySchema } from '@athlete-panel/contracts';
import { garminGpsEvidence, rankCandidate } from '../../plugins/race-analysis/match-candidates';
import { analyzeTrack } from '../../plugins/race-analysis/geometry';
import { parseTrack } from '../../plugins/race-analysis/parse';
import { syntheticGpx } from '../fixtures/race-analysis';

const recording = activitySchema.parse({
  id: '11300000-0000-4000-8000-000000000001',
  revision: 1,
  provider: 'garmin',
  externalId: 'synthetic',
  title: 'Synthetic watch activity',
  sport: 'running',
  startedAt: '2024-06-01T22:10:00Z',
  localDate: '2024-06-02',
  dateSource: 'provider',
  durationSeconds: 6000,
  distanceMeters: 12000,
  elevationMeters: 300,
  averageHeartRateBpm: null,
});
const course = analyzeTrack(
  parseTrack(
    { name: 'synthetic.gpx', bytes: Buffer.from(syntheticGpx({ km: 12, ascent: 300 })) },
    'course',
  ),
);

describe('recording evidence', () => {
  it('resolves Garmin provider hints and opt-in separately from the activity cache', () => {
    const ready = { revision: 'demo', status: () => 'ready' as const, retryAt: undefined };
    const hint = { ...recording, garminRouteAvailable: true };
    const indoor = {
      ...hint,
      garminActivityType: { typeKey: 'treadmill_running', typeId: null, parentTypeId: null },
    };
    expect(garminGpsEvidence(recording, false, ready, true, false)).toMatchObject({
      evidence: 'unknown',
      action: 'tryGarmin',
    });
    expect(garminGpsEvidence(hint, false, ready, true, false)).toMatchObject({
      evidence: 'hint',
      action: 'provider',
    });
    expect(
      garminGpsEvidence({ ...recording, garminRouteAvailable: false }, false, ready, true, false),
    ).toMatchObject({ evidence: 'noPolyline', action: null });
    expect(garminGpsEvidence(indoor, false, ready, true, false)).toMatchObject({
      evidence: 'indoor',
      action: null,
    });
    expect(garminGpsEvidence(hint, false, null, true, false).action).toBeNull();
    expect(garminGpsEvidence(hint, false, ready, false, false).availability).toBe('withheld');
    expect(garminGpsEvidence(hint, true, ready, true, true).action).toBeNull();
    const paused = { ...ready, status: () => 'paused' as const };
    expect(garminGpsEvidence(hint, false, paused, true, false)).toMatchObject({
      availability: 'paused',
      action: null,
    });
    expect(garminGpsEvidence(recording, true, paused, true, false)).toMatchObject({
      evidence: 'cached',
      action: 'provider',
    });
    const limited = {
      ...ready,
      status: () => 'rateLimited' as const,
      retryAt: '2026-01-01T10:00:00.000Z',
    };
    expect(garminGpsEvidence(hint, false, limited, true, false)).toMatchObject({
      availability: 'rateLimited',
      action: null,
      retryAt: limited.retryAt,
    });
  });
  it('uses the local start on the other side of midnight and ignores the finish date', () => {
    const match = rankCandidate(
      { ...recording, durationSeconds: 90000 },
      'Europe/Paris',
      '00:10',
      null,
      false,
    );
    expect(match.score).toBe(40);
    expect(match.reasons).toContain('0 min from planned start');
    expect(match.routeAvailable).toBe(false);
  });
  it('keeps missing values unknown, including for manual completions', () => {
    const match = rankCandidate(
      {
        ...recording,
        provider: 'manual',
        startedAt: null,
        distanceMeters: null,
        elevationMeters: null,
      },
      'UTC',
      '00:10',
      course,
      false,
    );
    expect(match).toMatchObject({
      score: 0,
      startedAt: null,
      distanceMeters: null,
      elevationMeters: null,
      reasons: ['Same local day', 'running'],
    });
  });
  it('compares measurements, uses available start proximity and explains conflicts', () => {
    const race = rankCandidate(recording, 'UTC', null, course, false, true);
    const warmup = rankCandidate(
      { ...recording, distanceMeters: 1250, elevationMeters: 0 },
      'UTC',
      null,
      course,
      true,
      false,
    );
    expect(race.score).toBeGreaterThan(warmup.score);
    expect(warmup.reasons).toEqual(
      expect.arrayContaining([
        'Already linked elsewhere',
        'Start differs from course',
        '100% climbing difference',
      ]),
    );
    expect(race.reasons).toContain('Near course start');
  });
});
