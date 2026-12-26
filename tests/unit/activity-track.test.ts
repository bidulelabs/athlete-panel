import { describe, expect, it } from 'vitest';
import { lapProfilePoints, maxTrackPoints } from '@athlete-panel/contracts';
import {
  activityTrackFrom,
  type StoredStream,
} from '../../plugins/activity-records/activity-track';
import { readTrackPoints, thinLine } from '../../plugins/activity-records/track-points';
import { framedRoutePoints } from '../../plugins/activity-records/track-map';
import {
  areaPath,
  axisPositions,
  clampRange,
  lapTerrain,
  linePath,
  nearestIndex,
  axisValueAt,
  framedRoute,
  gripWindow,
  panWindow,
  rangeBetween,
  rangeSlice,
  readSeries,
  routeIndexAt,
  seriesScale,
  showsWholeTrack,
  spanLabel,
  wholeTrack,
} from '../../plugins/activity-records/track-presentation';

const noProfile = { ftpWatts: null };
const withFtp = { ftpWatts: 250 };

function stream(overrides: Partial<StoredStream> = {}): StoredStream {
  const samples = 60;
  return {
    startedAt: '2026-12-01T08:00:00.000Z',
    sampleSeconds: 1,
    watts: Array.from({ length: samples }, () => 200),
    distanceMeters: Array.from({ length: samples }, (_, index) => index * 10),
    heartRateBpm: Array.from({ length: samples }, () => 140),
    cadenceRpm: Array.from({ length: samples }, () => 85),
    speedMps: Array.from({ length: samples }, () => 10),
    lapIndex: null,
    elevationMeters: Array.from({ length: samples }, (_, index) => 100 + index),
    ...overrides,
  };
}

const seriesOf = (track: ReturnType<typeof activityTrackFrom>, key: string) =>
  track.series.find((series) => series.key === key);

describe('reading one recording for the chart', () => {
  it('puts every recorded series on one grid', () => {
    const track = activityTrackFrom('a1', stream(), null, withFtp);
    expect(track.series.map((series) => series.key).sort()).toEqual([
      'cadence',
      'elevation',
      'heartRate',
      'power',
      'speed',
    ]);
    const lengths = new Set(track.series.map((series) => series.values.length));
    expect(lengths).toEqual(new Set([60]));
    expect(track.distanceMeters).toHaveLength(60);
    expect(track.elapsedSeconds).toBe(60);
  });

  it('leaves out a series the device never recorded', () => {
    const track = activityTrackFrom('a1', stream({ cadenceRpm: null }), null, withFtp);
    expect(seriesOf(track, 'cadence')).toBeUndefined();
    expect(track.cadence).toBeNull();
  });

  it('measures the figures over the whole recording, not over the drawn points', () => {
    // Twice the drawing budget, with one unmistakable spike: thinning averages it away in the
    // line, and the maximum beside the line must still report it.
    const samples = maxTrackPoints * 2;
    const watts = Array.from({ length: samples }, () => 100);
    watts[1234] = 900;
    const track = activityTrackFrom(
      'a1',
      stream({
        watts,
        distanceMeters: null,
        heartRateBpm: null,
        cadenceRpm: null,
        speedMps: null,
        elevationMeters: null,
      }),
      null,
      withFtp,
    );
    const power = seriesOf(track, 'power')!;
    expect(power.values).toHaveLength(maxTrackPoints);
    expect(power.maximum).toBe(900);
    expect(Math.max(...power.values.map((value) => value ?? 0))).toBeLessThan(900);
    expect(track.sampleSeconds).toBe(2);
    expect(track.elapsedSeconds).toBe(samples);
  });

  it('reports a sensor dropout as a stretch rather than as a low reading', () => {
    const heartRateBpm = Array.from({ length: 60 }, (_, index) =>
      index >= 20 && index < 35 ? null : 140,
    );
    const track = activityTrackFrom('a1', stream({ heartRateBpm }), null, withFtp);
    const heart = seriesOf(track, 'heartRate')!;
    expect(heart.average).toBe(140);
    expect(heart.recordedSeconds).toBe(45);
    expect(heart.dropoutSeconds).toBe(15);
    expect(track.dropouts).toEqual([{ key: 'heartRate', fromSeconds: 20, toSeconds: 35 }]);
  });

  it('does not band a single missed sample', () => {
    const heartRateBpm = Array.from({ length: 60 }, (_, index) => (index === 10 ? null : 140));
    const track = activityTrackFrom('a1', stream({ heartRateBpm }), null, withFtp);
    expect(track.dropouts).toEqual([]);
    expect(seriesOf(track, 'heartRate')!.dropoutSeconds).toBe(1);
  });

  it('keeps a ride with no power out of the chart and out of the zones', () => {
    const track = activityTrackFrom(
      'a1',
      stream({ watts: Array.from({ length: 60 }, () => 0) }),
      null,
      withFtp,
    );
    expect(seriesOf(track, 'power')).toBeUndefined();
    expect(track.powerZones).toBeNull();
    expect(track.powerZonesUnavailable).toMatch(/without a power stream/);
  });
});

