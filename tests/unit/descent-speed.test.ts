import { describe, expect, it } from 'vitest';
import {
  defaultBikeSetup,
  descentBandEvidenceMeters,
  descentSpeedCapKmh,
} from '@athlete-panel/contracts';
import {
  descentCeilingKmh,
  descentProfileFrom,
  descentSamples,
} from '../../plugins/race-analysis/descent-speed';
import {
  courseAirDensity,
  physicsFor,
  planCourse,
  sectionEffort,
} from '../../plugins/race-analysis/pacing';
import { pacingTrack, powerProfileFixture } from '../fixtures/power';

/**
 * A recorded descent: `meters` of road at `gradePercent`, ridden at `speedKmh`, as the
 * second-by-second points a bike computer writes.
 */
function recordedDescent(gradePercent: number, speedKmh: number, meters: number) {
  const step = speedKmh / 3.6;
  const points = [];
  let distance = 0;
  let elevation = 2000;
  let time = Date.parse('2026-06-01T08:00:00Z');
  while (distance <= meters) {
    points.push({
      latitude: 45.9 + distance / 111_320,
      longitude: 6.87,
      elevation,
      time,
    });
    distance += step;
    elevation += (step * gradePercent) / 100;
    time += 1000;
  }
  return points;
}

describe('descending speed read from a ride', () => {
  it('reads the gradient and the speed back out of a recorded descent', () => {
    const samples = descentSamples(recordedDescent(-8, 60, 5000));
    expect(samples.length).toBeGreaterThan(40);
    for (const sample of samples) {
      expect(sample.gradePercent).toBeCloseTo(-8, 0);
      expect(sample.speedKmh).toBeCloseTo(60, 0);
    }
  });

  it('drops a window that spans a stop, so a pause is not ridden through', () => {
    const points = recordedDescent(-8, 60, 2000);
    // A ten-minute coffee stop in the middle of the descent.
    const halfway = Math.floor(points.length / 2);
    for (let index = halfway; index < points.length; index++) points[index]!.time += 10 * 60 * 1000;
    const samples = descentSamples(points);
    expect(samples.every((sample) => sample.speedKmh > 50)).toBe(true);
  });

  it('ignores points with no time, which a drawn route has', () => {
    const points = recordedDescent(-8, 60, 2000).map((point) => ({ ...point, time: null }));
    expect(descentSamples(points)).toEqual([]);
  });

  it('measures each gradient band on its own', () => {
    const profile = descentProfileFrom(
      [
        ...descentSamples(recordedDescent(-4, 48, 4000)),
        ...descentSamples(recordedDescent(-8, 62, 4000)),
      ],
      2,
    );
    expect(profile.ridesMeasured).toBe(2);
    const bands = Object.fromEntries(
      profile.bands.map((band) => [band.gradePercent, band.speedKmh]),
    );
    expect(bands[-4]).toBeCloseTo(48, 0);
    expect(bands[-8]).toBeCloseTo(62, 0);
  });

  it('leaves out a band with too little behind it rather than guessing from it', () => {
    const thin = descentProfileFrom(descentSamples(recordedDescent(-8, 62, 500)), 1);
    expect(thin.bands).toEqual([]);
    const enough = descentProfileFrom(
      descentSamples(recordedDescent(-8, 62, descentBandEvidenceMeters + 500)),
      1,
    );
    expect(enough.bands).toHaveLength(1);
  });

  it('takes a high percentile, so one hairpin does not become the descending speed', () => {
    // Four fifths of the descent at 62 km/h, a fifth of it crawling through a village.
    const profile = descentProfileFrom(
      [
        ...descentSamples(recordedDescent(-8, 62, 8000)),
        ...descentSamples(recordedDescent(-8, 20, 2000)),
      ],
      1,
    );
    expect(profile.bands[0]!.speedKmh).toBeGreaterThan(55);
  });
});

