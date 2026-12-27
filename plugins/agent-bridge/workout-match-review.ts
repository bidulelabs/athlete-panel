import type {
  ProposalDetails,
  ProposalReview,
  WorkoutMatchChoice,
  WorkoutMatchPreview,
} from '@athlete-panel/contracts';
import { proposalReviewItems, type ProposalReviewItems } from './proposal-approval';
import { describeTypes } from './proposal-presentation';
import { summarizeProposal } from './proposal-weeks';

type Row = WorkoutMatchPreview['rows'][number];
type Sport = Row['finalSport'];
const sameSport = (a: Sport, b: Sport) =>
  a.sport === b.sport && a.sportSubgroup === b.sportSubgroup;

// Pending details describe only the fixed edits. Applied details already include
// the link rows and go through the ordinary read-only proposal browser instead.
export function matchEdits(proposal: ProposalDetails) {
  const { changes, reviewActions } = proposal;
  if (changes.length && !reviewActions) return null;
  if (changes.some((c) => c.entity !== 'workout' || !c.before || !c.after)) return null;
  if (
    reviewActions &&
    (reviewActions.length !== changes.length ||
      new Set(reviewActions.map((a) => a.changeIndex)).size !== changes.length ||
      reviewActions.some((a) => a.kind === 'activityLink' || !changes[a.changeIndex]))
  )
    return null;
  return proposalReviewItems(changes, undefined, reviewActions);
}

function matchesDecision(
  row: Row,
  choice: WorkoutMatchChoice | undefined,
  action: WorkoutMatchPreview['actions'][number] | undefined,
) {
  if (!choice)
    return !row.selected && !action && (row.status === 'choose' || row.status === 'excluded');
  if (choice.expectedRevision !== row.expectedRevision) return false;
  if (choice.kind === 'skip') return row.status === 'skipped' && !row.selected && !action;
  return (
    matchesRecording(row, choice) &&
    !!action &&
    action.expectedRevision === choice.expectedRevision &&
    action.activityId === choice.activityId &&
    action.activityRevision === choice.activityRevision &&
    sameSport(action.finalSport, choice.finalSport)
  );
}

function matchesRecording(row: Row, choice: Extract<WorkoutMatchChoice, { kind: 'link' }>) {
  return (
    row.status === 'selected' &&
    !!row.selected &&
    !row.selected.exclusion &&
    row.selected.id === choice.activityId &&
    row.selected.revision === choice.activityRevision &&
    row.candidates.some(
      (c) => c.id === choice.activityId && c.revision === choice.activityRevision && !c.exclusion,
    ) &&
    sameSport(row.finalSport, choice.finalSport)
  );
}

// Never offer Apply on an automatic substitution, a partial response, or a stale
// decision. Only the server can authorize the final selection and issue its proof.
export function matchesReview(id: string, review: ProposalReview, choices: WorkoutMatchChoice[]) {
  const preview = review.workoutMatches;
  if (
    review.id !== id ||
    review.applicability !== 'ready' ||
    review.conflicts.length ||
    !preview?.rows.length
  )
    return false;
  // An unrelated sync may change the window. The server rechecks targets and
  // binds the new proof to the live context and these exact choices.
  if (
    preview.ready &&
    (!preview.proof ||
      !review.currentContextDigest ||
      preview.rows.some((r) => r.status === 'choose'))
  )
    return false;
  return matchesChoices(preview, choices);
}

function matchesChoices(preview: WorkoutMatchPreview, choices: WorkoutMatchChoice[]) {
  const { rows, actions } = preview;
  const ids = new Set(rows.map((r) => r.workoutId));
  const links = new Map(actions.map((a) => [a.workoutId, a]));
  const decisions = new Map(choices.map((c) => [c.workoutId, c]));
  return (
    ids.size === rows.length &&
    links.size === actions.length &&
    decisions.size === choices.length &&
    new Set(actions.map((a) => a.activityId)).size === actions.length &&
    choices.every((c) => ids.has(c.workoutId)) &&
    actions.every((a) => ids.has(a.workoutId)) &&
    rows.every((r) => matchesDecision(r, decisions.get(r.workoutId), links.get(r.workoutId)))
  );
}

export function matchScope(edits: ProposalReviewItems, preview?: WorkoutMatchPreview) {
  const links = preview?.actions.length ?? 0;
  const dates = summarizeProposal(edits);
  const selected = preview?.rows.filter((r) => r.selected).map((r) => r.date) ?? [];
  const bounds = [dates.from, dates.to, ...selected].filter((d): d is string => !!d).sort();
  const summary = [
    describeTypes(edits),
    links && (links === 1 ? '1 Garmin activity linked' : links + ' Garmin activities linked'),
  ]
    .filter(Boolean)
    .join(' · ');
  return { count: edits.length + links, summary, from: bounds.at(0), to: bounds.at(-1) };
}
