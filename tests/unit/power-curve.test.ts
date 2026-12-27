import { describe, expect, it } from 'vitest';
import {
  durabilityFromSeconds,
  maxPowerSamples,
  meanMaxDurationsSeconds,
  powerStreamInputSchema,
} from '@athlete-panel/contracts';
import {
  derivePowerCurve,
  heldPowerBetween,
  normalizePowerStream,
} from '../../plugins/activity-records/power-curve';
import { activityIdFor, steadyRideStream } from '../fixtures/power';

const at = (table: readonly (number | null)[], seconds: number) =>
  table[meanMaxDurationsSeconds.indexOf(seconds as never)];

describe('mean-maximal power', () => {
  it('reads the best average for each duration the ride is long enough to hold', () => {
    const curve = derivePowerCurve(
      steadyRideStream({
        activityId: activityIdFor(1),
        seconds: 3600,
        baseWatts: 200,
        surgeWatts: 400,
        surgeSeconds: 300,
        surgeAtSecond: 600,
      }),
    );
    expect(curve.durationSeconds).toBe(3600);
    // The five-minute block is exactly the surge; shorter windows sit inside it.
    expect(at(curve.meanMax, 300)).toBe(400);
    expect(at(curve.meanMax, 60)).toBe(400);
    // Twenty minutes must dilute the surge with the steady power around it.
    expect(at(curve.meanMax, 1200)).toBeGreaterThan(200);
    expect(at(curve.meanMax, 1200)).toBeLessThan(400);
    // The whole hour averages 200 W plus the surge spread over it.
    expect(at(curve.meanMax, 3600)).toBeCloseTo(200 + (200 * 300) / 3600, 1);
  });

  it('leaves durations longer than the ride unmeasured rather than guessing', () => {
    const curve = derivePowerCurve(
      steadyRideStream({ activityId: activityIdFor(2), seconds: 900, baseWatts: 180 }),
    );
    expect(at(curve.meanMax, 720)).toBe(180);
    expect(at(curve.meanMax, 1200)).toBeNull();
    expect(at(curve.meanMax, 43200)).toBeNull();
  });

  it('keeps no late table for a ride under four hours', () => {
    const curve = derivePowerCurve(
      steadyRideStream({ activityId: activityIdFor(3), seconds: 3 * 3600, baseWatts: 190 }),
    );
    expect(curve.lateMeanMax).toBeNull();
  });

  it('measures the part after the third hour separately for a long ride', () => {
    const curve = derivePowerCurve(
      steadyRideStream({
        activityId: activityIdFor(4),
        seconds: 5 * 3600,
        baseWatts: 150,
        surgeWatts: 300,
        surgeSeconds: 600,
        // The surge sits in the first hour, so the late table must not see it.
        surgeAtSecond: 60,
      }),
    );
    expect(at(curve.meanMax, 300)).toBe(300);
    expect(at(curve.lateMeanMax!, 300)).toBe(150);
    expect(curve.durationSeconds).toBe(5 * 3600);
    expect(durabilityFromSeconds).toBe(3 * 3600);
  });

  it('thins a ride past twelve hours into wider buckets instead of refusing it', () => {
    const stream = steadyRideStream({
      activityId: activityIdFor(5),
      seconds: maxPowerSamples + 1000,
      baseWatts: 120,
      withDistance: true,
    });
    const normalized = normalizePowerStream(stream);
    expect(normalized.watts.length).toBeLessThanOrEqual(maxPowerSamples);
    expect(normalized.sampleSeconds).toBe(2);
    expect(normalized.distanceMeters).toHaveLength(normalized.watts.length);
    // Distance stays cumulative and increasing after thinning.
    expect(normalized.distanceMeters!.at(-1)!).toBeGreaterThan(normalized.distanceMeters![0]!);
    const curve = derivePowerCurve(stream);
    expect(curve.durationSeconds).toBeGreaterThan(maxPowerSamples);
    expect(at(curve.meanMax, 3600)).toBe(120);
  });

  it('calls a thinned bucket a gap unless every sample in it was read', () => {
    // Past the thinning threshold the stored watts are the average of a zero-filled window,
    // which is what the mean-maximal derivation wants. A reader of single samples must not
    // take a window that is part gap for a reading: 400 W beside nothing averages to a
    // measured 200 W, and a comparison would read that as recovery the rider never had.
    const stream = steadyRideStream({
      activityId: activityIdFor(9),
      seconds: maxPowerSamples + 1000,
      baseWatts: 400,
      withDistance: true,
      unrecordedFromSecond: 10,
      unrecordedSeconds: 1,
    });
    const normalized = normalizePowerStream(stream);
    expect(normalized.sampleSeconds).toBe(2);
    const bucket = Math.floor(10 / normalized.sampleSeconds);
    expect(normalized.watts[bucket]).toBeLessThan(400);
    expect(normalized.recorded[bucket]).toBe(false);
    // The ground either side of it was read in full, and still reads as a reading.
    expect(normalized.recorded[bucket - 1]).toBe(true);
    expect(normalized.recorded[bucket + 1]).toBe(true);
    // The curve is unaffected: it reads the zero-filled watts, as it always has.
    expect(at(derivePowerCurve(stream).meanMax, 3600)).toBe(400);
  });

  it('lets a thirteen-hour recording through the door it is thinned behind', () => {
    // The cap belongs on the stored row, not on what an importer hands in. Enforcing
    // `maxPowerSamples` at the door turned away the very recordings the thinning exists for,
    // and the case above misses that by calling normalization directly instead of parsing.
    const stream = steadyRideStream({
      activityId: activityIdFor(7),
      seconds: 13 * 3600,
      baseWatts: 150,
    });
    const parsed = powerStreamInputSchema.parse(stream);
    expect(parsed.watts).toHaveLength(13 * 3600);
    expect(normalizePowerStream(parsed).watts.length).toBeLessThanOrEqual(maxPowerSamples);
  });

  it('counts a recording gap as zero watts and reports its share', () => {
    const stream = steadyRideStream({
      activityId: activityIdFor(6),
      seconds: 1200,
      baseWatts: 200,
    });
    for (let second = 0; second < 120; second++) stream.watts[second] = null;
    const normalized = normalizePowerStream(stream);
    expect(normalized.gapShare).toBeCloseTo(0.1, 5);
    expect(normalized.watts[0]).toBe(0);
    const { meanMax } = derivePowerCurve(stream);
    // A shorter window steps around the gap; the whole ride cannot.
    expect(at(meanMax, 720)).toBe(200);
    expect(at(meanMax, 1200)).toBeCloseTo(180, 1);
  });
});