describe('laps', () => {
  it('measures each lap over the samples that fall in it', () => {
    const lapIndex = Array.from({ length: 60 }, (_, index) => (index < 30 ? 0 : 1));
    const heartRateBpm = Array.from({ length: 60 }, (_, index) => (index < 30 ? 130 : 160));
    const track = activityTrackFrom('a1', stream({ lapIndex, heartRateBpm }), null, withFtp);
    expect(track.laps).toHaveLength(2);
    expect(track.laps[0]).toMatchObject({
      number: 1,
      seconds: 30,
      distanceMeters: 290,
      averageHeartRateBpm: 130,
      maxHeartRateBpm: 130,
      averagePowerWatts: 200,
    });
    expect(track.laps[1]).toMatchObject({ number: 2, averageHeartRateBpm: 160 });
  });

  it('names a lap with no heart rate rather than inventing one', () => {
    const lapIndex = Array.from({ length: 60 }, (_, index) => (index < 30 ? 0 : 1));
    const heartRateBpm = Array.from({ length: 60 }, (_, index) => (index < 30 ? 130 : null));
    const track = activityTrackFrom('a1', stream({ lapIndex, heartRateBpm }), null, withFtp);
    expect(track.laps[1]?.averageHeartRateBpm).toBeNull();
    expect(track.laps[1]?.maxHeartRateBpm).toBeNull();
  });

  it('counts only a real climb, not a metre of altimeter noise', () => {
    const lapIndex = Array.from({ length: 60 }, () => 0);
    const elevationMeters = Array.from({ length: 60 }, (_, index) => (index % 2 ? 100.4 : 100));
    const track = activityTrackFrom('a1', stream({ lapIndex, elevationMeters }), null, withFtp);
    expect(track.laps[0]?.elevationGainMeters).toBe(0);
  });

  it('counts a long shallow climb, which no single step would clear', () => {
    // A third of a metre a sample is a rider going up seven percent at the speed that costs.
    // Counting only steps above a metre would call the whole col flat.
    const lapIndex = Array.from({ length: 60 }, () => 0);
    const elevationMeters = Array.from({ length: 60 }, (_, index) => 100 + index / 3);
    const track = activityTrackFrom('a1', stream({ lapIndex, elevationMeters }), null, withFtp);
    expect(track.laps[0]?.elevationGainMeters).toBe(19);
  });

  it('does not count a descent as a climb', () => {
    const lapIndex = Array.from({ length: 60 }, () => 0);
    const elevationMeters = Array.from({ length: 60 }, (_, index) => 500 - index);
    const track = activityTrackFrom('a1', stream({ lapIndex, elevationMeters }), null, withFtp);
    expect(track.laps[0]?.elevationGainMeters).toBe(0);
  });
});

