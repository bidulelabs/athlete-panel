import { expect, it } from 'vitest';
import { importPage } from '../../plugins/health/import-page';

const envelope = (enabled: string[], selected: string[]) =>
  ({
    plugins: ['garmin', 'coros'].map((id) => ({ id, enabled: enabled.includes(id) })),
    activitySources: { selected },
  }) as unknown as Parameters<typeof importPage>[0];

it('opens the import page of the chosen source', () => {
  expect(importPage(envelope(['garmin', 'coros'], ['coros']))).toBe('/coros');
  expect(importPage(envelope(['garmin', 'coros'], ['garmin', 'coros']))).toBe('/garmin');
  expect(importPage(envelope(['garmin', 'coros'], []))).toBe('/garmin');
});

it('never opens the page of a disabled plugin', () => {
  expect(importPage(envelope(['garmin'], ['coros']))).toBe('/garmin');
  expect(importPage(envelope(['coros'], ['garmin']))).toBe('/coros');
  expect(importPage(envelope([], ['coros']))).toBeNull();
});