describe('power held between two distances', () => {
  const stream = normalizePowerStream(
    steadyRideStream({
      activityId: activityIdFor(7),
      seconds: 600,
      baseWatts: 150,
      surgeWatts: 350,
      surgeSeconds: 100,
      surgeAtSecond: 200,
    }),
  );

  it('averages only the samples inside the stretch', () => {
    // Ten metres a second: the surge covers 2000–2990 m.
    expect(heldPowerBetween(stream, 2000, 3000)).toEqual({ watts: 350, seconds: 100 });
    expect(heldPowerBetween(stream, 0, 1000)).toEqual({ watts: 150, seconds: 100 });
  });

  it('answers nothing where the recording has no distance or no samples', () => {
    expect(heldPowerBetween({ ...stream, distanceMeters: null }, 0, 1000)).toBeNull();
    expect(heldPowerBetween(stream, 90000, 91000)).toBeNull();
  });

  it('leaves a stretch the positions dropped out of nowhere on the course', () => {
    // The surge is exactly the stretch with no position. Its watts were read, so the curve
    // keeps them; but read as nought metres they would hand their watts and their seconds to
    // the opening stretch, out of the order they were ridden in.
    const dropout = normalizePowerStream(
      steadyRideStream({
        activityId: activityIdFor(8),
        seconds: 600,
        baseWatts: 150,
        surgeWatts: 350,
        surgeSeconds: 100,
        surgeAtSecond: 200,
        unplacedFromSecond: 200,
        unplacedSeconds: 100,
      }),
    );
    expect(dropout.distanceMeters!.slice(200, 300)).toEqual(
      Array.from({ length: 100 }, () => null),
    );
    expect(dropout.watts[250]).toBe(350);
    // The opening kilometre is the 150 W it was ridden at, not a blend with the lost surge.
    expect(heldPowerBetween(dropout, 0, 1000)).toEqual({ watts: 150, seconds: 100 });
  });

  it('calls a recording whose positions are all missing one with no distance at all', () => {
    const unplaced = steadyRideStream({
      activityId: activityIdFor(9),
      seconds: 600,
      baseWatts: 200,
      unplacedFromSecond: 0,
      unplacedSeconds: 600,
    });
    const normalized = normalizePowerStream(unplaced);
    // An array of nothing but holes is not a distance series. Carried through as one, it
    // passed every reader's check for a distance and then matched no section at all.
    expect(normalized.distanceMeters).toBeNull();
    expect(derivePowerCurve(unplaced).hasDistance).toBe(false);
    expect(heldPowerBetween(normalized, 0, 1000)).toBeNull();
  });

  it('calls a thinned bucket unplaced where any sample in it had no position', () => {
    const thinned = normalizePowerStream(
      powerStreamInputSchema.parse(
        steadyRideStream({
          activityId: activityIdFor(11),
          seconds: 13 * 3600,
          baseWatts: 150,
          // Starting on an odd second, so the hole opens and closes inside a bucket rather
          // than on its edge: bucket 1800 holds the second at 3600 m and the one at nowhere.
          unplacedFromSecond: 3601,
          unplacedSeconds: 600,
        }),
      ),
    );
    expect(thinned.sampleSeconds).toBe(2);
    // The bucket's watts are the average of both samples, one of which was read nowhere, so
    // the bucket is nowhere too. Kept at the last position it knew, it placed that reading —
    // and its two seconds — on whichever section 3600 m falls in.
    expect(thinned.distanceMeters![1800]).toBeNull();
    expect(thinned.distanceMeters![2100]).toBeNull();
    expect(thinned.distanceMeters![1799]).toBeTypeOf('number');
  });

  it('keeps a hole in the positions through the thinning of a long recording', () => {
    const thinned = normalizePowerStream(
      powerStreamInputSchema.parse(
        steadyRideStream({
          activityId: activityIdFor(10),
          seconds: 13 * 3600,
          baseWatts: 150,
          unplacedFromSecond: 3600,
          unplacedSeconds: 600,
        }),
      ),
    );
    // Thinned two seconds to the bucket: the hole covers buckets 1800 up to 2100.
    expect(thinned.sampleSeconds).toBe(2);
    expect(thinned.distanceMeters![1900]).toBeNull();
    expect(thinned.distanceMeters![1799]).toBeTypeOf('number');
    expect(thinned.distanceMeters![2100]).toBeTypeOf('number');
  });
});