describe('zone analysis', () => {
  it('counts the seconds in each power zone against the profile bounds', () => {
    const watts = [
      ...Array.from({ length: 30 }, () => 100),
      ...Array.from({ length: 30 }, () => 300),
    ];
    const track = activityTrackFrom('a1', stream({ watts }), null, withFtp);
    const zones = track.powerZones!;
    expect(zones.ftpWatts).toBe(250);
    expect(zones.upperBoundsWatts).toEqual([137, 187, 225, 262, 300, 375]);
    expect(zones.secondsPerZone).toEqual([30, 0, 0, 0, 30, 0, 0]);
    expect(zones.secondsPerZone.reduce((sum, value) => sum + value, 0)).toBe(60);
  });

  it('says why there are no zones when the profile has no FTP', () => {
    const track = activityTrackFrom('a1', stream(), null, noProfile);
    expect(track.powerZones).toBeNull();
    expect(track.powerZonesUnavailable).toMatch(/Set an FTP/);
  });

  it('reports coasting beside the cadence average rather than inside it', () => {
    const cadenceRpm = [
      ...Array.from({ length: 40 }, () => 90),
      ...Array.from({ length: 20 }, () => 0),
    ];
    const track = activityTrackFrom('a1', stream({ cadenceRpm }), null, withFtp);
    expect(track.cadence).toMatchObject({
      averageRpm: 90,
      coastingSeconds: 20,
      coveredSeconds: 60,
    });
  });
});

describe('the route under the cursor', () => {
  const gpx = `<?xml version="1.0"?><gpx><trk><trkseg>
    <trkpt lat="45.0" lon="6.0"><ele>1000</ele></trkpt>
    <trkpt lat="45.01" lon="6.0"><ele>1010</ele></trkpt>
    <trkpt lat="45.02" lon="6.0"><ele>1020</ele></trkpt>
  </trkseg></trk></gpx>`;

  it('reads the stored positions and the distance each sits at', () => {
    const track = activityTrackFrom('a1', stream(), gpx, withFtp);
    expect(track.route).toHaveLength(3);
    expect(track.route?.[0]).toEqual({ latitude: 45, longitude: 6, distanceMeters: 0 });
    expect(track.route?.[2]?.distanceMeters).toBeGreaterThan(2000);
  });

  it('shows no route for an activity that has none', () => {
    expect(activityTrackFrom('a1', stream(), null, withFtp).route).toBeNull();
  });

  it('ignores a route file it cannot read rather than refusing the chart', () => {
    const track = activityTrackFrom('a1', stream(), '<gpx><trk>not xml', withFtp);
    expect(track.route).toBeNull();
    expect(track.series.length).toBeGreaterThan(0);
  });

  it('skips a point with no usable position', () => {
    const points = readTrackPoints(
      '<gpx><trk><trkseg><trkpt lat="x" lon="6"/><trkpt lat="45" lon="6"/></trkseg></trk></gpx>',
    );
    expect(points).toEqual([{ latitude: 45, longitude: 6, elevationMeters: null }]);
  });

  it('places the cursor on the route by how far the rider had travelled', () => {
    const route = [
      { latitude: 45, longitude: 6, distanceMeters: 0 },
      { latitude: 45.1, longitude: 6, distanceMeters: 1000 },
      { latitude: 45.2, longitude: 6, distanceMeters: 2000 },
    ];
    expect(routeIndexAt(route, 1100)).toBe(1);
    expect(routeIndexAt(route, 0)).toBe(0);
    expect(routeIndexAt(route, null)).toBeNull();
    expect(routeIndexAt(null, 500)).toBeNull();
  });

  it('keeps the ends of a line it thins', () => {
    const line = Array.from({ length: 5000 }, (_, index) => index);
    const thinned = thinLine(line, 100);
    expect(thinned).toHaveLength(100);
    expect(thinned[0]).toBe(0);
    expect(thinned.at(-1)).toBe(4999);
  });
});

