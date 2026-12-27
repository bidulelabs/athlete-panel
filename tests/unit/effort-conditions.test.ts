import { it, expect } from 'vitest';
import {
  conditionValuesSchema,
  conditionCommandSchema,
  conditionTargetSchema,
} from '@athlete-panel/contracts';
import {
  convertTemperature,
  temperatureSeries,
  observationText,
} from '../../plugins/activity-records/condition-measurements';
import { RecordingBuilder } from '../../plugins/race-analysis/recording-data';

it('keeps zero, unknown, measurement precision and source distinct', () => {
  const v = conditionValuesSchema.parse({
    coverage: { kind: 'effort' },
    humidityPercent: 0,
    wind: { unit: 'mph', speed: 0 },
  });
  expect(v.temperature).toBeUndefined();
  expect(observationText(v)).toContain('0% humidity · 0 mph');
  expect(convertTemperature({ value: 32, unit: 'F' }, 'C')).toBe(0);
  expect(convertTemperature({ value: 0, unit: 'C' }, 'F')).toBe(32);
  expect(observationText({ ...v, temperature: { unit: 'C', value: 0.1234 } })).toContain(
    '0.1234 °C',
  );
  const target = { kind: 'activity', id: '00000000-0000-4000-8000-000000000537' };
  for (const extra of [
    { source: 'forecast' },
    { location: 'secret' },
    { provider: 'example.invalid' },
    { lookup: true },
  ]) {
    expect(conditionTargetSchema.safeParse({ ...target, ...extra }).success).toBe(false);
    expect(
      conditionCommandSchema.safeParse({ action: 'conditions.report', values: v, target, ...extra })
        .success,
    ).toBe(false);
  }
  expect(
    conditionValuesSchema.safeParse({
      ...v,
      coverage: { kind: 'interval', fromSeconds: 20, toSeconds: 10 },
    }).success,
  ).toBe(false);
});
it('preserves gaps for a 48-minute watch recording across midnight and records zero without interpolation', () => {
  const start = Date.parse('2025-01-01T23:45Z');
  const samples = Array.from({ length: 49 }, (_, i) => ({
    time: start + 60000 * i,
    value: i >= 17 && i < 29 ? null : i % 4,
  }));
  const data = temperatureSeries(samples, start, 2880, 'fit');
  expect(data.device).toMatchObject({
    unit: 'C',
    min: 0,
    max: 3,
    atStart: 0,
    coveredSeconds: 2160,
    gaps: [{ fromSeconds: 1020, toSeconds: 1740 }],
  });
  expect(data.device?.lastObservedAt).toBe('2025-01-02T00:33:00.000Z');
  expect(data.plot?.some((r) => r.fromSeconds >= 1020 && r.fromSeconds < 1740)).toBe(false);
  const b = new RecordingBuilder();
  for (const s of samples) b.add(s.time, 0, null, null, null, null, null, null, s.value);
  expect(b.finish('fit').data.temperatureC).toEqual(samples.map((s) => s.value));
});

it('retains the gap and both ends of a long, dense trace in the bounded chart', () => {
  const samples = Array.from({ length: 7201 }, (_, i) => ({
    time: i * 1000,
    value: i >= 3200 && i < 3400 ? null : i % 2,
  }));
  const { device, plot } = temperatureSeries(samples, 0, 7200, 'gpx');
  expect(device?.coveredSeconds).toBe(7000);
  expect(plot!.length).toBeLessThanOrEqual(500);
  expect(plot![0]!.fromSeconds).toBe(0);
  expect(plot!.at(-1)?.toSeconds).toBe(7200);
  expect(plot!.some((v) => v.fromSeconds < 3400 && v.toSeconds > 3200)).toBe(false);
});
