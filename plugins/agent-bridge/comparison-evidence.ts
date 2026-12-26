import type {
  ComparisonCitation,
  GrantScope,
  RaceFeedbackCommand,
  RaceResultCommand,
} from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
import { canonical } from '../../packages/host/src/crypto';
import { assert } from '../../packages/host/src/errors';
import { queryRaceComparison } from '../../instance/race-context';

export async function checkComparison(
  tx: Transaction,
  grantId: string,
  access: GrantScope,
  evidence: ComparisonCitation,
  lesson?: RaceResultCommand | RaceFeedbackCommand,
) {
  if (lesson)
    assert(
      lesson.action === 'raceResult.patch' &&
        lesson.raceId === evidence.targetRaceId &&
        evidence.query.raceIds.includes(lesson.raceId) &&
        lesson.suggestedLessons?.length &&
        lesson.source === 'owner' &&
        Object.keys(lesson.values).length === 0,
      'invalid_comparison_target',
      'Suggest a lesson only, for one of the selected races.',
      400,
    );
  const fresh = await queryRaceComparison(tx, evidence.query, { grantId, access });
  // An owner link replays the submitted query with owner privileges. Never
  // accept flags that were silently narrowed by the agent's read permissions.
  assert(
    canonical(evidence.query) === canonical(fresh.evidence.query) &&
      fresh.evidence.digest === evidence.digest,
    'stale_context',
    'Comparison evidence changed. Run the comparison again and submit a fresh proposal.',
    409,
  );
}