describe('the drawing', () => {
  const track = activityTrackFrom('a1', stream(), null, withFtp);

  it('spaces the points evenly in time, and by distance on the distance axis', () => {
    const byTime = axisPositions(track, 'time');
    expect(byTime[0]).toBe(0);
    expect(byTime.at(-1)).toBe(1);
    expect(byTime[30]).toBeCloseTo(30 / 59, 5);
    const byDistance = axisPositions(track, 'distance');
    expect(byDistance.at(-1)).toBe(1);
  });

  it('does not stretch a stop across the distance axis', () => {
    // A rider halted at a junction leaves many samples at one metre: on the distance axis they
    // all belong at the same place, not spread across the chart.
    const distanceMeters = Array.from({ length: 60 }, (_, index) =>
      index < 30 ? index * 10 : 290,
    );
    const stopped = activityTrackFrom('a1', stream({ distanceMeters }), null, withFtp);
    const positions = axisPositions(stopped, 'distance');
    expect(positions[30]).toBe(1);
    expect(positions.at(-1)).toBe(1);
  });

  it('breaks the line where the sensor said nothing', () => {
    const values = [10, 20, null, 40, 50];
    const positions = [0, 0.25, 0.5, 0.75, 1];
    const path = linePath(values, positions, { low: 0, high: 50 }, 100);
    expect(path.match(/M/g)).toHaveLength(2);
    expect(path).not.toContain('L500.0');
  });

  it('pads a flat line off the floor', () => {
    expect(seriesScale([140, 140, 140], false)).toEqual({ low: 139, high: 141 });
  });

  it('draws ground against its own low point, not against sea level', () => {
    // A ride between 417 and 684 metres drawn from nought is a flat smear in the top third of
    // the plot. It is drawn against the ground it was ridden over, with room beneath it.
    const scale = seriesScale([417, 684], true);
    expect(scale.low).toBeGreaterThan(300);
    expect(scale.low).toBeLessThan(417);
    expect(scale.high).toBeGreaterThan(684);
  });

  it('closes the fill under each unbroken stretch, not once across the gaps', () => {
    // Closing a broken line once leaves the fill running from the last stretch back to the
    // first: a diagonal ghost across the elevation profile of every ride with a stop in it.
    const values = [10, 20, null, 40, 50];
    const positions = [0, 0.25, 0.5, 0.75, 1];
    const path = areaPath(values, positions, { low: 0, high: 50 }, 100);
    expect(path.match(/Z/g)).toHaveLength(2);
    expect(path.match(/M/g)).toHaveLength(2);
  });

  it('finds the point nearest a place on the plot', () => {
    expect(nearestIndex([0, 0.5, 1], 0.6)).toBe(1);
    expect(nearestIndex([], 0.5)).toBe(0);
  });
});

