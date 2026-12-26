import {
  benchmarkAttemptRefSchema,
  comparisonVersion,
  type BenchmarkAttemptRef,
} from '@athlete-panel/contracts';
import { canonical, digest } from '../../packages/host/src/crypto';
import type { Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import {
  benchmarkState,
  benchmarkVisible,
  readBenchmarks,
  type BenchmarkAccess,
} from './benchmark-read';

// Server composition only. A citation is a lookup key, never proof of access.
// Resolve every citation before asking Activity Records about any interval.
export async function resolveBenchmarkAttempts(
  tx: Transaction,
  access: BenchmarkAccess | undefined,
  references: readonly BenchmarkAttemptRef[],
  authorize?: (power: boolean) => Promise<void>,
) {
  const refs = benchmarkAttemptRefSchema.array().min(2).max(6).parse(references);
  const benchmarkId = refs[0]!.benchmarkId;
  const q = { benchmarkId };
  const state = await benchmarkState(tx, q);
  const definition = state.benchmarks.find((b) => b.id === benchmarkId);
  const h = access?.history;
  assert(
    definition &&
      benchmarkVisible(definition, h) &&
      (!h ||
        (h.benchmarks?.results &&
          refs.every(
            (r) =>
              r.activityId &&
              (!h.benchmarks?.activityIds || h.benchmarks.activityIds.includes(r.activityId)),
          ))),
    'forbidden',
    'Choose shared recorded attempts.',
    403,
  );
  await authorize?.(definition.protocols.at(-1)?.metric === 'averagePower');
  // Read only the permitted recording IDs, including any duplicate links
  // needed to retain Training's normal eligibility rules.
  const selected = h?.benchmarks
    ? {
        history: {
          ...h,
          benchmarks: { ...h.benchmarks, activityIds: refs.map((r) => r.activityId!) },
        },
      }
    : undefined;
  const page = await readBenchmarks(tx, state, q, selected);
  const b = page.definitions[0]!,
    protocol = b.protocols.at(-1)!;
  assert(
    page.results && protocol.metric !== 'firstSet',
    'forbidden',
    'Choose shared recorded attempts.',
    403,
  );
  const power = protocol.metric === 'averagePower';
  const length = power ? protocol.durationSeconds : protocol.distanceMeters;
  assert(
    length >= (power ? 30 : 100),
    'invalid_interval',
    'Select at least 30 seconds or 100 metres.',
    400,
  );
  const measurements: { value: number; elapsedSeconds: number; coverage: string }[] = [];
  const sources = refs.map((ref) => {
    const a = page.results!.attempts.find((row) => row.ref.attemptId === ref.attemptId);
    assert(
      a?.eligible && a.bounds && a.ref.activityId && canonical(a.ref) === canonical(ref),
      'stale_benchmark',
      'Refresh the eligible attempts for one protocol.',
      409,
    );
    const from = power ? a.bounds.fromSeconds : a.bounds.fromMeters;
    assert(
      from !== null && (power ? a.durationSeconds : a.bounds.distanceMeters) === length,
      'invalid_interval',
      'Select efforts with identical measured bounds.',
      400,
    );
    measurements.push({
      value: a.value!,
      elapsedSeconds: a.durationSeconds!,
      coverage: a.coverage,
    });
    return { id: a.ref.activityId, from };
  });
  assert(
    new Set(sources.map((s) => s.id)).size === refs.length,
    'invalid_interval',
    'Select distinct recordings.',
    400,
  );
  return {
    measurements,
    protocolRevision: digest(canonical({ benchmarkId, version: b.protocols.length, protocol })),
    query: {
      version: comparisonVersion as typeof comparisonVersion,
      sport: b.sport,
      baselineId: sources[0]!.id,
      ...(power
        ? {
            metric: 'power' as const,
            direction: 'higher' as const,
            method: 'equal time' as const,
            sensors: ['power' as const],
          }
        : {
            metric: 'elapsed' as const,
            direction: 'lower' as const,
            method: 'confirmed section' as const,
            sensors: [],
          }),
      length,
      sources,
    },
  };
}
