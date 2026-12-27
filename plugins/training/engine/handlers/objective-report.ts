import { objectiveReportSchema, type ReportCommand } from '@athlete-panel/contracts';
import { eligibleReportedCompletion } from '../../outcome-evaluation';
import { todayInTimeZone } from '../../dates';
import type { CommandContext } from '../context';
import { fail } from '../errors';

export function recordObjectiveReport({ state, get, createId }: CommandContext, c: ReportCommand) {
  const o = get(state.objectives, c.objectiveId, c.objectiveRevision);
  get(state.periods, c.phaseId, o.phaseRevision);
  if (o.phaseId !== c.phaseId || o.status !== 'active' || o.source?.kind === 'benchmark')
    fail('STALE_REVISION', 'Choose a current objective with an athlete-reported test.');
  const today = todayInTimeZone(state.profile?.timezone);
  if (c.date < o.reviewFrom || c.date > o.reviewDate || c.date > today)
    fail('INVALID_DATE', 'Choose a day in the review window through today.');
  const v = c.observation;
  if (v.kind === 'measurement') {
    const w = get(state.workouts, v.workoutId, v.workoutRevision);
    if (
      o.measure.kind !== 'measurable' ||
      w.completion?.performedDate !== c.date ||
      !eligibleReportedCompletion(o, w.completion, today)
    )
      fail(
        'INVALID_COMPLETION',
        'Select a completed follow-up after the baseline on the test day.',
      );
  }
  if (v.kind === 'assessment' && o.measure.kind !== 'qualitative')
    fail('INVALID_COMPLETION', 'Use a measured result for this objective.');
  const previous =
    c.expectedRevision === null ? null : get(state.objectiveReports, c.id, c.expectedRevision);
  if (previous && (previous.objectiveId !== o.id || previous.objectiveRevision !== o.revision))
    fail('STALE_REVISION', 'Correct only an answer for this objective revision.');
  if (
    state.objectiveReports.some(
      (r) =>
        r.id !== c.id &&
        r.objectiveId === o.id &&
        r.objectiveRevision === o.revision &&
        r.date === c.date,
    )
  )
    fail('ALREADY_LINKED', 'Correct the existing test for this day.');
  const { action: _action, expectedRevision: _expected, ...fields } = c;
  const record = objectiveReportSchema.parse({ ...fields, revision: previous?.revision ?? 1 });
  if (previous) Object.assign(previous, record);
  else state.objectiveReports.push({ ...record, id: createId(c.id) });
}
