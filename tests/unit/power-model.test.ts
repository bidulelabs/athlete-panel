import { describe, expect, it } from 'vitest';
import {
  assumedWorkCapacityJoules,
  maxPredictionRange,
  meanMaxDurationsSeconds,
  meteredRidesForCurve,
  powerCurveSchema,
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
import { recordingSourceHint } from '../../plugins/activity-records/power-sources';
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

/** A ride held at one power throughout: every bucket it reaches reads the same watts. */
function steadyCurve({
  index,
  watts,
  longestSeconds,
  localDate = '2027-04-02',
  lateSeconds = null,
}: {
  index: number;
  watts: number;
  longestSeconds: number;
  localDate?: string;
  /** Set to give the ride a late window, which a ride past four hours carries. */
  lateSeconds?: number | null;
}): PowerCurve {
  const table = (limit: number) =>
    meanMaxDurationsSeconds.map((seconds) => (seconds > limit ? null : watts));
  return powerCurveSchema.parse({
    activityId: activityIdFor(index),
    localDate,
    durationSeconds: longestSeconds,
    sampleSeconds: 1,
    meanMax: table(longestSeconds),
    lateMeanMax: lateSeconds === null ? null : table(lateSeconds),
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
    const model = fitCriticalPower(threeRides).model!;
    expect(model.criticalPowerWatts).toBeGreaterThan(240);
    expect(model.criticalPowerWatts).toBeLessThan(255);
    expect(model.workCapacityJoules).toBeGreaterThan(18000);
    expect(model.workCapacityJoules).toBeLessThan(23000);
    // Only the 2–20 minute window takes part in the fit.
    expect(model.fittedDurationsSeconds).toEqual([120, 180, 300, 480, 720, 1200]);
  });

  it('refuses a fit that lands outside its stated bounds instead of clamping it into one', () => {
    const fit = fitCriticalPower([
      hyperbolicCurve({
        index: 9,
        criticalPowerWatts: 900,
        workCapacityJoules: 90000,
        longestSeconds: 3600,
      }),
    ]);
    expect(fit.model).toBeNull();
    expect(fit.refusal).toBe('not-maximal');
  });

  it('refuses steady riding, which fits a line with no work capacity under it', () => {
    // Three easy hours at a constant 110 W: every bucket of the window reads 110 W, so the
    // work-against-time line has slope 110 and no intercept. Clamping that gave a critical
    // power of 110 W, a work capacity sitting on its floor, and a plan built on both.
    const fit = fitCriticalPower([
      steadyCurve({ index: 11, watts: 110, longestSeconds: 3 * 3600 }),
      steadyCurve({ index: 12, watts: 110, longestSeconds: 3 * 3600, localDate: '2027-04-03' }),
      steadyCurve({ index: 13, watts: 112, longestSeconds: 3 * 3600, localDate: '2027-04-04' }),
    ]);
    expect(fit.model).toBeNull();
    expect(fit.refusal).toBe('not-maximal');
  });

  it('answers nothing when no effort falls inside the fitting window', () => {
    const fit = fitCriticalPower([
      hyperbolicCurve({
        index: 4,
        criticalPowerWatts: 250,
        workCapacityJoules: 20000,
        longestSeconds: 60,
      }),
    ]);
    expect(fit.model).toBeNull();
    expect(fit.refusal).toBe('window');
  });

  it('assumes the fade when no ride is long enough to measure it', () => {
    const model = fitCriticalPower(threeRides).model!;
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
    ]).model!;
    expect(model.fadeSource).toBe('measured');
    // A 12% loss measured after the third hour reads as 4% an hour.
    expect(model.fadePerHour).toBeCloseTo(0.04, 2);
  });

  it('keeps the assumed fade when a long ride never pushed before its third hour', () => {
    // Five steady hours at 150 W: the whole ride's best effort is its late one, so there is
    // nothing earlier to compare against. That used to arrive as a decline of 0%/h labelled
    // measured, which erased the assumption and the 5 points of margin riding on it — on
    // exactly the long races where the decline matters most.
    const model = fitCriticalPower([
      ...threeRides,
      steadyCurve({
        index: 14,
        watts: 150,
        longestSeconds: 5 * 3600,
        lateSeconds: 2 * 3600,
      }),
    ]).model!;
    expect(model.fadeSource).toBe('assumed');
    expect(model.fadePerHour).toBe(assumedFadePerHour);
  });

  it('still measures a ride that did push early, alongside one that did not', () => {
    const model = fitCriticalPower([
      ...threeRides,
      steadyCurve({ index: 15, watts: 150, longestSeconds: 5 * 3600, lateSeconds: 2 * 3600 }),
      hyperbolicCurve({
        index: 16,
        criticalPowerWatts: 250,
        workCapacityJoules: 20000,
        longestSeconds: 5 * 3600,
        late: 0.88,
      }),
    ]).model!;
    expect(model.fadeSource).toBe('measured');
    expect(model.fadePerHour).toBeCloseTo(0.04, 2);
  });
});

