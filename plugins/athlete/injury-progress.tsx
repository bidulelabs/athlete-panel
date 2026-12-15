'use client';
import { useState } from 'react';
import {
  type Injury,
  type InjuryProgress,
  type CommandInput,
  injuryProgressSchema,
} from '@athlete-panel/contracts';
import {
  Button,
  ErrorMessage,
  Field,
  Input,
  NativeSelect,
  Textarea,
  dateLabel,
  localDate,
  requestId,
  useAction,
  useDraftNavigation,
  useWorkspace,
  WorkspaceDraftForm,
} from '@athlete-panel/ui';
import { mutate } from '../training/public/client';

const labels: Record<InjuryProgress['status'], string> = {
  active: 'Active',
  improving: 'Improving',
  returning: 'Gradual return',
  stable: 'Stable',
  resolved: 'Resolved',
};
export function InjuryTimeline({
  injury,
  editable = false,
}: {
  injury: Injury;
  editable?: boolean;
}) {
  const { data, request } = useWorkspace();
  const action = useAction();
  const [editor, setEditor] = useState<{
    point: InjuryProgress;
    existing: boolean;
    revision: number;
    dirty: boolean;
  } | null>(null);
  useDraftNavigation(editor ? () => editor.dirty || action.busy : undefined, action.busy);
  const latest = injury.progress?.at(-1);
  const today = localDate(new Date(), data.profile?.timezone);
  function start(status: InjuryProgress['status'], point?: InjuryProgress) {
    setEditor({
      existing: !!point,
      point: point ?? { id: requestId(), date: today, status },
      revision: injury.revision,
      dirty: false,
    });
  }
  return (
    <section className="injury-timeline" aria-label="Injury progress">
      <strong>
        {latest ? labels[latest.status] : injury.endDate ? 'Resolved' : 'Active'} · Updated{' '}
        {dateLabel(latest?.date ?? injury.endDate ?? injury.startDate)}
      </strong>
      {latest?.limitations && <p>Current limitations · {latest.limitations}</p>}
      {latest?.tolerated && <p>Tolerated activities · {latest.tolerated}</p>}
      {!!injury.progress?.length && (
        <details>
          <summary>Progress history ({injury.progress.length})</summary>
          {[...injury.progress].reverse().map((point) => (
            <div key={point.id}>
              <strong>
                {dateLabel(point.date)} · {labels[point.status]}
              </strong>
              {editable && !editor && (
                <Button type="button" variant="ghost" onClick={() => start(point.status, point)}>
                  Edit
                </Button>
              )}
              {point.tolerated && <p>Tolerated · {point.tolerated}</p>}
              {point.limitations && <p>Limitations · {point.limitations}</p>}
              {point.notes && <p>Private note · {point.notes}</p>}
            </div>
          ))}
        </details>
      )}
      {editable && !editor && (
        <>
          {(!injury.endDate || latest) && (
            <Button type="button" variant="outline" onClick={() => start('stable')}>
              Add progress update
            </Button>
          )}
          {!injury.endDate && (
            <Button type="button" variant="ghost" onClick={() => start('resolved')}>
              Mark resolved
            </Button>
          )}
        </>
      )}
      {editor && (
        <WorkspaceDraftForm
          key={editor.point.id}
          onChange={() => setEditor({ ...editor, dirty: true })}
          onSubmit={(e) => {
            e.preventDefault();
            const fields = new FormData(e.currentTarget);
            void action.run(
              () => {
                const { id, status, ...values } = injuryProgressSchema.parse({
                  id: editor.point.id,
                  ...Object.fromEntries(fields),
                });
                const target = { id: injury.id, expectedRevision: editor.revision };
                const command: CommandInput = editor.existing
                  ? {
                      ...target,
                      action: 'injury.updateProgress',
                      progressId: id,
                      values: { ...values, status },
                    }
                  : status === 'resolved'
                    ? { ...target, action: 'injury.resolve', values: { ...values, id } }
                    : {
                        ...target,
                        action: 'injury.addProgress',
                        values: { ...values, id, status },
                      };
                return mutate(request, [command]);
              },
              () => setEditor(null),
            );
          }}
        >
          <Field label="Update date">
            <Input
              required
              name="date"
              type="date"
              min={injury.startDate}
              max={today}
              defaultValue={editor.point.date}
            />
          </Field>
          <Field label="Reported status">
            <NativeSelect name="status" defaultValue={editor.point.status}>
              {Object.entries(labels).map(([v, label]) => (
                <option key={v} value={v}>
                  {label}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Tolerated activities">
            <Textarea
              name="tolerated"
              rows={2}
              maxLength={4000}
              defaultValue={editor.point.tolerated}
            />
          </Field>
          <Field label="Remaining limitations">
            <Textarea
              name="limitations"
              rows={2}
              maxLength={4000}
              defaultValue={editor.point.limitations}
            />
          </Field>
          <Field label="Private note">
            <Textarea name="notes" rows={2} maxLength={4000} defaultValue={editor.point.notes} />
          </Field>
          <ErrorMessage error={action.error} />
          <Button
            type="button"
            variant="ghost"
            disabled={action.busy}
            onClick={() => setEditor(null)}
          >
            Cancel
          </Button>
          <Button type="submit" disabled={action.busy}>
            Save progress
          </Button>
        </WorkspaceDraftForm>
      )}
    </section>
  );
}
