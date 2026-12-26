import { readFileSync } from 'node:fs';
import { z } from 'zod';

const duration = z
  .number()
  .int()
  .positive()
  .max(20 * 60_000);
const project = z.object({
  demoMs: duration,
  files: z.record(z.string(), duration).refine((files) => Object.keys(files).length > 0),
});
const history = z.object({
  version: z.literal(1),
  projects: z.object({ desktop: project, mobile: project }),
});

export type Device = 'desktop' | 'mobile';

export function readTimings(path: string) {
  try {
    return history.parse(JSON.parse(readFileSync(path, 'utf8'))).projects;
  } catch {
    // All jobs must agree on the fallback. Never use a partial or unvalidated file.
    return undefined;
  }
}

// Keep each file intact so hooks and serial tests stay on a single worker. Use
// the same order everywhere, independent of filesystem order and runner locale.
export function balance(
  discovered: string[],
  timings: z.infer<typeof project> | undefined,
  count: number,
) {
  const files = [...new Set(discovered)].sort();
  if (!timings || files.length < count) return;
  const known = files
    .filter((file) => Object.hasOwn(timings.files, file))
    .map((file) => timings.files[file])
    .sort((a, b) => a - b);
  if (!known.length) return;
  const estimate = known[Math.floor(known.length / 2)];
  const weight = (file: string) =>
    Object.hasOwn(timings.files, file) ? timings.files[file] : estimate;
  files.sort((a, b) => weight(b) - weight(a));
  const jobs = Array.from({ length: count }, (_, index) => ({
    files: [] as string[],
    durationMs: index === 0 ? timings.demoMs : 0,
  }));
  for (const file of files) {
    const next = jobs.reduce((a, b) => (a.durationMs <= b.durationMs ? a : b));
    next.files.push(file);
    next.durationMs += weight(file);
  }
  if (jobs.every((job) => job.files.length)) return jobs;
}

export function assertCoverage(expected: string[], selected: string[][]) {
  const actual = selected.flat();
  const ids = new Set(actual);
  if (
    !expected.length ||
    selected.some((part) => !part.length) ||
    new Set(expected).size !== expected.length ||
    ids.size !== actual.length ||
    ids.size !== expected.length ||
    expected.some((id) => !ids.has(id))
  ) {
    throw new Error('Empty, missing, unexpected or duplicate Playwright test IDs.');
  }
}