describe('sustainable power', () => {
  const model = fitCriticalPower(threeRides).model!;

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

describe('what an empty page tells the owner to do', () => {
  const emptyRange = { curves: [], rideCount: 4, from: '2027-01-01', to: '2027-12-31' } as const;
  const installed = (ids: string[]) =>
    ['trainer-control', 'igpsport'].map((id) => ({ id, enabled: ids.includes(id) })) as never;

  it('states what is missing without naming a source it cannot check', () => {
    // Whether a plugin is on is the client's to read from its envelope, so this sentence
    // names no source: the server has no business claiming one is there.
    const [reason] = powerProfileFrom(emptyRange).reasons;
    expect(reason).toBe('No ride in this range carries recorded power.');
  });

  it('names only the recording sources this instance actually has', () => {
    expect(recordingSourceHint(installed(['trainer-control']))).toContain('trainer control');
    expect(recordingSourceHint(installed(['trainer-control']))).not.toContain('iGPSPORT');
    expect(recordingSourceHint(installed(['igpsport']))).toContain('iGPSPORT');
    expect(recordingSourceHint(installed(['igpsport']))).not.toContain('trainer control');
    const both = recordingSourceHint(installed(['trainer-control', 'igpsport']));
    expect(both).toContain('trainer control');
    expect(both).toContain('iGPSPORT');
  });

  it('says plainly that nothing records power where neither source is on', () => {
    // Advice that names a source the owner does not have is worse than no advice: both
    // writers of watts are optional plugins, so the page says so rather than sending them
    // to look for an import that will never carry any.
    const hint = recordingSourceHint(installed([]));
    expect(hint).toContain('Nothing in this instance records power');
    expect(hint).toContain('neither is on');
  });
});

describe('a critical power seeded from the profile FTP', () => {
  /** Three long steady rides: enough power recorded, no effort ridden to the limit. */
  const steadyRides = [
    steadyCurve({ index: 21, watts: 150, longestSeconds: 4 * 3600 }),
    steadyCurve({ index: 22, watts: 150, longestSeconds: 4 * 3600, localDate: '2027-04-03' }),
    steadyCurve({ index: 23, watts: 152, longestSeconds: 4 * 3600, localDate: '2027-04-04' }),
  ];
  const seeded = (ftpWatts: number | null) =>
    powerProfileFrom({
      curves: steadyRides,
      rideCount: 40,
      from: '2027-01-01',
      to: '2027-12-31',
      ftpWatts,
    });

  it('answers nothing at all when the profile carries no FTP', () => {
    expect(seeded(null).model).toBeNull();
  });

  it('stands in for a refused fit, and says the figures are not measured', () => {
    const profile = seeded(260);
    expect(profile.model).not.toBeNull();
    expect(profile.model!.criticalPowerWatts).toBe(260);
    expect(profile.model!.source).toBe('profile-ftp');
    // An FTP is one number; the second is a population figure and must read as one.
    expect(profile.model!.workCapacityJoules).toBe(assumedWorkCapacityJoules);
    expect(profile.model!.fittedDurationsSeconds).toEqual([]);
    const said = profile.explanations.join(' ');
    expect(said).toContain('the 260 W you typed into your profile');
    expect(said).toContain('assumed');
  });

  it('does not stand in where there are too few rides with power to say anything', () => {
    // The fallback answers a refused fit, not an absence of recorded riding: with one ride
    // there is no curve either, and a plan from the FTP alone would be a plan from nothing.
    const thin = powerProfileFrom({
      curves: steadyRides.slice(0, 1),
      rideCount: 40,
      from: '2027-01-01',
      to: '2027-12-31',
      ftpWatts: 260,
    });
    expect(thin.model).toBeNull();
  });

  it('keeps telling the athlete what would replace it', () => {
    expect(seeded(260).reasons.join(' ')).toContain('the FTP you typed');
  });

  it('leaves a fit that succeeded alone', () => {
    const measured = powerProfileFrom({
      curves: threeRides,
      rideCount: 9,
      from: '2027-01-01',
      to: '2027-12-31',
      ftpWatts: 400,
    });
    expect(measured.model!.source).toBe('measured');
    expect(measured.model!.criticalPowerWatts).not.toBe(400);
  });
});
