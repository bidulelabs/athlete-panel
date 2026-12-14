import { describe, expect, it } from 'vitest';
import { prescriptionDistance, prescriptionPreview } from '../../plugins/training/prescription';
import { workoutStepSchema } from '@athlete-panel/contracts';

describe('workout prescription', () => {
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
