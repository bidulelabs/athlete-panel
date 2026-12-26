import { describe, expect, it } from 'vitest';
import { normalizeActivities } from '../../plugins/garmin/normalize';
import { normalizeWorkout } from '../../plugins/apple-health/normalize';
import { normalizeRide } from '../../plugins/igpsport/normalize';
import { readFitFacts } from '../../plugins/igpsport/fit';
import { parseFitActivity } from '../../plugins/coros/fit';
import { normalizeActivity } from '../../plugins/coros/normalize';
import { rideFit } from '../fixtures/igpsport';

describe('elapsed recording evidence', () => {
  it('keeps elapsed time apart from active time and accepts a device average only on a matching clock', () => {
    const garmin = (elapsedDuration?: number, duration?: number) =>
      normalizeActivities([
        {
          activityId: 1,
          startTimeGMT: '2025-03-01 10:00:00',
          duration,
          elapsedDuration,
          avgPower: 200,
        },
      ])[0]!;
    expect(garmin(660, 600)).toMatchObject({
      elapsedSeconds: 660,
      durationSeconds: 600,
      averagePowerWatts: 200,
    });
    expect(garmin(660, 600).averagePowerBasis).toBeUndefined();
    expect(garmin(600, 600).averagePowerBasis).toBe('elapsed');
    expect(garmin(600).averagePowerBasis).toBeUndefined();
    expect(garmin(undefined, 600).elapsedSeconds).toBeUndefined();
    expect(garmin(500, 600).elapsedSeconds).toBeUndefined();
    expect(
      normalizeWorkout(
        {
          uuid: 'df5ed652-85d5-4cab-bd29-111122224444',
          attivita: 'cycling',
          inizio: '2025-03-01T10:00:00Z',
          fine: '2025-03-01T10:11:00Z',
          durata_s: 600,
        },
        'UTC',
      )?.facts,
    ).toMatchObject({ elapsedSeconds: 660, durationSeconds: 600 });
  });

  it('never promotes ambiguous COROS durations or a multi-session sum to elapsed', () => {
    const api = normalizeActivity(
      { startTime: 1750000000, sportType: 200, date: '20250615', workoutTime: 600, totalTime: 660 },
      'synthetic',
    );
    expect(api?.durationSeconds).toBe(600);
    expect(api?.elapsedSeconds).toBeUndefined();
    expect(
      parseFitActivity(rideFit({ sessions: 2 }), 'UTC', 'synthetic').elapsedSeconds,
    ).toBeUndefined();
  });

  it('checks original iGPSPORT timestamps before chart gap filling and keeps the timer fallback distinct', () => {
    const ride = (options: Parameters<typeof rideFit>[0]) =>
      normalizeRide(
        readFitFacts(rideFit({ points: 30, elapsedSeconds: 30, timerSeconds: 30, ...options })),
        { rideId: '1', title: null },
        'UTC',
        false,
      );
    expect(ride({})).toMatchObject({
      elapsedSeconds: 30,
      averagePowerBasis: 'elapsed',
      igpsport: { exactSampleGrid: true },
    });
    expect(ride({ recordGap: [2, 1] }).igpsport?.exactSampleGrid).toBe(false);
    expect(ride({ timerSeconds: 25 }).averagePowerBasis).toBeUndefined();
    expect(ride({ elapsedSeconds: null }).elapsedSeconds).toBeUndefined();
    expect(ride({ elapsedSeconds: null }).durationSeconds).toBe(30);
  });
});
