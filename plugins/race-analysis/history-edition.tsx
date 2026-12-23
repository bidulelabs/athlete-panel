import { useState, type FormEvent } from 'react';
import { Button, Input, Modal, NativeSelect, useWorkspace } from '@athlete-panel/ui';
import type { TrainingEvent } from '@athlete-panel/contracts';
import { asMeters, unitMeters } from './history-filters';

export function EditionDialog({
  race,
  close,
  saved,
}: {
  race: TrainingEvent;
  close: () => void;
  saved: (id: string | null) => void;
}) {
  const { request, data } = useWorkspace();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [copy, setCopy] = useState('');
  const units = data.profile?.units ?? 'metric';
  const existing = data.events.filter((e) => e.id !== race.id && e.raceEdition);
  const initial = existing.find((e) => e.id === copy)?.raceEdition ?? race.raceEdition;
  async function save(edition: TrainingEvent['raceEdition'] | null) {
    setBusy(true);
    setError('');
    try {
      const result = await request('training', 'mutate', {
        idempotencyKey: crypto.randomUUID(),
        commands: [
          {
            action: 'event.update',
            id: race.id,
            expectedRevision: race.revision,
            values: { raceEdition: edition },
          },
        ],
      });
      saved(result.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save this edition.');
      setBusy(false);
    }
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    void save({
      series: String(form.get('series')),
      variant: String(form.get('variant')),
      distanceMeters: asMeters(String(form.get('distance')), units) ?? 0,
    });
  }
  return (
    <Modal
      open
      onClose={() => {
        if (!busy) close();
      }}
      title="Confirm edition"
      description={race.title + ' · ' + race.date}
    >
      <form className="dialog-body rh-edition" onSubmit={submit}>
        <p>
          Give each edition the same series name. Only matching race types, course variants,
          distances and time sources qualify for a best.
        </p>
        {!!existing.length && (
          <label>
            Use an existing edition
            <NativeSelect value={copy} onChange={(e) => setCopy(e.target.value)}>
              <option value="">Enter details</option>
              {existing.map((r) => (
                <option value={r.id} key={r.id}>
                  {r.title} · {r.date}
                </option>
              ))}
            </NativeSelect>
          </label>
        )}
        <fieldset key={copy} disabled={busy}>
          <label>
            Series
            <Input
              required
              name="series"
              maxLength={100}
              defaultValue={initial?.series ?? race.title}
            />
          </label>
          <label>
            Course variant
            <Input
              required
              name="variant"
              maxLength={100}
              defaultValue={initial?.variant}
              placeholder="e.g. Valley loop"
            />
          </label>
          <label>
            Course distance ({units === 'imperial' ? 'mi' : 'km'})
            <Input
              required
              name="distance"
              type="number"
              min="0.001"
              step="any"
              defaultValue={
                initial
                  ? Number((initial.distanceMeters / unitMeters(units)).toFixed(4))
                  : undefined
              }
            />
          </label>
        </fieldset>
        {error && <p role="alert">{error}</p>}
        <div>
          <Button disabled={busy} type="submit">
            Confirm edition
          </Button>
          {race.raceEdition && (
            <Button type="button" disabled={busy} variant="ghost" onClick={() => void save(null)}>
              Remove association
            </Button>
          )}
        </div>
      </form>
    </Modal>
  );
}