describe('the window on show', () => {
  const track = activityTrackFrom('a1', stream(), null, withFtp);

  it('reads the figures off the window and says so', () => {
    const heartRateBpm = Array.from({ length: 60 }, (_, index) => (index < 30 ? 120 : 180));
    const hard = activityTrackFrom('a1', stream({ heartRateBpm }), null, withFtp);
    const series = hard.series.find((entry) => entry.key === 'heartRate')!;
    expect(readSeries(series, null)).toMatchObject({ average: 150, fromSelection: false });
    const second = rangeSlice(clampRange(hard, 30, 59));
    expect(readSeries(series, second)).toMatchObject({ average: 180, fromSelection: true });
  });

  it('never zooms into a window too narrow to draw', () => {
    const pinched = clampRange(track, 30, 30);
    expect(pinched.to - pinched.from).toBeGreaterThanOrEqual(12);
    expect(showsWholeTrack(track, pinched)).toBe(false);
  });

  it('holds the window inside the recording however far it is dragged', () => {
    expect(clampRange(track, -40, 10)).toEqual({ from: 0, to: 50 });
    expect(clampRange(track, 40, 400)).toEqual({ from: 0, to: 59 });
    expect(showsWholeTrack(track, wholeTrack(track))).toBe(true);
  });

  it('zooms the drawing without moving the figures of the whole recording', () => {
    // A window is a window on the same recording: the server's figures still answer for all
    // of it, and only a window the reader chose moves them.
    const half = clampRange(track, 30, 59);
    const positions = axisPositions(track, 'time', half);
    expect(positions[half.from]).toBeCloseTo(0, 5);
    expect(positions[half.to]).toBeCloseTo(1, 5);
    expect(nearestIndex(positions, 0, half)).toBe(half.from);
  });

  it('reads a drag off the axis it was drawn on, not off the sample numbers', () => {
    // Half the time of a ride that crawled up a col and flew back down is nowhere near half
    // its distance. A reader dragging the right half of the distance axis means the second
    // hundred kilometres, and a window picked by sample number would hand them the descent.
    const speedMps = Array.from({ length: 60 }, (_, index) => (index < 48 ? 1 : 20));
    const distanceMeters: number[] = [];
    let travelled = 0;
    for (const speed of speedMps) distanceMeters.push((travelled += speed));
    const uneven = activityTrackFrom('a1', stream({ speedMps, distanceMeters }), null, withFtp);
    const whole = wholeTrack(uneven);
    const axis = axisPositions(uneven, 'distance');
    // Half the distance is reached in the last fifth of the samples, not at the halfway one.
    const atHalf = nearestIndex(axis, axisValueAt(axis, whole, 0.5));
    expect(uneven.distanceMeters![atHalf]).toBeGreaterThan(travelled * 0.45);
    expect(uneven.distanceMeters![atHalf]).toBeLessThan(travelled * 0.55);
    expect(atHalf).toBeGreaterThan(50);
    expect(rangeBetween(uneven, axis, axisValueAt(axis, whole, 0.5), 1).to).toBe(59);
    // On the time axis the same drag means the samples themselves, and still does.
    const byTime = axisPositions(uneven, 'time');
    expect(nearestIndex(byTime, axisValueAt(byTime, whole, 0.5))).toBe(29);
  });

  it('keeps a drag inside the stretch it was drawn over, even across a stop', () => {
    // A stop leaves a run of samples at one distance. A drag from the left edge of a window
    // that begins inside that run would otherwise resolve to the first of it, reaching back
    // behind what the reader could see.
    const standing = (index: number) => (index < 20 ? index * 10 : index < 40 ? 200 : index * 10);
    const stopped = activityTrackFrom(
      'a1',
      stream({ distanceMeters: Array.from({ length: 60 }, (_, index) => standing(index)) }),
      null,
      withFtp,
    );
    const axis = axisPositions(stopped, 'distance');
    const shown = { from: 30, to: 59 };
    const left = axisValueAt(axis, shown, 0);
    expect(nearestIndex(axis, left)).toBeLessThan(shown.from);
    expect(rangeBetween(stopped, axis, left, axisValueAt(axis, shown, 1), shown).from).toBe(
      shown.from,
    );
  });

  it('falls back to the clock where the rider never moved', () => {
    // Spaced by distance, the samples of a stop land on one another: nothing a reader points
    // at could tell them apart, and zooming out would shrink the window instead.
    const standing = (index: number) => (index < 20 ? index * 10 : index < 40 ? 200 : index * 10);
    const stopped = activityTrackFrom(
      'a1',
      stream({ distanceMeters: Array.from({ length: 60 }, (_, index) => standing(index)) }),
      null,
      withFtp,
    );
    const inside = { from: 22, to: 38 };
    const positions = axisPositions(stopped, 'distance', inside);
    expect(positions[inside.from]).toBeCloseTo(0, 5);
    expect(positions[inside.to]).toBeCloseTo(1, 5);
    expect(positions).toEqual(axisPositions(stopped, 'time', inside));
    // And the map is left alone: that window picks out no stretch of route to highlight.
    expect(framedRoute(stopped, inside)).toBeNull();
    expect(framedRoute(stopped, { from: 0, to: 19 })).not.toBeNull();
    expect(framedRoute(stopped, wholeTrack(stopped))).toBeNull();
  });

  it('grows a short drag backwards rather than out of the window it was drawn on', () => {
    // A window has a floor of twelve points. Widened against the whole recording, a short drag
    // near the right edge of a zoomed-in window reaches past everything the reader could see.
    const standing = (index: number) => (index < 20 ? index * 10 : index < 40 ? 200 : index * 10);
    const stopped = activityTrackFrom(
      'a1',
      stream({ distanceMeters: Array.from({ length: 60 }, (_, index) => standing(index)) }),
      null,
      withFtp,
    );
    const inside = { from: 22, to: 38 };
    const axis = axisPositions(stopped, 'distance', inside);
    const short = rangeBetween(
      stopped,
      axis,
      axisValueAt(axis, inside, 13 / 16),
      axisValueAt(axis, inside, 1),
      inside,
    );
    expect(short.to).toBeLessThanOrEqual(inside.to);
    expect(short.from).toBeGreaterThanOrEqual(inside.from);
    expect(short.to - short.from).toBeGreaterThanOrEqual(12);
  });

  it('follows a drag of the strip across a stop without flickering between two places', () => {
    // Which axis is effective depends on the window, and a drag moves the window. Rechosen on
    // every pointer event, a window being dragged out of a stop would switch to distance and
    // straight back, landing somewhere else each pixel. A gesture holds what it began with.
    const standing = (index: number) => (index < 20 ? index * 10 : index < 40 ? 200 : index * 10);
    const stopped = activityTrackFrom(
      'a1',
      stream({ distanceMeters: Array.from({ length: 60 }, (_, index) => standing(index)) }),
      null,
      withFtp,
    );
    const byDistance = axisPositions(stopped, 'distance');
    const byTime = axisPositions(stopped, 'time');
    // The axis the strip is drawn and the window chosen on, as TrackChart picks it: the one
    // being read, unless the window stood still on it, where both fall back to the clock.
    const effective = (window: { from: number; to: number }) =>
      (byDistance[window.to] ?? 0) > (byDistance[window.from] ?? 0) ? byDistance : byTime;
    // The press lands on a window wholly inside the stop, so the clock is what it holds, and
    // the drag carries it out past the boundary where distance starts meaning something again.
    const inside = { from: 22, to: 38 };
    expect(effective(inside)).toBe(byTime);
    const held = gripWindow(effective(inside), inside);
    const steps = [30, 29, 28, 27, 26.99, 26.98, 26, 25].map((at) =>
      panWindow(stopped, held, at / 59),
    );
    for (const [at, window] of steps.entries()) {
      // Held, the window keeps the width it was pressed at and only ever walks one way.
      expect(window.to - window.from).toBe(inside.to - inside.from);
      if (at) expect(window.from).toBeLessThanOrEqual(steps[at - 1]!.from);
    }
    expect(steps[0]).toEqual(inside);
    expect(steps[3]).toEqual({ from: 19, to: 35 });
    expect(steps.at(-1)!.from).toBeLessThan(20);
    // Rechosen from the window the last step produced — what the strip used to do — the same
    // drag walks forwards and back over the same pixel instead of settling.
    let loose = inside;
    const walked = [30, 29, 28, 27, 26.99, 26.98, 26, 25].map((at) => {
      loose = panWindow(stopped, gripWindow(effective(loose), loose), at / 59);
      return loose.from;
    });
    expect(walked.some((from, at) => at > 0 && from > walked[at - 1]!)).toBe(true);
  });

  it('reports no figure for a window where the sensor said nothing', () => {
    const heartRateBpm = Array.from({ length: 60 }, (_, index) => (index < 30 ? 120 : null));
    const gappy = activityTrackFrom('a1', stream({ heartRateBpm }), null, withFtp);
    const series = gappy.series.find((entry) => entry.key === 'heartRate')!;
    const late = rangeSlice(clampRange(gappy, 36, 59));
    expect(readSeries(series, late).average).toBeNull();
  });
});

