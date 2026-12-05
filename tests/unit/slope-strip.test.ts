import { describe, expect, it } from 'vitest';
import { slopeStripGradient } from '../../plugins/race-analysis/presentation';

const point = (distanceMeters: number, slopePercent: number | null) => ({
  distanceMeters,
  slopePercent,
});

describe('slope strip under the elevation profile', () => {
  it('has no strip without points or length', () => {
    expect(slopeStripGradient([], 1000)).toBeNull();
    expect(slopeStripGradient([point(0, 0)], 0)).toBeNull();
  });

  it('cuts at the middle between two points and joins neighbours of the same band', () => {
    const gradient = slopeStripGradient(
      [point(0, 1), point(200, 2), point(400, 12), point(1000, -12)],
      1000,
    );
    expect(gradient).toBe(
      'linear-gradient(to right, var(--race-flat) 0%, var(--race-flat) 30%, var(--race-up-steep) 30%, var(--race-up-steep) 70%, var(--race-down-steep) 70%, var(--race-down-steep) 100%)',
    );
  });

  it('draws an unknown slope in its own colour', () => {
    expect(slopeStripGradient([point(0, null), point(500, 0)], 1000)).toBe(
      'linear-gradient(to right, var(--race-unknown) 0%, var(--race-unknown) 25%, var(--race-flat) 25%, var(--race-flat) 100%)',
    );
  });
});
