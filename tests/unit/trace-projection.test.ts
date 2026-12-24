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
