import {
  agentStrengthHistorySchema,
  historicalScope,
  planningScope,
  strengthExerciseId,
  strengthHistoryQuerySchema,
  type AgentCommand,
  type Command,
  type GrantScope,
  type StrengthEvidence,
  type StrengthExercise,
  type StrengthHistoryQuery,
  type WorkspaceState,
} from '@athlete-panel/contracts';
import { readStrengthHistory } from '../training/public/server';
import { effectiveDate, matchesStrengthTarget, todayInTimeZone } from '../training/public/shared';
import { canonical, digest } from '../../packages/host/src/crypto';
import { assert } from '../../packages/host/src/errors';
import { readRuntimePluginEnabled } from '../../packages/host/src/plugins';
import type { Transaction } from '../../packages/host/src/db';
import { scopedGrantRead } from './race-access';

export function requiresLiveStrengthGrant(
  context: unknown,
  commands: readonly (Command | AgentCommand)[],
) {
  return (
    (!!context &&
      typeof context === 'object' &&
      ('strengthEvidence' in context || 'athleteReported' in context)) ||
    commands.some(
      (c) =>
        c.action === 'workout.logStrengthLoads' ||
        (c.action === 'workout.complete' && c.exerciseSets),
    )
  );
}

async function authorizedPage(
  tx: Transaction,
  access: GrantScope,
  grantId: string,
  query: StrengthHistoryQuery,
) {
  const h = historicalScope(access);
  assert(
    h?.includePerformedExercises &&
      h.categories.includes('training') &&
      (await readRuntimePluginEnabled('training', tx)) &&
      (await readRuntimePluginEnabled('agent-bridge', tx)),
    'forbidden',
    'Share training history and recorded strength sets to compare exercises.',
    403,
  );
  const scope = {
    from: h.from,
    to: h.to,
    feedback: h.includeFollowUp === true,
    context: h.categories.includes('context'),
  };
  assert(
    (!query.from || !scope.from || query.from >= scope.from) && (!query.to || query.to <= scope.to),
    'out_of_scope',
    'Choose dates within the shared training history.',
    403,
  );
  const page = await readStrengthHistory(tx, query, scope);
  const strengthEvidence = page.sessions.length
    ? {
        query,
        digest: digest(canonical({ grantId, scope, query, page })),
        sources: page.sessions,
      }
    : undefined;
  return agentStrengthHistorySchema.parse({ ...page, strengthEvidence });
}
export function strengthHistoryForToken(token: string, body: unknown) {
  return scopedGrantRead(token, (tx, access, id) =>
    authorizedPage(tx, access, id, strengthHistoryQuerySchema.parse(body)),
  );
}

function equipmentIdentity(row: StrengthExercise) {
  return row.equipment?.map(({ unitWeightKg: _weight, ...item }) => item) ?? [];
}

export async function checkStrengthSource(
  tx: Transaction,
  access: GrantScope,
  grantId: string,
  evidence: StrengthEvidence,
  before: WorkspaceState,
  commands: readonly (Command | AgentCommand)[],
) {
  const p = planningScope(access);
  const c = commands[0];
  assert(
    commands.length === 1 &&
      c?.action === 'workout.update' &&
      c.values.exercises &&
      Object.keys(c.values).length === 1,
    'invalid_strength_target',
    'Propose one exercise prescription separately from any log correction.',
    400,
  );
  const workout = before.workouts.find((w) => w.id === c.id);
  const date = workout && effectiveDate(workout, before.plans);
  assert(
    p &&
      !p.logOnly &&
      date &&
      date > todayInTimeZone(before.profile?.timezone) &&
      date >= p.from &&
      (!p.to || date <= p.to) &&
      !workout?.completion,
    'forbidden',
    'Select a future workout in the planning window.',
    403,
  );
  const target = evidence.query.target;
  const previous = workout?.exercises ?? [];
  const proposed = c.values.exercises;
  const index = previous.findIndex((e) => matchesStrengthTarget(e, target));
  assert(
    index >= 0 &&
      previous.filter((e) => matchesStrengthTarget(e, target)).length === 1 &&
      previous.length === proposed.length &&
      proposed.every((row, i) => {
        const original = previous[i]!;
        // A logging grant exposes slot-N for an unkeyed row. Accept that same
        // position or the original omission, never a replacement for a stored ID.
        const id = strengthExerciseId(original, i);
        if (strengthExerciseId(row, i) !== id || (original.id && !row.id)) return false;
        const unchanged = canonical({ ...row, id }) === canonical({ ...original, id });
        if (i !== index) return unchanged;
        return (
          !unchanged &&
          matchesStrengthTarget(row, target) &&
          canonical(equipmentIdentity(row)) === canonical(equipmentIdentity(original)) &&
          row.name === original.name &&
          row.variant === original.variant &&
          row.measure === original.measure &&
          row.perSide === original.perSide &&
          row.loadKind === original.loadKind &&
          row.instructions === original.instructions
        );
      }),
    'invalid_strength_target',
    'Change the dose of one matching exercise. Keep the variant, equipment and other exercises.',
    400,
  );
  const current = await authorizedPage(tx, access, grantId, evidence.query);
  assert(
    canonical(current.strengthEvidence ?? null) === canonical(evidence),
    'stale_strength_evidence',
    'The recorded sets or their scope changed. Refresh exercise history and request a new proposal.',
    409,
  );
}
