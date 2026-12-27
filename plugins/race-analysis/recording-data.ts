import {
  racePointLimit,
  recordingCoverageSchema,
  type RecordingData,
  type RecordingSample,
  type RecordingCoverage,
} from '@athlete-panel/contracts';
import { assert } from '../../packages/host/src/errors';

type Timers = RecordingData['timers'];
const valid = (value: number | null, min: number, max: number) =>
  value !== null && value >= min && value <= max ? value : null;

export function timerWindows(timers: Timers, first: number, last: number) {
  let stopped: number | null = null;
  const windows: { start: number; end: number }[] = [];
  if (!timers.length) return null;
  for (const [time, action] of timers) {
    if (action === 'stop') stopped ??= time;
    else if (stopped !== null) {
      const overlap = Math.min(last, time) - Math.max(first, stopped);
      if (overlap > 0) {
        windows.push({
          start: (Math.max(first, stopped) - first) / 1000,
          end: (Math.min(last, time) - first) / 1000,
        });
      }
      stopped = null;
    }
  }
  // An unmatched stop inside the observed range has no known duration.
  return stopped !== null && stopped < last ? null : windows;
}
function pauses(timers: Timers, first: number, last: number) {
  const windows = timerWindows(timers, first, last);
  return (
    windows && {
      count: windows.length,
      seconds: Math.round(windows.reduce((sum, w) => sum + w.end - w.start, 0) * 1000) / 1000,
    }
  );
}

export class RecordingBuilder {
  private temperatureC: (number | null)[] = [];
  private samples: RecordingSample[] = [];
  private timers: Timers = [];
  private missingTimestamps = 0;
  private missingSinceLast = false;
  private lastSegment = 0;

  timer(time: number | null, action: unknown) {
    if (
      time === null ||
      typeof action !== 'string' ||
      !['start', 'stop', 'stopAll', 'stopDisable', 'stopDisableAll'].includes(action)
    )
      return;
    assert(
      this.timers.length < racePointLimit && time >= (this.timers.at(-1)?.[0] ?? 0),
      'invalid_timer',
      'Check the recording timer events.',
    );
    this.timers.push([time, action === 'start' ? 'start' : 'stop']);
  }

  add(
    time: number | null,
    segment: number,
    lat: number | null,
    lon: number | null,
    elevation: number | null,
    distance: number | null,
    heartRate: number | null,
    cadence: number | null,
    temperature: number | null = null,
  ) {
    if (time === null) {
      this.missingTimestamps++;
      this.missingSinceLast = true;
      return;
    }
    const previous = this.samples.at(-1);
    assert(
      time >= (previous?.[0] ?? 0) && time - (this.samples[0]?.[0] ?? time) <= 30 * 86400000,
      'invalid_recording_time',
      'Choose a recording with ordered timestamps spanning at most 30 days.',
    );
    const discontinuity = !previous
      ? null
      : segment !== this.lastSegment
        ? 'segment'
        : this.missingSinceLast
          ? 'missing-time'
          : time - previous[0] > 60000
            ? 'gap'
            : null;
    this.temperatureC.push(valid(temperature, -100, 100));
    this.samples.push([
      time,
      lat,
      lon,
      valid(elevation, -500, 9000),
      valid(distance, 0, 1000000),
      valid(heartRate, 1, 255),
      valid(cadence, 0, 255),
      discontinuity,
    ]);
    this.lastSegment = segment;
    this.missingSinceLast = false;
  }

  finish(format: RecordingData['format']) {
    const { samples, timers, missingTimestamps } = this;
    const first = samples[0]?.[0] ?? null,
      last = samples.at(-1)?.[0] ?? null;
    const series: RecordingCoverage['series'] = {};
    const keys = ['position', 'elevation', 'distance', 'heartRate', 'cadence'] as const;
    const counts = [1, 3, 4, 5, 6].map((index) =>
      samples.reduce((n, s) => n + Number(s[index] !== null), 0),
    );
    const units = ['degrees', 'm', 'm', 'bpm', 'cycles/min'];
    keys.forEach((key, i) => {
      if (counts[i]) Object.assign(series, { [key]: { unit: units[i], samples: counts[i] } });
    });
    const data: RecordingData = { processingVersion: 1, format, samples, timers };
    if (this.temperatureC.some((t) => t !== null)) data.temperatureC = this.temperatureC;
    const coverage = recordingCoverageSchema.parse({
      processingVersion: 1,
      format,
      series,
      timing: 'elapsed',
      timestampedSamples: samples.length,
      missingTimestamps,
      elapsedSeconds: first === null || last === null ? null : (last - first) / 1000,
      gaps: samples.filter((s) => s[7] !== null).length,
      duplicateTimestamps: samples.filter((s, i) => samples[i - 1]?.[0] === s[0]).length,
      recordedPauses: first === null || last === null ? null : pauses(timers, first, last),
    });
    return { data, coverage, first, last };
  }
}
