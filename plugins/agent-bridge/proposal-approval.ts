import type { ProposalDetails, ProposalReview } from '@athlete-panel/contracts';
import { withPlanScheduleDates } from './proposal-weeks';

// Only ordinary edits opt in. A mixed proposal keeps the strongest review it requires.
export function isOrdinaryProposal(proposal: ProposalDetails, review: ProposalReview | null) {
  if (review?.applicability !== 'ready' || review.conflicts.length || !proposal.changes.length)
    return false;
  const additionalReview = [
    review.contextChanges.length,
    review.coachingHistoryChanged,
    review.changedLessonRaces?.length,
    review.attachments?.length,
    review.fileDeletes?.length,
    review.conditions,
    review.objective,
    review.benchmark,
    review.weeklyBasis,
    review.outcome,
    review.pastRaceEvidence,
    review.raceEffortOutcomes?.length,
    review.raceScenarioOutcomes?.length,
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

// Project the complete validated preview before grouping or filtering. Keep a row per
// reviewed change, even when several concern one record. Never send display rows to Apply.
export function proposalReviewItems(changes: ProposalDetails['changes'], readyForZwift?: string[]) {
  const ready = new Set(readyForZwift);
  return withPlanScheduleDates(changes).map((change, index) => ({
    ...change,
    reviewIndex: index,
    readyForZwift: ready.has(change.id),
    previewFields: changes.length <= 5 && !!change.before && !!change.after,
  }));
}
export type ProposalReviewItems = ReturnType<typeof proposalReviewItems>;
