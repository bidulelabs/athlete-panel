import {
  agentDiscoverySchema,
  historicalScope,
  planningScope,
  type GrantScope,
} from '@athlete-panel/contracts';
import {
  agentCommandCatalog,
  type AgentCapability,
  type AgentOperationId,
  agentOperations,
} from '../../packages/contracts/src/agent-operations';
import { isRaceAnalysisEnabled } from '../../instance/race-context';
import { readTransaction } from '../../packages/host/src/db';
import { canonical, digest } from '../../packages/host/src/crypto';
import { assert } from '../../packages/host/src/errors';
import { isPublicDemo } from '../../packages/host/src/public-demo';
import { assertCurrentGrant, grantForToken } from './race-access';
import { effectiveGrant } from './workout-dates';
import { isRoleGrant } from './role-policy';
import { importCapabilities } from './import-instructions';
import { sharesRaceStatus } from './race-proposals';

export function availableCapabilities(access: GrantScope): Record<AgentCapability, boolean> {
  const h = historicalScope(access),
    p = planningScope(access);
  const race = isRaceAnalysisEnabled();
  const r = race ? h?.raceHistory : undefined;
  const a = h?.activityComparisons;
  const training = !!h?.categories.includes('training');
  const privateAccess = !isPublicDemo() && !p?.logOnly;
  return {
    benchmarks: !!h?.benchmarks,
    comparisonOptions: !!a,
    comparisons: !!a && (a.recordings === 'all' || a.recordings.length >= 2),
    conditions: !!h?.conditions?.read,
    fueling: race && !!(r?.raceIntake || p?.includeRehearsals),
    library: privateAccess && !!p?.workoutFiles?.library,
    objectives: !!p?.objectives?.read,
    outcomes: !!p?.objectives?.outcomes && training,
    pastRaces: !!r?.read,
    raceAnalysis: !!r?.raceAnalysis?.read,
    raceComparison: privateAccess && !!r?.read,
    raceHistory: !!r?.read,
    raceImportStatus: race && !!importCapabilities(access) && !!sharesRaceStatus(access),
    raceImport: race && !!importCapabilities(access),
    raceIntervals: !!r?.raceAnalysis?.intervals,
    raceOverview: race && !!(r?.read || p?.raceIds?.length),
    raceProposals: race && !!sharesRaceStatus(access),
    raceSplits: !!r?.raceAnalysis?.splits,
    samples: privateAccess && !!(a?.heartRateReadings || a?.gpsCoordinates),
    strength: training && !!h?.includePerformedExercises,
    weekly: training || !!h?.categories.includes('activities'),
  };
}
export async function checkOperation(token: string, id: AgentOperationId) {
  await readTransaction(async (tx) => {
    const grant = await grantForToken(token, tx);
    // Keep the original service's error contract for clients using saved permissions.
    if (!isRoleGrant(grant.scope)) return;
    const access = await effectiveGrant(tx, grant.scope);
    assert(
      availableCapabilities(access)[agentOperations[id].capability] === true,
      'forbidden',
      'This operation is outside the approved role.',
      403,
    );
  });
}
export async function discoverForToken(token: string) {
  return readTransaction(async (tx) => {
    const grant = await grantForToken(token, tx);
    const access = await effectiveGrant(tx, grant.scope);
    const allowed = availableCapabilities(access);
    const commands = agentCommandCatalog()
      .filter((c) => allowed[c.capability] === true)
      .map((c) => c.id);
    const role = isRoleGrant(grant.scope) ? grant.scope : null;
    const response = agentDiscoverySchema.parse({
      protocol: 1,
      role: role?.role ?? null,
      terms: role?.terms ?? null,
      revision: digest(
        canonical({
          id: grant.id,
          saved: grant.scope,
          access,
          commands,
          expiresAt: grant.expires_at.toISOString(),
        }),
      ),
      expiresAt: grant.expires_at.toISOString(),
      access,
      commands,
      catalog: 'catalog.json',
      schemas: 'contracts.json',
      skills: [
        ...(allowed.samples ? ['athlete-panel-threshold-tests'] : []),
        ...(planningScope(access) && !planningScope(access)?.logOnly
          ? ['athlete-panel-training-planning', 'athlete-panel-training-coaching']
          : []),
      ],
    });
    await assertCurrentGrant(tx, token, grant, access);
    return response;
  });
}
