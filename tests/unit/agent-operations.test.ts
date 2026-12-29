import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import {
  agentOperations,
  agentCommandCatalog,
  isAgentOperation,
} from '../../packages/contracts/src/agent-operations';
import { publicAgentContracts } from '../../packages/contracts/src/agent-schemas';
import { agentHandlers } from '../../plugins/agent-bridge/operation-handlers';
import { runAgentCli } from '../../scripts/lib/agent-client';

it('pairs each external JSON operation with one handler, published schemas and CLI help', async () => {
  const reference = JSON.parse(readFileSync('docs/reference/contracts.json', 'utf8'));
  const published: Record<string, unknown> = publicAgentContracts();
  const ids = Object.keys(agentOperations);
  expect(Object.keys(agentHandlers).sort()).toEqual([...ids].sort());
  expect(new Set(agentCommandCatalog().map((x) => x.id)).size).toBe(ids.length);
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    await runAgentCli(['--help']);
    const help = output.mock.calls.flat().join('\n');
    for (const { id, capability, input, output: result, help: usage } of agentCommandCatalog()) {
      expect(capability, id).toBeTruthy();
      expect(help).toContain(id + ' ' + usage);
      for (const key of [input, result]) {
        expect(published[key], key).toBeDefined();
        expect(published[key], key).toEqual(reference[key]);
      }
    }
  } finally {
    output.mockRestore();
  }
});
it('excludes prototype keys, owner decisions and special transports', () => {
  for (const id of [
    '__proto__',
    'constructor',
    'apply',
    'grant',
    'approve-connection',
    'connect',
    'file-download',
    'propose',
    'history-records',
  ])
    expect(isAgentOperation(id), id).toBe(false);
  expect(agentOperations['activity-samples']).toMatchObject({
    kind: 'read',
    capability: 'samples',
    limit: 4096,
    demoBudget: true,
  });
  expect(agentOperations['race-import'].kind).toBe('proposal');
  expect(agentOperations['file-library'].demoBudget).toBe(false);
});

it('retains the independent public operation and access inventory', () => {
  expect(Object.fromEntries(agentCommandCatalog().map((x) => [x.id, x.capability]))).toEqual({
    'activity-samples': 'samples',
    'activity-comparison-options': 'comparisonOptions',
    'activity-comparison': 'comparisons',
    'weekly-review': 'weekly',
    'file-library': 'library',
    'race-comparison-options': 'raceComparison',
    'race-comparison': 'raceComparison',
    'race-splits': 'raceSplits',
    'race-intervals': 'raceIntervals',
    'race-recording': 'raceAnalysis',
    'race-overview': 'raceOverview',
    'past-races': 'pastRaces',
    'race-import-check': 'raceImport',
    'race-import': 'raceImport',
    'race-import-status': 'raceImportStatus',
    'race-proposals': 'raceProposals',
    'fueling-review': 'fueling',
    'effort-conditions': 'conditions',
    'training-outcome': 'outcomes',
    objectives: 'objectives',
    benchmarks: 'benchmarks',
    'strength-history': 'strength',
    'race-history': 'raceHistory',
  });
  expect(
    agentCommandCatalog()
      .filter((x) => x.kind === 'proposal')
      .map((x) => x.id),
  ).toEqual(['race-import']);
});

it('classifies even nested actions and limits Plan to scheduling and goals', async () => {
  const { submissionCommandList } = await import('../../packages/contracts/src/domain');
  const { proposalAccess } = await import('../../plugins/agent-bridge/role-actions');
  expect(Object.keys(proposalAccess).sort()).toEqual(
    submissionCommandList.element.options.map((x) => x.shape.action.value).sort(),
  );
  expect(
    Object.entries(proposalAccess)
      .filter(([, v]) => v === 'planning')
      .map(([key]) => key)
      .sort(),
  ).toEqual(
    [
      'event.create',
      'event.update',
      'period.create',
      'period.update',
      'period.delete',
      'plan.create',
      'plan.update',
      'plan.delete',
      'plan.duplicate',
      'workout.create',
      'workout.update',
      'workout.delete',
      'workout.duplicate',
      'workout.reorder',
    ].sort(),
  );
  expect(agentCommandCatalog().find((x) => x.id === 'activity-samples')?.sensitive).toEqual([
    'heartRateReadings',
    'gpsCoordinates',
  ]);
});
