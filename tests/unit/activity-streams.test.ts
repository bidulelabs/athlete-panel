import { describe, expect, it } from 'vitest';
import { maxPowerSamples, powerStreamInputSchema } from '@athlete-panel/contracts';
import { normalizePowerStream } from '../../plugins/activity-records/power-curve';
import { readFitFacts } from '../../plugins/igpsport/fit';
import { rideFit } from '../fixtures/igpsport';

/**
 * The series recorded beside the watts, from the FIT the device wrote to the row the store
 * keeps. [ADR 065](../../docs/decisions/065-recorded-activity-streams.md). What every test here
 * guards is one rule: a reading nobody took stays missing all the way through, because a chart
 * that draws it as nought says the rider's heart stopped.
 */
/** The mean of a stored series, ignoring its dropouts, for checking nothing was invented. */
const meanOf = (series: readonly (number | null)[]) => {
  const measured = series.filter((value): value is number => value !== null);
  return measured.reduce((sum, value) => sum + value, 0) / measured.length;
};

describe('recorded activity streams', () => {
  describe('reading them off a FIT', () => {
    it('lays every recorded series on one grid from the session start', () => {
      const { samples } = readFitFacts(rideFit());
      expect(samples).toBeTruthy();
      expect(samples!.sampleSeconds).toBe(1);
      expect(samples!.watts).toHaveLength(30);
      expect(samples!.watts.slice(0, 3)).toEqual([205, 206, 207]);
      expect(samples!.heartRateBpm!.slice(0, 3)).toEqual([140, 141, 142]);
      expect(samples!.cadenceRpm!.slice(0, 3)).toEqual([86, 86, 86]);
      expect(samples!.speedMps!.slice(0, 3)).toEqual([8, 8.5, 9]);
      expect(samples!.distanceMeters!.slice(0, 3)).toEqual([0, 8, 16]);
      // No lap message in the file, so there is no lap to name a sample by.
      expect(samples!.lapIndex).toBeNull();
      expect(
        powerStreamInputSchema.safeParse({
          activityId: '11400000-0000-4000-8000-000000000001',
          startedAt: '2026-10-24T06:00:00.000Z',
          ...samples!,
        }).success,
      ).toBe(true);
    });

    it('tells a sensor that was never there from one that dropped out', () => {
      const absent = readFitFacts(rideFit({ heartRate: false, cadence: false })).samples!;
      // No strap and no cadence sensor: the series is absent, not a run of nulls.
      expect(absent.heartRateBpm).toBeNull();
      expect(absent.cadenceRpm).toBeNull();
      expect(absent.watts!.slice(0, 2)).toEqual([205, 206]);

      const dropout = readFitFacts(rideFit({ heartRateDropoutFrom: 10 })).samples!;
      expect(dropout.heartRateBpm).toHaveLength(30);
      // The device wrote nought beats for five seconds. Nought is not a heart rate.
      expect(dropout.heartRateBpm!.slice(10, 15)).toEqual([null, null, null, null, null]);
      expect(dropout.heartRateBpm![9]).toBe(142);
      expect(dropout.heartRateBpm![15]).toBe(141);
    });

    it('keeps a ride recorded without a power meter, and marks its watts missing', () => {
      const { samples } = readFitFacts(rideFit({ power: false }));
      expect(samples).toBeTruthy();
      // Nothing measured the watts, so no sample claims any.
      expect(samples!.watts.every((value) => value === null)).toBe(true);
      // The rest of the recording is still worth storing: this is why the ride is kept.
      expect(samples!.heartRateBpm!.slice(0, 2)).toEqual([140, 141]);
      expect(samples!.speedMps!.slice(0, 2)).toEqual([8, 8.5]);
    });

    it('names each sample by the lap it fell in', () => {
      const { samples } = readFitFacts(rideFit({ points: 30, laps: 3 }));
      expect(samples!.lapIndex).toHaveLength(30);
      expect(samples!.lapIndex![0]).toBe(0);
      expect(samples!.lapIndex![9]).toBe(0);
      expect(samples!.lapIndex![10]).toBe(1);
      expect(samples!.lapIndex![29]).toBe(2);
      // Three laps were marked, so no sample may name a fourth.
      expect(Math.max(...samples!.lapIndex!.map((lap) => lap!))).toBe(2);
    });

    it('reads a recording that sampled less often than every second', () => {
      const { samples } = readFitFacts(rideFit({ points: 10, recordSeconds: 4 }));
      // Four seconds between records is a grid of four, not a grid of one with holes in it.
      expect(samples!.sampleSeconds).toBe(4);
      expect(samples!.watts).toHaveLength(10);
      expect(samples!.heartRateBpm!.every((value) => value !== null)).toBe(true);
    });

    /**
     * The grid is never finer than the recording. A head unit on smart recording samples every
     * three or five seconds, and those sit on no supported step: laid on the widest step *below*
     * the cadence, every other slot would hold nothing, an empty slot counts as nought watts in
     * the mean-maximal table, and a steady 210 W ride would be read back as 140 W.
     */
    it.each([
      [1, 1],
      [2, 2],
      [3, 4],
      [4, 4],
      [5, 8],
      [10, 8],
    ])('invents no gap in a recording sampled every %i seconds', (recordSeconds, step) => {
      const { samples } = readFitFacts(rideFit({ points: 101, recordSeconds }));
      expect(samples!.sampleSeconds).toBe(step);
      expect(samples!.watts.filter((value) => value === null)).toHaveLength(0);
      expect(samples!.heartRateBpm!.filter((value) => value === null)).toHaveLength(0);
      // The watts the rider actually held, not a fraction of them.
      const mean = meanOf(samples!.watts);
      expect(mean).toBeGreaterThan(200);
      expect(mean).toBeLessThan(216);
    });

    it('averages the readings that share a slot rather than keeping the last', () => {
      // Six seconds between records lands two readings in some eight-second slots.
      const { samples } = readFitFacts(rideFit({ points: 40, recordSeconds: 6 }));
      expect(samples!.sampleSeconds).toBe(8);
      const mean = meanOf(samples!.watts);
      expect(mean).toBeGreaterThan(200);
      expect(mean).toBeLessThan(216);
    });

    it('holds a reading across a slot the device skipped, but not across a sensor dropout', () => {
      // Two seconds with no record at all, in a recording that samples every second: the
      // sensors were working throughout, so the readings in force still describe those slots.
      const skipped = readFitFacts(rideFit({ points: 30, recordGap: [10, 2] })).samples!;
      expect(skipped.heartRateBpm![10]).not.toBeNull();
      expect(skipped.watts[10]).not.toBeNull();

      // The device kept writing records and the strap said nothing. That is never filled in.
      const dropout = readFitFacts(rideFit({ heartRateDropoutFrom: 10 })).samples!;
      expect(dropout.heartRateBpm!.slice(10, 15)).toEqual([null, null, null, null, null]);
      // The watts kept coming through the same slots, so they are untouched by it.
      expect(dropout.watts.slice(10, 15).every((value) => value !== null)).toBe(true);
    });

    it('stops holding a reading once the recording has genuinely stopped', () => {
      // Twelve seconds of silence in a one-second recording is a stop, not a slow device.
      const { samples } = readFitFacts(rideFit({ points: 40, recordGap: [10, 12] }));
      expect(samples!.heartRateBpm!.at(15)).toBeNull();
      expect(samples!.watts.at(15)).toBeNull();
      // And it picks up again from the first record after the silence.
      expect(samples!.heartRateBpm!.at(23)).not.toBeNull();
    });

    it('says nothing at all for a file with too few records to have a shape', () => {
      expect(readFitFacts(rideFit({ points: 1 })).samples).toBeNull();
    });
  });

  describe('thinning a recording that outgrows the row', () => {
    const longRide = (seconds: number) => ({
      activityId: '11400000-0000-4000-8000-000000000002',
      startedAt: '2026-10-24T06:00:00.000Z',
      // One of `powerSampleSecondsSteps`, which is all the store's thinning steps through.
      sampleSeconds: 1 as const,
      watts: Array.from({ length: seconds }, () => 200),
      distanceMeters: Array.from({ length: seconds }, (_, second) => second * 10),
      heartRateBpm: Array.from({ length: seconds }, () => 150),
      cadenceRpm: Array.from({ length: seconds }, () => 90),
      speedMps: Array.from({ length: seconds }, () => 10),
      lapIndex: Array.from({ length: seconds }, (_, second) => (second < seconds / 2 ? 0 : 1)),
    });

    it('carries every series into the wider buckets, in step with the watts', () => {
      const normalized = normalizePowerStream(longRide(maxPowerSamples * 2));
      expect(normalized.sampleSeconds).toBe(2);
      expect(normalized.watts).toHaveLength(maxPowerSamples);
      for (const series of [
        normalized.heartRateBpm,
        normalized.cadenceRpm,
        normalized.speedMps,
        normalized.lapIndex,
      ])
        expect(series).toHaveLength(maxPowerSamples);
      expect(normalized.heartRateBpm![0]).toBe(150);
      expect(normalized.speedMps![0]).toBe(10);
    });

    it('keeps a bucket that was all dropout a dropout', () => {
      const ride = longRide(maxPowerSamples * 2);
      // Two whole seconds of nothing become one whole bucket of nothing.
      ride.heartRateBpm[0] = null as unknown as number;
      ride.heartRateBpm[1] = null as unknown as number;
      ride.heartRateBpm[2] = null as unknown as number;
      const normalized = normalizePowerStream(ride);
      expect(normalized.heartRateBpm![0]).toBeNull();
      // Half a bucket measured is still a measurement: it averages what was actually read.
      expect(normalized.heartRateBpm![1]).toBe(150);
    });

    it('names a bucket straddling a lap boundary after the lap it started in', () => {
      const normalized = normalizePowerStream(longRide(maxPowerSamples * 2));
      const half = maxPowerSamples / 2;
      expect(normalized.lapIndex![half - 1]).toBe(0);
      expect(normalized.lapIndex![half]).toBe(1);
    });

    it('leaves a recording that already fits exactly as it was recorded', () => {
      const normalized = normalizePowerStream(longRide(600));
      expect(normalized.sampleSeconds).toBe(1);
      expect(normalized.heartRateBpm).toHaveLength(600);
    });
  });

  describe('the contract at the ingest boundary', () => {
    const base = {
      activityId: '11400000-0000-4000-8000-000000000003',
      startedAt: '2026-10-24T06:00:00.000Z',
      sampleSeconds: 1,
      watts: [200, 210],
      distanceMeters: null,
    };

    it('defaults the series an importer with only watts leaves out', () => {
      const parsed = powerStreamInputSchema.parse(base);
      expect(parsed.heartRateBpm).toBeNull();
      expect(parsed.cadenceRpm).toBeNull();
      expect(parsed.speedMps).toBeNull();
      expect(parsed.lapIndex).toBeNull();
    });

    it('refuses a series that does not have one value per power sample', () => {
      const result = powerStreamInputSchema.safeParse({ ...base, heartRateBpm: [150] });
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]).toMatchObject({
        path: ['heartRateBpm'],
        message: 'Heart rate has one value per power sample.',
      });
    });

    it('refuses nought beats a minute, which is a dropout rather than a reading', () => {
      expect(powerStreamInputSchema.safeParse({ ...base, heartRateBpm: [0, 150] }).success).toBe(
        false,
      );
      expect(powerStreamInputSchema.safeParse({ ...base, heartRateBpm: [null, 150] }).success).toBe(
        true,
      );
      // A rider coasting or standing still is a measurement, so nought is allowed there.
      expect(powerStreamInputSchema.safeParse({ ...base, cadenceRpm: [0, 90] }).success).toBe(true);
      expect(powerStreamInputSchema.safeParse({ ...base, speedMps: [0, 10] }).success).toBe(true);
    });
  });
});
