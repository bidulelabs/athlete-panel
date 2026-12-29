import type { ProposalDetails, ProposalReview } from '@athlete-panel/contracts';
import { withPlanScheduleDates } from './proposal-weeks';

// A new evidence section can require its own confirmation even for a workout edit.
// Only fields used in ordinary review opt in to the single Apply path.
const ordinaryReviewFields: ReadonlySet<string> = new Set([
  'id',
  'expiresAt',
  'applicability',
  'currentContextDigest',
  'contextChanges',
  'conflicts',
  'plannedLoad',
  'sportImpact',
  'readyForZwift',
] satisfies (keyof ProposalReview)[]);

export function isOrdinaryProposal(proposal: ProposalDetails, review: ProposalReview | null) {
  if (
    review?.applicability !== 'ready' ||
    review.id !== proposal.id ||
    review.conflicts.length ||
    review.contextChanges.length ||
    !proposal.changes.length ||
    !Object.keys(review).every((field) => ordinaryReviewFields.has(field))
  )
    return false;
  const additionalReview = [
    proposal.activityEvidence,
    proposal.comparisonEvidence,
    proposal.splitEvidence,
    proposal.strengthEvidence,
    proposal.athleteReported,
    proposal.coachingDecision,
    proposal.raceImport,
  ];
  return (
    !additionalReview.some(Boolean) &&
    proposal.changes.every(
      (change) =>
        change.after &&
        (change.entity === 'workout' ||
          change.entity === 'plan' ||
          change.entity === 'period' ||
          change.entity === 'note' ||
          (change.entity === 'event' && !change.after.pastRace)),
    )
  );
}

export function previewFields(change: ProposalDetails['changes'][number], count: number) {
  return count <= 5 && !!change.before && !!change.after;
}

// Project the complete validated preview before grouping or filtering. Keep a row per
// reviewed change, even when several concern one record. Never send display rows to Apply.
export function proposalReviewItems(
  changes: ProposalDetails['changes'],
  readyForZwift?: string[],
  actions?: ProposalDetails['reviewActions'],
) {
  const ready = new Set(readyForZwift);
  const records = withPlanScheduleDates(changes);
  const items =
    actions ?? records.map((_, changeIndex) => ({ kind: 'change' as const, changeIndex }));
  return items.map((reviewAction, index) => {
    const change = records[reviewAction.changeIndex]!;
    return {
      ...change,
      reviewAction,
      reviewIndex: index,
      readyForZwift: ready.has(change.id),
      previewFields: previewFields(change, items.length),
    };
  });
}
export type ProposalReviewItems = ReturnType<typeof proposalReviewItems>;
