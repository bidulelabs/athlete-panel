import { describe, expect, it } from 'vitest';
import { indoorPower, powerAttempt } from '../fixtures/benchmarks';
import { benchmarkResults, powerExclusion } from '../../plugins/training/benchmark-results';

describe('measured benchmark history', () => {
  it('uses the previous eligible 20 minutes, counts each recording once and never estimates FTP', () => {
    const latest = powerAttempt(16, 210);
    const short = powerAttempt(9, 218, 1112);
    expect(powerExclusion(short.durationSeconds, short.value, 1200)).toBe('01:28 short of 20 min');
    const page = benchmarkResults(indoorPower, [powerAttempt(2, 200), short, latest, latest]);
    expect(page.change).toMatchObject({
      delta: 10,
      percent: 5,
      unit: 'W',
      value: 210,
      baseline: 200,
    });
    expect(page.attempts.filter((a) => a.eligible)).toHaveLength(2);
    expect(benchmarkResults(indoorPower, [powerAttempt(2, 0), latest]).change?.percent).toBeNull();
    expect(benchmarkResults(indoorPower, [latest]).change).toBeNull();
    const next = {
      ...indoorPower,
      protocols: [...indoorPower.protocols, ...indoorPower.protocols],
    };
    expect(benchmarkResults(next, [latest]).latestId).toBeNull();
  });
});
