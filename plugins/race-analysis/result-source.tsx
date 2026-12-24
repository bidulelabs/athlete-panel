import { useState } from 'react';
import {
  resultDesignationSchema,
  type TrainingEvent,
  type ResultDesignation,
} from '@athlete-panel/contracts';
import { Button, Field, Input, NativeSelect, ErrorMessage, useAction } from '@athlete-panel/ui';
import { resultIdentityProblem } from '../training/public/shared';

export function ResultSource({
  race,
  onSave,
}: {
  race: TrainingEvent;
  onSave: (selection: ResultDesignation | null) => Promise<unknown>;
}) {
  const action = useAction();
  const current = race.resultDesignation;
  const [open, setOpen] = useState(false);
  return (
    <details
      className="race-source"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        {current
          ? 'Selected source · ' + current.provider + ' · ' + current.variant
          : 'Select a published result source'}
      </summary>
      <p className="race-hint">
        Match {race.title} on {race.date} with your own bib or public runner ID. Only select a
        public page. This saves the reference without opening the page, recording a finish or
        starting a review.
      </p>
      <form
        className="race-form race-result-form"
        onSubmit={(event) => {
          event.preventDefault();
          const f = new FormData(event.currentTarget);
          void action.run(
            async () => {
              const selection = resultDesignationSchema.safeParse({
                kind: f.get('kind'),
                url: f.get('url'),
                provider: f.get('provider'),
                variant: race.pastRace?.variant ?? f.get('variant'),
                runnerRef: f.get('runnerRef'),
                editionRef: race.pastRace?.editionId ?? (f.get('editionRef') || undefined),
                eventName: race.title,
                date: race.date,
              });
              if (!selection.success)
                throw new Error(selection.error.issues[0]?.message ?? 'Check the source details.');
              const problem = resultIdentityProblem(race, selection.data);
              if (problem) throw new Error(problem);
              await onSave(selection.data);
            },
            () => setOpen(false),
          );
        }}
      >
        <div className="race-result-grid">
          <Field label="Source type">
            <NativeSelect name="kind" defaultValue={current?.kind ?? 'organizer'}>
              <option value="organizer">Organizer</option>
              <option value="directory">Results directory</option>
            </NativeSelect>
          </Field>
          <Field label="Provider name">
            <Input required name="provider" maxLength={100} defaultValue={current?.provider} />
          </Field>
        </div>
        <Field
          label="Public results link"
          hint="Remove query parameters and fragments. Never paste a login link."
        >
          <Input required type="url" name="url" maxLength={2048} defaultValue={current?.url} />
        </Field>
        <Field label="Course variant">
          <Input
            required
            name="variant"
            maxLength={120}
            readOnly={!!race.pastRace?.variant}
            defaultValue={race.pastRace?.variant ?? current?.variant ?? race.raceEdition?.variant}
          />
        </Field>
        <div className="race-result-grid">
          <Field label="My bib or runner ID">
            <Input required name="runnerRef" maxLength={80} defaultValue={current?.runnerRef} />
          </Field>
          <Field label="Edition ID">
            <Input
              name="editionRef"
              maxLength={120}
              readOnly={!!race.pastRace?.editionId}
              defaultValue={race.pastRace?.editionId ?? current?.editionRef}
            />
          </Field>
        </div>
        <p className="race-hint">
          Agents with published results access can read this reference. You still approve each
          proposal.
        </p>
        <ErrorMessage error={action.error} />
        <div className="overview-actions">
          <Button disabled={action.busy} type="submit">
            {action.busy ? 'Saving…' : 'Confirm source and runner'}
          </Button>
          {current && (
            <Button
              disabled={action.busy}
              type="button"
              variant="outline"
              onClick={() =>
                void action.run(
                  () => onSave(null),
                  () => setOpen(false),
                )
              }
            >
              Remove selection
            </Button>
          )}
        </div>
      </form>
    </details>
  );
}
