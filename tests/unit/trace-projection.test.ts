import { it, expect } from 'vitest';
import type { RecordingSample } from '@athlete-panel/contracts';
import { projectTraces } from '../../plugins/race-analysis/trace-projection';
import {
  displayUnits,
  nearest,
  seriesPlot,
  traceEvents,
} from '../../plugins/race-analysis/trace-display';
import { recordedFit } from '../fixtures/race-recording';
import { decodeRecording } from '../../plugins/race-analysis/parse';

const trace = (...samples: RecordingSample[]) =>
  projectTraces({ format: 'fit', processingVersion: 1, samples, timers: [] });

it('preserves both ends of a pause at the same distance and restarts the pace window', () => {
  const result = projectTraces(decodeRecording(recordedFit(false)).normalized.data);
  const { points } = result;
  expect(traceEvents(result)).toEqual([{ start: 60, end: 150, index: 2, label: 'Pause' }]);
  expect(nearest(points, 'meters', 200)).toBe(2);
  expect(nearest(points, 'seconds', 150)).toBe(3);
  expect(points[3]).toMatchObject({
    position: null,
    pace: null,
    vertical: null,
    gradient: null,
    cadence: 0,
    meters: 200,
  });
  expect(points[4]).toMatchObject({ pace: 300, gradient: 1, vertical: 120 });
  expect(seriesPlot(points, 'seconds', 'heartRate').line.match(/M/g)).toHaveLength(2);
});
it('does not bridge a missing GPS fix or an explicit segment break', () => {
  const result = trace(
    [0, 45, 6, 0, null, 135, null, null],
    [5000, null, null, 1, null, 136, null, null],
    [10000, 46, 6, 2, null, 137, null, null],
    [15000, 47, 6, 3, null, 138, null, 'segment'],
    [20000, 47.0001, 6, 4, null, 139, null, null],
  );
  expect(result.partialDistance).toBe(true);
  expect(result.points[3]!.meters).toBe(0);
  expect(result.points[4]!.meters).toBeCloseTo(11.12);
  expect(traceEvents(result).map((e) => [e.label, e.start, e.end])).toEqual([
    ['GPS gap', 0, 10],
    ['Gap', 10, 15],
  ]);
  expect(seriesPlot(result.points, 'seconds', 'elevation').line.match(/M/g)).toHaveLength(2);
  expect(result.points[2]).toMatchObject({ vertical: 720, gradient: null, pace: null });
});
it('computes vertical speed independently of distance and requires both for gradient', () => {
  const { points } = trace(
    [0, null, null, 100, null, null, null, null],
    [10000, null, null, 104, null, null, null, null],
    [20000, null, null, 105, 20, null, null, null],
    [30000, null, null, 108, 50, null, null, null],
    [40000, null, null, 110, 80, null, null, null],
    [50000, null, null, null, 110, null, null, null],
    [60000, null, null, 114, 140, null, null, null],
  );
  expect(points[1]).toMatchObject({ vertical: 1440, gradient: null, pace: null });
  expect(points[3]).toMatchObject({ vertical: 960, gradient: 10 });
  expect(points[4]!.vertical).toBe(720);
  expect(points[6]).toMatchObject({ vertical: null, gradient: null });
});
it('retains a sensor-only timeline without creating artificial GPS gaps', () => {
  const result = trace(
    [0, null, null, null, null, 120, 0, null],
    [1000, null, null, null, null, 125, null, null],
  );
  expect(traceEvents(result)).toEqual([]);
  expect(result.points[1]?.pace).toBeNull();
  expect(seriesPlot(result.points, 'seconds', 'heartRate').line).toContain('L');
});
it('does not exaggerate pace rounding noise or time duplicate clocks', () => {
  const { points } = trace(
    [0, null, null, 100, 0, 120, 80, null],
    [10000, null, null, null, 33.33, 120, 80, null],
    [10000, null, null, 130, 33.34, 121, 81, null],
  );
  const plot = seriesPlot(points, 'meters', 'pace');
  expect(plot.low - plot.high).toBeCloseTo(30);
  expect(points[2]!.gradient).toBeNull();
  expect(displayUnits(true).value('pace', 300)).toBe('8:03');
  expect(displayUnits(false).value('pace', null)).toBe('—');
});
it('never calculates across a distance reset, pause or gap even with a device counter', () => {
  const { points } = trace(
    [0, null, null, 100, 0, 120, 80, null],
    [5000, null, null, 103, 20, 130, 81, null],
    [10000, null, null, 110, 1, 145, 83, null],
    [80000, null, null, 125, 100, 145, 85, 'gap'],
  );
  expect(points[2]).toMatchObject({ meters: 20, breakBefore: 'reset', pace: null });
  expect(points[3]).toMatchObject({ meters: 119, breakBefore: 'gap', pace: null, vertical: null });
});

it('leaves a pace gap at a near-stop without losing movement, timing or other series', () => {
  const samples: RecordingSample[] = [0, 100, 180, 180.12, 180.12, 280.12, 360.12].map(
    (meters, i) => [i * 30000, null, null, 100 + i, meters, 140, 80, null],
  );
  const original = structuredClone(samples);
  const { points, partialDistance } = trace(...samples);
  expect(samples).toEqual(original);
  expect(partialDistance).toBe(false);
  expect(points[3]).toMatchObject({
    seconds: 90,
    meters: 180.12,
    distanceKnown: true,
    breakBefore: null,
    vertical: 120,
    pace: null,
  });
  expect(points.map((p) => p.pace)).toEqual([null, 300, 375, null, null, 300, 375]);
  for (const axis of ['meters', 'seconds'] as const) {
    const plot = seriesPlot(points, axis, 'pace');
    expect(plot.line.match(/M/g)).toHaveLength(2);
    expect(plot.area.match(/Z/g)).toHaveLength(2);
    expect(plot.high).toBe(300);
    expect(plot.low).toBe(375);
    expect(plot.y(375) - plot.y(300)).toBeCloseTo(82);
    expect(seriesPlot(points, axis, 'heartRate').line.match(/M/g)).toHaveLength(1);
  }
});

it('keeps very slow climbs and short windows, with visible running variation on a mixed trail', () => {
  const { points } = trace(
    [0, null, null, null, 0, null, null, null],
    [1000, null, null, null, 0.25, null, null, null],
    [31000, null, null, null, 100.25, null, null, null],
    [61000, null, null, null, 175.25, null, null, null],
    [91000, null, null, null, 180.25, null, null, null],
    [92000, null, null, null, 180.26, null, null, null],
  );
  expect(points.map((p) => p.pace)).toEqual([null, 4000, 300, 400, 6000, null]);
  const plot = seriesPlot(points, 'seconds', 'pace');
  expect(plot.high).toBe(300);
  expect(plot.low).toBe(6000);
  expect(plot.y(400) - plot.y(300)).toBeGreaterThan(7);
  expect(plot.y(6000)).toBeCloseTo(91);
  expect(plot.y(4000)).toBeLessThan(plot.y(6000));
});