describe('a ride that stopped, and a sensor that failed', () => {
  const paused = (from: number, to: number) => {
    const stopped = (index: number) => index >= from && index < to;
    const blank = <T>(fill: (index: number) => T) =>
      Array.from({ length: 60 }, (_, index) => (stopped(index) ? null : fill(index)));
    return stream({
      // A stopped head unit records no watts either, and the store keeps that as a nought.
      watts: Array.from({ length: 60 }, (_, index) => (stopped(index) ? 0 : 200)),
      distanceMeters: blank((index) => index * 10),
      heartRateBpm: blank(() => 140),
      cadenceRpm: blank(() => 85),
      speedMps: blank(() => 10),
      elevationMeters: blank((index) => 100 + index),
    });
  };

  it('tells a recording that stopped from a strap that came loose', () => {
    // Every series empty at once is the rider stopping and the head unit stopping with them.
    // It is already a break in every line; banding it says a sensor failed, which it did not.
    const track = activityTrackFrom('a1', paused(20, 35), null, withFtp);
    expect(track.pauses).toEqual([{ fromSeconds: 20, toSeconds: 35 }]);
    expect(track.dropouts).toEqual([]);
  });

  it('is not a stop while the rider is still putting watts through the pedals', () => {
    // Power is the one measurement that cannot be taken while nobody is riding. If it is being
    // recorded the recording did not stop, whatever else went quiet, and calling it a pause
    // would swallow the bands for a failure of everything else at once.
    const riding = { ...paused(20, 35), watts: Array.from({ length: 60 }, () => 200) };
    const track = activityTrackFrom('a1', riding, null, withFtp);
    expect(track.pauses).toEqual([]);
    expect(track.dropouts.map((span) => span.key).sort()).toEqual([
      'cadence',
      'elevation',
      'heartRate',
      'speed',
    ]);
  });

  it('carries the odometer across a stop instead of reading it as the start line', () => {
    // Distance is stored as plain numbers, so the gap comes back as nought. Left alone the
    // distance axis folds back on itself in the middle of the ride.
    const track = activityTrackFrom('a1', paused(20, 35), null, withFtp);
    const metres = track.distanceMeters!;
    expect(metres.every((value, index) => index === 0 || value! >= metres[index - 1]!)).toBe(true);
    expect(metres[30]).toBeGreaterThan(0);
  });

  it('still bands one sensor that failed while the recording went on', () => {
    const heartRateBpm = Array.from({ length: 60 }, (_, index) =>
      index >= 20 && index < 35 ? null : 140,
    );
    const track = activityTrackFrom('a1', stream({ heartRateBpm }), null, withFtp);
    expect(track.pauses).toEqual([]);
    expect(track.dropouts).toEqual([{ key: 'heartRate', fromSeconds: 20, toSeconds: 35 }]);
  });

  it('counts the seconds the rider was actually moving', () => {
    const speedMps = Array.from({ length: 60 }, (_, index) => (index < 15 ? 0 : 10));
    const track = activityTrackFrom('a1', stream({ speedMps }), null, withFtp);
    expect(track.elapsedSeconds).toBe(60);
    expect(track.movingSeconds).toBe(45);
  });

  it('reports no moving time for a recording that carried no speed', () => {
    expect(activityTrackFrom('a1', stream({ speedMps: null }), null, withFtp).movingSeconds).toBe(
      null,
    );
  });
});

