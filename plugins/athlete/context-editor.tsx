'use client';

import {
  racePriorities,
  racePriorityLabels,
  raceTypeLabels,
  raceTypes,
  type CommandInput,
  type Schedule,
} from '@athlete-panel/contracts';
import {
  Button,
  ErrorMessage,
  Field,
  Input,
  localDate,
  Modal,
  NativeSelect,
  requestId,
  SubmitButton,
  Textarea,
  useAction,
  useDraftNavigation,
  useWorkspace,
  WorkspaceDraftForm,
} from '@athlete-panel/ui';
import { useState, type FormEvent } from 'react';
import { mutate, ScheduleFields } from '../training/public/client';

export type ContextKind = 'note' | 'event' | 'injury';
export function ContextEditor({
  kind,
  record,
  defaultDate,
  defaultEventKind,
  onSaved,
  onInjurySaved,
  onClose,
}: {
  kind: ContextKind;
  record?: any;
  defaultDate?: string;
  defaultEventKind?: 'goal' | 'race' | 'other';
  onSaved?: (values: Record<string, unknown>) => void;
  onInjurySaved?: (startDate: string, endDate: string | null) => void;
  onClose: () => void;
}) {
  const { data, request, disconnected } = useWorkspace();
  const [schedule, setSchedule] = useState<Schedule>(
    record?.schedule ?? { kind: 'independent', date: defaultDate ?? localDate() },
  );
  const [eventKind, setEventKind] = useState(record?.kind ?? defaultEventKind ?? 'goal');
  const [racePriority, setRacePriority] = useState(record?.priority ?? '');
  const action = useAction();
  const [dirty, setDirty] = useState(false);
  useDraftNavigation(() => dirty, action.busy);
  const [key] = useState(requestId);
  const [createdEventId] = useState(requestId);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (name: string) => String(form.get(name) ?? '');
    const values =
      kind === 'note'
        ? { title: value('title'), body: value('body'), schedule }
        : kind === 'event'
          ? {
              ...(record ? {} : { id: createdEventId }),
              title: value('title'),
              date: value('date'),
              kind: value('kind'),
              notes: value('notes'),
              ...(value('kind') === 'race'
                ? { priority: value('priority') || (record ? null : undefined) }
                : {}),
              ...(value('kind') === 'race' &&
              (!record || value('raceType') !== (record.raceType ?? 'trail'))
                ? { raceType: value('raceType') }
                : {}),
            }
          : {
              bodyPart: value('bodyPart'),
              description: value('description'),
              startDate: value('startDate'),
              endDate: value('endDate') || null,
              severity: value('severity'),
              notes: value('notes'),
            };
    const command = record
      ? { action: `${kind}.update`, id: record.id, expectedRevision: record.revision, values }
      : { action: `${kind}.create`, values };
    await action.run(
      () => mutate(request, [command as CommandInput], key),
      () => {
        if (values.startDate) onInjurySaved?.(values.startDate, values.endDate);
        onSaved?.(values);
        onClose();
      },
    );
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={`${record ? 'Edit' : 'Add'} ${kind === 'injury' ? 'injury constraint' : kind}`}
      description={
        kind === 'injury'
          ? 'Keep your training constraints visible when planning.'
          : kind === 'event'
            ? 'Put a race, goal, or important date on your calendar.'
            : 'A little context for your training week.'
      }
    >
      <WorkspaceDraftForm className="dialog-body" onChange={() => setDirty(true)} onSubmit={submit}>
        {kind !== 'injury' && (
          <Field label="Title">
            <Input
              required
              name="title"
              onInput={(event) => {
                const input = event.currentTarget;
                input.setCustomValidity(
                  input.value && !input.value.trim()
                    ? 'Enter a title with at least one visible character.'
                    : '',
                );
              }}
              maxLength={255}
              defaultValue={record?.title ?? ''}
              placeholder={kind === 'note' ? 'e.g. Travel day' : 'e.g. Autumn half marathon'}
            />
          </Field>
        )}
        {kind === 'note' && (
          <>
            <Field label="Note" hint="Markdown supported">
              <Textarea name="body" maxLength={20000} rows={4} defaultValue={record?.body ?? ''} />
            </Field>
            <ScheduleFields schedule={schedule} onChange={setSchedule} plans={data.plans} />
          </>
        )}
        {kind === 'event' && (
          <>
            <div className="form-grid">
              <Field label="Date">
                <Input
                  required
                  type="date"
                  name="date"
                  defaultValue={record?.date ?? defaultDate ?? localDate()}
                />
              </Field>
              <Field label="Event type">
                <NativeSelect
                  name="kind"
                  defaultValue={eventKind}
                  onChange={(event) => setEventKind(event.target.value)}
                >
                  <option value="goal">Goal</option>
                  <option value="race">Race</option>
                  <option value="other">Other</option>
                </NativeSelect>
              </Field>
            </div>
            {eventKind === 'race' && (
              <Field
                label="Race type"
                hint="Trail has a course, aid stations and nutrition. Road has a target and a short plan."
              >
                <NativeSelect name="raceType" defaultValue={record?.raceType ?? 'trail'}>
                  {raceTypes.map((raceType) => (
                    <option key={raceType} value={raceType}>
                      {raceTypeLabels[raceType]}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            )}
            {eventKind === 'race' && (
              <Field
                label="Priority"
                hint="A: you taper and rest fully. B: a short taper, then recover. C: you train through it. Optional."
              >
                <NativeSelect
                  name="priority"
                  value={racePriority}
                  onChange={(event) => setRacePriority(event.target.value as typeof racePriority)}
                >
                  <option value="">Not set</option>
                  {racePriorities.map((priority) => (
                    <option key={priority} value={priority}>
                      {racePriorityLabels[priority]}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            )}
            <Field label="Notes" hint="Markdown supported">
              <Textarea name="notes" rows={3} maxLength={4000} defaultValue={record?.notes ?? ''} />
            </Field>
          </>
        )}
        {kind === 'injury' && (
          <>
            <Field label="Body area">
              <Input
                required
                name="bodyPart"
                maxLength={255}
                placeholder="e.g. Left knee"
                defaultValue={record?.bodyPart ?? ''}
              />
            </Field>
            <Field label="Constraint or description" hint="Markdown supported">
              <Textarea
                name="description"
                maxLength={4000}
                rows={3}
                placeholder="What should you take into account?"
                defaultValue={record?.description ?? ''}
              />
            </Field>
            <div className="form-grid">
              <Field label="Start date">
                <Input
                  required
                  type="date"
                  name="startDate"
                  defaultValue={record?.startDate ?? defaultDate ?? localDate()}
                />
              </Field>
              <Field
                label="End date"
                hint={
                  record?.progress?.length
                    ? 'Determined by the latest progress update.'
                    : 'Leave blank to show an ongoing injury through today.'
                }
              >
                <Input
                  type="date"
                  name="endDate"
                  readOnly={!!record?.progress?.length}
                  defaultValue={record?.endDate ?? ''}
                />
              </Field>
            </div>
            <Field label="Severity">
              <NativeSelect name="severity" defaultValue={record?.severity ?? 'mild'}>
                <option value="mild">Mild</option>
                <option value="moderate">Moderate</option>
                <option value="severe">Severe</option>
              </NativeSelect>
            </Field>
            <Field label="Additional notes" hint="Markdown supported">
              <Textarea name="notes" maxLength={4000} rows={2} defaultValue={record?.notes ?? ''} />
            </Field>
          </>
        )}
        <ErrorMessage error={action.error} />
        <div className="dialog-actions">
          <Button variant="outline" type="button" className="button" onClick={onClose}>
            Cancel
          </Button>
          <SubmitButton busy={action.busy} disabled={disconnected}>
            {record ? `Save ${kind}` : `Add ${kind}`}
          </SubmitButton>
        </div>
      </WorkspaceDraftForm>
    </Modal>
  );
}
