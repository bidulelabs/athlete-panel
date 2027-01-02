import { describe, expect, it } from 'vitest';
import { prescriptionDistance, prescriptionPreview } from '../../plugins/training/prescription';
import { workoutStepSchema } from '@athlete-panel/contracts';
import { timedPowerPlan } from '../../plugins/training/power-steps';
import { workoutDifference } from '../../plugins/training/comparison-change';

describe('planned and recorded volume', () => {
  it('distinguishes missing volume from zero and compares signed duration to the second', () => {
    const plan = { durationSeconds: 60, distanceMeters: 0 };
    for (const durationSeconds of [59.6, 60, 60.4]) {
      expect(workoutDifference(plan, { durationSeconds, distanceMeters: 0 })).toEqual({
        seconds: 0,
        meters: 0,
      });
    }
    expect(workoutDifference(plan, { durationSeconds: 59.5, distanceMeters: null })).toEqual({
      seconds: -1,
      meters: null,
    });
    expect(workoutDifference(plan, { durationSeconds: 60.5, distanceMeters: 50 })).toEqual({
      seconds: 1,
      meters: 50,
    });
    expect(workoutDifference({ durationSeconds: null, distanceMeters: 100 }, plan)).toEqual({
      seconds: null,
      meters: -100,
    });
  });
});

describe('workout prescription', () => {
  it('keeps elapsed time and precise power targets separate from FTP availability', () => {
    const steps = [
      {
        kind: 'warmup',
        durationSeconds: 60,
        target: { kind: 'powerRampPercentFtp', startPercent: 44.921875, endPercent: 60.546875 },
      },
      { kind: 'work', durationSeconds: 75, target: { kind: 'powerPercentFtp', percent: 62.625 } },
      { kind: 'work', durationSeconds: 45, target: { kind: 'powerWatts', min: 160, max: 175 } },
    ].map((step) => workoutStepSchema.parse(step));
    const plan = timedPowerPlan(steps, 256);
    expect(plan?.rows).toMatchObject([
      { start: 0, end: 60, watts: [115, 155], percentages: [44.921875, 60.546875] },
      { start: 60, end: 135, watts: [160.32], percentages: [62.625] },
      { start: 135, end: 180, watts: [160, 175], percentages: null },
    ]);
    expect(plan?.phases).toEqual([
      { kind: 'warmup', duration: 60 },
      { kind: 'work', duration: 120 },
    ]);
    expect(timedPowerPlan(steps, null)?.rows.map((row) => row.watts)).toEqual([
      null,
      null,
      [160, 175],
    ]);
    expect(
      timedPowerPlan(
        [...steps, workoutStepSchema.parse({ kind: 'cooldown', distanceMeters: 500 })],
        256,
      ),
    ).toBeNull();
  });

  it.each([
    [22.86, '22.86 m', '25 yd'],
    [25, '25 m', '27.34 yd'],
    [50, '50 m', '54.68 yd'],
    [100, '100 m', '109.36 yd'],
    [400, '400 m', '437 yd'],
    [402.336, '402 m', '440 yd'],
    [800, '800 m', '875 yd'],
    [1000, '1.0 km', '1094 yd'],
    [1609.344, '1.609 km', '1.0 mi'],
    [10000, '10.0 km', '6.2137 mi'],
    [0, '0 m', '0 yd'],
    [null, '—', '—'],
  ] as const)(
    'shows %s m at prescription precision in both profiles',
    (meters, metric, imperial) => {
      expect(prescriptionDistance(meters, 'metric')).toBe(metric);
      expect(prescriptionDistance(meters, 'imperial')).toBe(imperial);
    },
  );

  it('keeps positive fractions visible in both units', () => {
    expect(parseFloat(prescriptionDistance(0.001, 'metric'))).toBeGreaterThan(0);
    expect(parseFloat(prescriptionDistance(0.001, 'imperial'))).toBeGreaterThan(0);
  });

  it('omits the preview when there are no steps', () => {
    expect(prescriptionPreview([], 'metric')).toBe('');
  });

  it('finds the work group after a repeated warm-up without borrowing its count', () => {
    const warmup = workoutStepSchema.parse({
      kind: 'repeat',
      times: 2,
      steps: [{ kind: 'warmup', durationSeconds: 60 }],
    });
    const work = workoutStepSchema.parse({ kind: 'work', durationSeconds: 600 });
    const repeat = workoutStepSchema.parse({
      kind: 'repeat',
      times: 3,
      steps: [work, { kind: 'recovery', durationSeconds: 90 }],
    });
    expect(prescriptionPreview([warmup, repeat], 'metric')).toBe('3 × 10 min');
    expect(prescriptionPreview([warmup, work], 'metric')).toBe('10 min');
    expect(prescriptionPreview([warmup], 'metric')).toBe('1 session step');
  });

  it('shows a lap button end instead of a duration or distance', () => {
    const step = {
      kind: 'work' as const,
      durationSeconds: null,
      distanceMeters: null,
      target: null,
      notes: '',
    };
    expect(prescriptionPreview([{ ...step, endsOnLapButton: true }], 'metric')).toBe(
      'Until lap button',
    );
    expect(prescriptionPreview([{ ...step, durationSeconds: 300 }], 'metric')).toBe('5 min');
  });
});
