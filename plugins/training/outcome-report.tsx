'use client';
import { useState } from 'react';
import { eligibleReportedCompletion } from './outcome-evaluation';
import {
  reportCommandSchema,
  type ObjectiveReport,
  type TrainingOutcome,
} from '@athlete-panel/contracts';
import {
  Button,
  ErrorMessage,
  Field,
  Input,
  Modal,
  NativeSelect,
  requestId,
  SubmitButton,
  useAction,
  useWorkspace,
} from '@athlete-panel/ui';

export function OutcomeReport({
  outcome,
  previous,
  onClose,
}: {
  outcome: TrainingOutcome;
  previous?: ObjectiveReport;
  onClose: () => void;
}) {
  const { request, data } = useWorkspace();
  const { measure, reviewFrom, reviewDate, method } = outcome.row.objective;
  const old = previous?.observation;
  const qualitative = measure.kind === 'qualitative';
  const end = reviewDate < outcome.today ? reviewDate : outcome.today;
  const [kind, choose] = useState(
    old?.kind === 'excluded' ? old.reason : qualitative ? 'assessment' : 'measurement',
  );
  const [id] = useState(() => previous?.id ?? requestId());
  const [key] = useState(requestId);
  const action = useAction();
  const workouts = data.workouts
    .filter((w) => eligibleReportedCompletion(outcome.row.objective, w.completion, outcome.today))
    .sort((a, b) => b.completion!.performedDate.localeCompare(a.completion!.performedDate));
  return (
    <Modal
      open
      onClose={onClose}
      title={previous ? 'Correct follow-up' : 'Record follow-up'}
      description={outcome.title}
    >
      <form
        className="dialog-body objective-form"
        onSubmit={(event) => {
          event.preventDefault();
          const f = new FormData(event.currentTarget);
          void action.run(async () => {
            const w = workouts.find((w) => w.id === f.get('workout'));
            const observation =
              kind === 'assessment'
                ? { kind, assessment: f.get('assessment') }
                : kind === 'measurement'
                  ? {
                      kind,
                      workoutId: w?.id,
                      workoutRevision: w?.revision,
                      value: Number(f.get('value')),
                      conditions: f.get('conditions'),
                      sameProtocol: f.has('confirmed'),
                    }
                  : { kind: 'excluded', reason: kind };
            const command = reportCommandSchema.parse({
              ...outcome.evidence.query,
              action: 'objectiveReport.save',
              id,
              expectedRevision: previous?.revision ?? null,
              observation,
              date: w?.completion?.performedDate ?? f.get('day'),
            });
            await request('training', 'mutate', {
              commands: [command],
              idempotencyKey: key,
              outcomeEvidence: outcome.evidence,
            });
          }, onClose);
        }}
      >
        <p>{method}</p>
        <Field label="Test status">
          <NativeSelect value={kind} onChange={(e) => choose(e.target.value)}>
            {qualitative ? (
              <option value="assessment">My assessment</option>
            ) : (
              <option value="measurement">Completed on the same protocol</option>
            )}
            {['Skipped', 'Partial test', 'Different protocol', 'Missing measurement'].map((v) => (
              <option key={v}>{v}</option>
            ))}
          </NativeSelect>
        </Field>
        {kind === 'measurement' && measure.kind === 'measurable' ? (
          <>
            <Field
              label="Completed workout"
              hint={
                workouts.length
                  ? undefined
                  : outcome.row.objective.source
                    ? 'Log a completed workout in the review window after the baseline day.'
                    : 'Log a completed workout in the review window first.'
              }
            >
              <NativeSelect
                name="workout"
                required
                defaultValue={old?.kind === 'measurement' ? old.workoutId : ''}
              >
                <option value="">Choose workout</option>
                {workouts.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.completion!.performedDate} · {w.title}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label={'Result (' + measure.unit + ')'}>
              <Input
                type="number"
                step="any"
                min={0}
                max={1e9}
                name="value"
                required
                defaultValue={old?.kind === 'measurement' ? old.value : undefined}
              />
            </Field>
            <Field label="Conditions compared with baseline">
              <NativeSelect
                name="conditions"
                defaultValue={old?.kind === 'measurement' ? old.conditions : 'unknown'}
              >
                <option value="unknown">Unknown</option>
                <option value="similar">Similar</option>
                <option value="different">Different</option>
              </NativeSelect>
            </Field>
            <label className="checkbox-row">
              <input type="checkbox" name="confirmed" required />I completed the same test using
              this protocol.
            </label>
          </>
        ) : (
          <>
            <Field label="Test date">
              <Input
                type="date"
                required
                min={reviewFrom}
                max={end}
                name="day"
                defaultValue={previous?.date ?? end}
              />
            </Field>
            {kind === 'assessment' && qualitative && (
              <Field label={measure.check}>
                <NativeSelect
                  name="assessment"
                  required
                  defaultValue={old?.kind === 'assessment' ? old.assessment : ''}
                >
                  <option value="">Choose your assessment</option>
                  <option value="met">Met</option>
                  <option value="progressing">Progressing</option>
                  <option value="not met">Not met</option>
                  <option value="insufficient evidence">Insufficient evidence</option>
                </NativeSelect>
              </Field>
            )}
          </>
        )}
        <ErrorMessage error={action.error} />
        <div className="dialog-actions">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <SubmitButton busy={action.busy}>Save follow-up</SubmitButton>
        </div>
      </form>
    </Modal>
  );
}
