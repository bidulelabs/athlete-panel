import { describe, expect, it } from 'vitest';
import { maxPowerSamples } from '@athlete-panel/contracts';
import { densePowerSeries } from '../../plugins/activity-records/trainer-power';

const at = (pairs: [number, number][]) => pairs;

describe('a trainer recording as the power store takes it', () => {
  it('carries a second-by-second recording across unchanged', () => {
    const series = densePowerSeries(
      at([
        [0, 180],
        [1, 190],
        [2, 200],
      ]),
      600,
    );
    expect(series).toEqual({ sampleSeconds: 1, watts: [180, 190, 200] });
  });

  it('leaves a second the trainer never spoke about empty rather than calling it zero', () => {
    // A gap and a zero both count as zero watts in the curve, but only one of them is a
    // reading. Writing 0 into the gap would say the rider stopped pedalling.
    expect(
      densePowerSeries(
        at([
          [0, 200],
          [1, 205],
          [3, 210],
        ]),
        600,
      ),
    ).toEqual({ sampleSeconds: 1, watts: [200, 205, null, 210] });
  });

  it('keeps a real zero, because the rider did stop pedalling', () => {
    expect(
      densePowerSeries(
        at([
          [0, 200],
          [1, 0],
          [2, 0],
        ]),
        600,
      )?.watts,
    ).toEqual([200, 0, 0]);
  });

  it('reads the cadence off a recording the client already thinned', () => {
    // Past five hours the client doubles its stride, so the readings arrive every two
    // seconds. Storing them a second apart would leave every other slot an invented gap.
    const samples = at(Array.from({ length: 40 }, (_, i) => [i * 2, 200 + i] as [number, number]));
    const series = densePowerSeries(samples, 600);
    expect(series?.sampleSeconds).toBe(2);
    expect(series?.watts).toHaveLength(40);
    expect(series?.watts.filter((w) => w === null)).toEqual([]);
  });

  it('starts the series at the first reading rather than at the ride clock', () => {
    const series = densePowerSeries(
      at([
        [120, 210],
        [121, 215],
      ]),
      600,
    );
    expect(series).toEqual({ sampleSeconds: 1, watts: [210, 215] });
  });

  it('drops a reading past the end of the ride', () => {
    expect(
      densePowerSeries(
        at([
          [0, 200],
          [1, 205],
          [900, 400],
        ]),
        600,
      ),
    ).toEqual({ sampleSeconds: 1, watts: [200, 205] });
  });

  it('has nothing to store for a ride with fewer than two readings', () => {
    expect(densePowerSeries(at([]), 600)).toBeNull();
    expect(densePowerSeries(at([[0, 200]]), 600)).toBeNull();
    expect(densePowerSeries(at([[900, 200]]), 600)).toBeNull();
  });

  it('stays inside what the store accepts for a very long recording', () => {
    const samples = at([
      [0, 200],
      [maxPowerSamples * 8 + 5000, 210],
    ]);
    const series = densePowerSeries(samples, maxPowerSamples * 9);
    expect(series!.watts.length).toBeLessThanOrEqual(maxPowerSamples * 8);
    expect(series!.sampleSeconds).toBeLessThanOrEqual(8);
  });
});