describe('what a lap rode over', () => {
  const lapped = (elevationMeters: (number | null)[]) =>
    activityTrackFrom(
      'a1',
      stream({ elevationMeters, lapIndex: Array.from({ length: 60 }, () => 1) }),
      null,
      withFtp,
    ).laps[0]!;

  it('reads a col as a climb and the road back down as a descent', () => {
    // 59 samples at ten metres apart is 590 metres of road; a hundred metres up over it is a
    // seventeen percent average, and the same hundred given back is the descent.
    const up = lapped(Array.from({ length: 60 }, (_, index) => 100 + index * (100 / 59)));
    expect(up.elevationChangeMeters).toBe(100);
    expect(lapTerrain(up)).toBe('climb');
    const down = lapped(Array.from({ length: 60 }, (_, index) => 200 - index * (100 / 59)));
    expect(down.elevationChangeMeters).toBe(-100);
    expect(lapTerrain(down)).toBe('descent');
  });

  it('reads a lap that gives its climbing back as flat, with the metres still counted', () => {
    const rollers = lapped(
      Array.from({ length: 60 }, (_, index) => 100 + Math.round(Math.sin(index / 3) * 8)),
    );
    expect(lapTerrain(rollers)).toBe('flat');
    expect(rollers.elevationGainMeters).toBeGreaterThan(0);
  });

  it('names no terrain for a lap with no elevation to read it from', () => {
    expect(lapTerrain(lapped(Array.from({ length: 60 }, () => null)))).toBeNull();
  });

  it('carries the shape of the lap, not only its average gradient', () => {
    // Two walls with a valley between them and one steady drag average the same gradient. The
    // thumbnail is the only thing in the row that can tell them apart.
    const wall = (index: number) => 100 + Math.abs(30 - index) * 4;
    const steady = lapped(Array.from({ length: 60 }, (_, index) => 100 + index));
    const valley = lapped(Array.from({ length: 60 }, (_, index) => wall(index)));
    expect(steady.elevationProfile).toHaveLength(lapProfilePoints);
    expect(steady.elevationProfile!.every((metres, at, all) => !at || metres >= all[at - 1]!)).toBe(
      true,
    );
    const dip = valley.elevationProfile!;
    expect(Math.min(...dip)).toBeLessThan(dip[0]!);
    expect(Math.min(...dip)).toBeLessThan(dip.at(-1)!);
  });

  it('draws no profile for a lap with no elevation to shape it', () => {
    expect(lapped(Array.from({ length: 60 }, () => null)).elevationProfile).toBeNull();
  });

  it('reports no average power for a lap of a ride recorded without a power meter', () => {
    // No power meter stores a nought a second. Averaging those says 0 W, which claims a
    // measurement nobody took, where the series and the zones both say there was none.
    const lapIndex = Array.from({ length: 60 }, () => 1);
    const none = activityTrackFrom(
      'a1',
      stream({ lapIndex, watts: Array.from({ length: 60 }, () => 0) }),
      null,
      withFtp,
    );
    expect(none.series.some((series) => series.key === 'power')).toBe(false);
    expect(none.laps[0]!.averagePowerWatts).toBeNull();
    expect(
      activityTrackFrom('a1', stream({ lapIndex }), null, withFtp).laps[0]!.averagePowerWatts,
    ).toBe(200);
  });

  it('measures a lap that spans a stop over the ground it actually covered', () => {
    const lapIndex = Array.from({ length: 60 }, () => 1);
    const distanceMeters = Array.from({ length: 60 }, (_, index) =>
      index >= 20 && index < 35 ? null : index * 10,
    );
    const across = activityTrackFrom('a1', stream({ lapIndex, distanceMeters }), null, withFtp);
    expect(across.laps[0]!.distanceMeters).toBe(590);
  });
});

describe('durations', () => {
  it('writes a span the way the rest of the application does', () => {
    expect(spanLabel(45)).toBe('45s');
    expect(spanLabel(135)).toBe('2m 15s');
    expect(spanLabel(120)).toBe('2m');
    expect(spanLabel(8100)).toBe('2h 15m');
  });
});

describe('the stretch of route a window picks out', () => {
  const route = Array.from({ length: 10 }, (_, index) => ({ distanceMeters: index * 130 }));

  it('picks out nothing without a window', () => {
    expect(framedRoutePoints(route, null)).toEqual([]);
  });

  it('picks out the points inside the window', () => {
    expect(framedRoutePoints(route, { fromMeters: 200, toMeters: 700 })).toEqual([2, 3, 4, 5]);
  });

  it('finds no stretch in a window that falls between two route points', () => {
    // The route is sampled and thinned on its own, so a short window can hold one point or
    // none. There is no line to draw from that, and the map must not dim the rest for it.
    expect(framedRoutePoints(route, { fromMeters: 140, toMeters: 250 })).toEqual([]);
    expect(framedRoutePoints(route, { fromMeters: 125, toMeters: 255 })).toEqual([1]);
  });
});
