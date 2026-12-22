import { describe, expect, it } from 'vitest';
import {
  criticalPowerBoundsWatts,
  maxPredictionRange,
  meanMaxDurationsSeconds,
  meteredRidesForCurve,
  powerCurveSchema,
  workCapacityBoundsJoules,
  type PowerCurve,
} from '@athlete-panel/contracts';
import {
  assumedFadePerHour,
  fadeFactor,
  fitCriticalPower,
  powerProfileFrom,
  predictPower,
  sustainableWatts,
} from '../../plugins/activity-records/power-model';
import { activityIdFor } from '../fixtures/power';

/** A ride whose table follows critical power plus a work capacity exactly. */
function hyperbolicCurve({
  index,
  criticalPowerWatts,
  workCapacityJoules,
  longestSeconds,
  localDate = '2027-04-02',
  late = null,
}: {
  index: number;
  criticalPowerWatts: number;
  workCapacityJoules: number;
  longestSeconds: number;
  localDate?: string;
  late?: number | null;
}): PowerCurve {
  // The hyperbola is not meant to hold under half a minute, so a sprint bucket is capped
  // at a plausible figure rather than the absurd one the formula gives there.
  const meanMax = meanMaxDurationsSeconds.map((seconds) =>
    seconds > longestSeconds
      ? null
      : Number(Math.min(1500, criticalPowerWatts + workCapacityJoules / seconds).toFixed(1)),
  );
  return powerCurveSchema.parse({
    activityId: activityIdFor(index),
    localDate,
    durationSeconds: longestSeconds,
    sampleSeconds: 1,
    meanMax,
    lateMeanMax:
      late === null
        ? null
        : meanMax.map((watts) => (watts === null ? null : Number((watts * late).toFixed(1)))),
    hasDistance: true,
  });
}

const threeRides = [
  hyperbolicCurve({
    index: 1,
    criticalPowerWatts: 250,
    workCapacityJoules: 20000,
    longestSeconds: 3600,
  }),
  hyperbolicCurve({
    index: 2,
    criticalPowerWatts: 245,
    workCapacityJoules: 19000,
    longestSeconds: 5400,
  }),
  hyperbolicCurve({
    index: 3,
    criticalPowerWatts: 248,
    workCapacityJoules: 21000,
    longestSeconds: 7200,
  }),
];

describe('critical power fit', () => {
  it('recovers the critical power and work capacity of a curve built from them', () => {
    const model = fitCriticalPower(threeRides)!;
    expect(model.criticalPowerWatts).toBeGreaterThan(240);
    expect(model.criticalPowerWatts).toBeLessThan(255);
    expect(model.workCapacityJoules).toBeGreaterThan(18000);
    expect(model.workCapacityJoules).toBeLessThan(23000);
    // Only the 2–20 minute window takes part in the fit.
    expect(model.fittedDurationsSeconds).toEqual([120, 180, 300, 480, 720, 1200]);
  });

  it('keeps the figures inside their stated bounds rather than reporting an absurd fit', () => {
    const model = fitCriticalPower([
      hyperbolicCurve({
        index: 9,
        criticalPowerWatts: 900,
        workCapacityJoules: 90000,
        longestSeconds: 3600,
      }),
    ])!;
    expect(model.criticalPowerWatts).toBe(criticalPowerBoundsWatts.max);
    expect(model.workCapacityJoules).toBeLessThanOrEqual(workCapacityBoundsJoules.max);
    expect(model.workCapacityJoules).toBeGreaterThanOrEqual(workCapacityBoundsJoules.min);
  });

  it('answers nothing when no effort falls inside the fitting window', () => {
    expect(
      fitCriticalPower([
        hyperbolicCurve({
          index: 4,
          criticalPowerWatts: 250,
          workCapacityJoules: 20000,
          longestSeconds: 60,
        }),
      ]),
    ).toBeNull();
  });

  it('assumes the fade when no ride is long enough to measure it', () => {
    const model = fitCriticalPower(threeRides)!;
    expect(model.fadeSource).toBe('assumed');
    expect(model.fadePerHour).toBe(assumedFadePerHour);
  });

  it('measures the fade inside a long ride instead of assuming it', () => {
    const model = fitCriticalPower([
      ...threeRides,
      hyperbolicCurve({
        index: 5,
        criticalPowerWatts: 250,
        workCapacityJoules: 20000,
        longestSeconds: 5 * 3600,
        late: 0.88,
      }),
    ])!;
    expect(model.fadeSource).toBe('measured');
    // A 12% loss measured after the third hour reads as 4% an hour.
    expect(model.fadePerHour).toBeCloseTo(0.04, 2);
  });
});

