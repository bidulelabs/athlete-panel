import { readFileSync } from 'node:fs';
import { satisfies } from 'semver';
import { describe, expect, it } from 'vitest';

const manifestOf = (plugin: string) =>
  JSON.parse(readFileSync(`plugins/${plugin}/manifest.json`, 'utf8')) as {
    version: string;
    dependencies: Record<string, string>;
  };

describe('charts depends on the training release that supplies elevation loss', () => {
  const trainingRange = manifestOf('charts').dependencies.training!;

  it('refuses the last Training release without elevation loss in its weekly summary', () => {
    expect(satisfies('2.25.0', trainingRange)).toBe(false);
  });

  it('accepts the installed Training release', () => {
    expect(satisfies(manifestOf('training').version, trainingRange)).toBe(true);
  });
});
