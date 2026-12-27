import { describe, it, expect } from 'vitest';
import type { RaceReview, FuelingSession, EffortConditions } from '@athlete-panel/contracts';
import {
  intake,
  reviewIntake,
  compareFueling,
  wholeTemperature,
} from '../../plugins/race-analysis/fueling';
const mix = {
  productName: 'Citrus',
  takenServings: 2,
  plannedServings: 3,
  carbohydrateGrams: 25,
  fluidMillilitres: 250,
  sodiumMilligrams: 100,
};
describe('confirmed serving snapshots', () => {
  it('uses the performed time and keeps totals with no duration', () => {
    const values = intake([mix], 250, 6000);
    expect(values.carbohydrate).toMatchObject({
      total: 50,
      perHour: 30,
      unit: 'g',
      hourlyUnit: 'g/h',
    });
    expect(values.fluid).toMatchObject({
      total: 750,
      perHour: 450,
      unit: 'ml',
      hourlyUnit: 'ml/h',
    });
    expect(values.sodium).toMatchObject({
      total: 200,
      perHour: 120,
      unit: 'mg',
      hourlyUnit: 'mg/h',
    });
    for (const time of [0, null])
      expect(intake([mix], 250, time)).toMatchObject({
        carbohydrate: { total: 50, perHour: null },
        fluid: { total: 750, perHour: null },
        sodium: { total: 200, perHour: null },
      });
    expect(intake([mix], null, 6000, 'planned').carbohydrate.perHour).toBe(45);
  });
  it('keeps partial sums, absent water and missing sodium out of rates', () => {
    const old = { ...mix, sodiumMilligrams: undefined };
    expect(intake([old], null, 6000)).toMatchObject({
      sodium: { total: null, perHour: null },
      fluid: { knownSubtotal: 500, total: null, perHour: null },
      carbohydrate: { perHour: 30 },
    });
    expect(intake([mix, { ...mix, takenServings: null }], 0, 6000).carbohydrate).toMatchObject({
      coverage: 'partial',
      knownSubtotal: 50,
      perHour: null,
      total: null,
    });
    expect(intake([{ ...old, takenServings: 0 }], 0, 6000)).toMatchObject({
      sodium: { total: null },
      carbohydrate: { total: 0 },
      fluid: { total: 0 },
    });
    expect(intake([{ ...mix, sodiumMilligrams: 0 }], 0, 6000).sodium.perHour).toBe(0);
  });
  it('never copies a plan to a missing line or recalculates its frozen time', () => {
    const review = {
      planned: { fueling: [{ ...mix, id: 'drink' }], estimate: { seconds: 6000 } },
      fueling: [],
    } as unknown as RaceReview;
    expect(reviewIntake(review, 7200)).toMatchObject({
      reported: null,
      planned: { carbohydrate: { perHour: 45 } },
    });
    expect(
      reviewIntake({ ...review, extraFluidMillilitres: 0 }, 7200).reported?.carbohydrate.total,
    ).toBeNull();
    const extra = { ...mix, takenServings: 0 };
    expect(
      reviewIntake({ ...review, planned: null, extraFuel: extra, extraFluidMillilitres: 0 }, 6000),
    ).toMatchObject({
      planned: null,
      reported: { carbohydrate: { total: 0 }, fluid: { perHour: 0 } },
    });
  });
  it('requires consistent whole effort readings and never infers comfort or a cause', () => {
    const temp = (value: number, kind = 'effort', stale = false) => ({
      values: { temperature: { value, unit: 'C' }, coverage: { kind } },
      stale,
    });
    const band = (...observations: unknown[]) =>
      wholeTemperature({ observations } as EffortConditions);
    expect(band(temp(20))).toBe('warm');
    expect(band(temp(18), temp(22))).toBeUndefined();
    expect(band(temp(22, 'point'), temp(21, 'effort', true))).toBeUndefined();
    const base = {
      sport: 'running',
      durationSeconds: 6000,
      terrain: 'trail',
      reported: intake([mix], 250, 6000),
      feedback: { effort: 5 },
      temperature: 'warm',
    } as FuelingSession;
    const rows = [
      base,
      { ...base, durationSeconds: 6600 },
      { ...base, durationSeconds: null },
      { ...base, terrain: 'road' },
      { ...base, feedback: { ...base.feedback!, effort: 7 } },
      { ...base, temperature: undefined },
    ];
    const result = compareFueling(rows, base, 'warm');
    expect(result.included).toBe(2);
    expect(result.excluded).toBe(4);
    expect(compareFueling([base], base).observation).toContain('Too few');
    expect(result.observation).not.toMatch(/tolerated|caused|faster|comfortable/);
  });
});