describe('the descending speed a gradient is planned at', () => {
  const profile = {
    bands: [
      { gradePercent: -4, speedKmh: 48, meters: 6000 },
      { gradePercent: -8, speedKmh: 62, meters: 6000 },
    ],
    ridesMeasured: 3,
  };

  it('falls back to the stated assumption when nothing was measured', () => {
    expect(descentCeilingKmh({ bands: [], ridesMeasured: 0 }, -6)).toBe(descentSpeedCapKmh);
  });

  it('reads between the bands it measured', () => {
    expect(descentCeilingKmh(profile, -6)).toBeCloseTo(55, 0);
    expect(descentCeilingKmh(profile, -5)).toBeGreaterThan(48);
    expect(descentCeilingKmh(profile, -5)).toBeLessThan(55);
  });

  it('holds the steepest measured speed rather than extending it', () => {
    // Past −8% it is the rider braking, not gravity giving out, so nothing says they go
    // faster — and a line extended off the end would have them at 90 km/h by −16%.
    expect(descentCeilingKmh(profile, -12)).toBe(62);
    expect(descentCeilingKmh(profile, -20)).toBe(62);
  });

  it('holds the gentlest measured speed on gentler ground', () => {
    expect(descentCeilingKmh(profile, -3)).toBe(48);
  });
});

describe('a plan that knows how this rider descends', () => {
  const descentSpecs = [{ lengthMeters: 10000, descentMeters: 800 }];
  const planWith = (descent: Parameters<typeof descentCeilingKmh>[0]) =>
    planCourse({
      track: pacingTrack(descentSpecs),
      terrain: 2,
      sectionTerrain: {},
      setup: defaultBikeSetup,
      objective: 'recommended',
      arriveBySeconds: null,
      evidence: {
        profile: powerProfileFixture(),
        holdOut: { ridesReplayed: 0, medianErrorShare: null },
        descent,
      },
    }).plan!;

  it('descends a timid rider slower than a bold one on the same course', () => {
    const timid = planWith({
      bands: [{ gradePercent: -8, speedKmh: 45, meters: 9000 }],
      ridesMeasured: 4,
    });
    const bold = planWith({
      bands: [{ gradePercent: -8, speedKmh: 80, meters: 9000 }],
      ridesMeasured: 4,
    });
    expect(timid.seconds).toBeGreaterThan(bold.seconds * 1.2);
    // The measured speed is a ceiling, not a target: the timid rider is held at the 45 km/h
    // they ride, while the bold rider's 80 km/h is never reached because gravity on −8%
    // only carries them to about 68. Nerve limits a descent; it does not create speed.
    expect(timid.sections[0]!.speedKmh).toBeCloseTo(45, 0);
    expect(bold.sections[0]!.speedKmh).toBeGreaterThan(60);
    expect(bold.sections[0]!.speedKmh).toBeLessThan(80);
  });

  it('says which rides the descending speed came from, or that none did', () => {
    const measured = planWith({
      bands: [{ gradePercent: -8, speedKmh: 62, meters: 9000 }],
      ridesMeasured: 5,
    });
    expect(measured.explanations.join(' ')).toContain('5 of your own rides');
    const assumed = planWith({ bands: [], ridesMeasured: 0 });
    expect(assumed.explanations.join(' ')).toContain('is assumed at');
  });

  it('still pedals a gentle descent the rider is slower than gravity on', () => {
    // The threshold rule holds whatever the ceiling is: below the speed this rider
    // descends at there is a point pedalling, at or above it there is not.
    const physics = physicsFor(
      defaultBikeSetup,
      courseAirDensity(pacingTrack(descentSpecs).points),
    );
    const gentle = sectionEffort(
      physics,
      { gradePercent: -2.5, terrain: 2, kind: 'descent' },
      200,
      80 / 3.6,
    );
    const steep = sectionEffort(
      physics,
      { gradePercent: -9, terrain: 2, kind: 'descent' },
      200,
      45 / 3.6,
    );
    expect(gentle.watts).toBe(200);
    expect(steep.watts).toBe(0);
    expect(steep.speed * 3.6).toBeCloseTo(45, 1);
  });
});