describe('sustainable power', () => {
  const model = fitCriticalPower(threeRides)!;

  it('leaves the first hour untouched and only then applies the fade', () => {
    expect(fadeFactor(model, 3600)).toBe(1);
    expect(fadeFactor(model, 7200)).toBeCloseTo(1 - model.fadePerHour, 6);
    expect(fadeFactor(model, 100 * 3600)).toBeGreaterThanOrEqual(0.5);
  });

  it('falls towards critical power as the duration grows', () => {
    expect(sustainableWatts(model, 300)).toBeGreaterThan(sustainableWatts(model, 1200));
    expect(sustainableWatts(model, 1200)).toBeGreaterThan(sustainableWatts(model, 10800));
  });
});

describe('the athlete-facing profile', () => {
  const profile = powerProfileFrom({
    curves: threeRides,
    rideCount: 9,
    from: '2027-01-01',
    to: '2027-12-31',
  });

  it('says what it is built on before it says a watt', () => {
    expect(profile.rideCount).toBe(9);
    expect(profile.meteredRideCount).toBe(3);
    expect(profile.confidence).toBe('low');
    expect(profile.longestMeasuredSeconds).toBe(7200);
    expect(profile.reasons).toEqual([]);
  });

  it('refuses a curve until enough rides carry power', () => {
    const thin = powerProfileFrom({
      curves: threeRides.slice(0, meteredRidesForCurve - 1),
      rideCount: 4,
      from: '2027-01-01',
      to: '2027-12-31',
    });
    expect(thin.model).toBeNull();
    expect(thin.reasons.join(' ')).toContain('more ride');
  });

  it('states the window, the bounds and that critical power is not FTP', () => {
    const text = profile.explanations.join(' ');
    expect(text).toContain('planning range, not a calibrated confidence interval');
    expect(text).toContain('2–20 minutes');
    expect(text).toContain('Critical power is not FTP');
  });

  it('marks a duration the athlete has ridden as measured', () => {
    const prediction = predictPower(profile, 1200)!;
    expect(prediction.basis).toBe('measured');
    expect(prediction.watts).toBeCloseTo(
      Math.max(...threeRides.map((ride) => ride.meanMax[meanMaxDurationsSeconds.indexOf(1200)]!)),
      1,
    );
    expect(prediction.highWatts).toBeGreaterThan(prediction.watts);
  });

  it('marks a duration beyond the longest bucket as extrapolated, with a wider range', () => {
    const measured = predictPower(profile, 1200)!;
    const extrapolated = predictPower(profile, 8 * 3600)!;
    expect(extrapolated.basis).toBe('extrapolated');
    expect(extrapolated.note).toContain('beyond what you have ridden');
    const spread = (prediction: typeof measured) =>
      (prediction.highWatts - prediction.lowWatts) / prediction.watts;
    expect(spread(extrapolated)).toBeGreaterThan(spread(measured));
    expect(spread(extrapolated) / 2).toBeLessThanOrEqual(maxPredictionRange);
  });

  it('answers nothing at all when there is no model', () => {
    expect(
      predictPower(
        powerProfileFrom({ curves: [], rideCount: 0, from: '2027-01-01', to: '2027-12-31' }),
        600,
      ),
    ).toBeNull();
  });
});
