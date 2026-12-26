'use client';
import { useState, useEffect, useRef } from 'react';
import { Button, Field, Input, NativeSelect, requestId, useWorkspace } from '@athlete-panel/ui';
import {
  conditionValuesSchema,
  surfaceSchema,
  type OwnerConditions,
  type ConditionValues,
} from '@athlete-panel/contracts';
import { observationText } from './condition-measurements';

function readValues(data: FormData, report: boolean) {
  const value = (key: string) => data.get(key) || undefined;
  const number = (key: string) => (value(key) === undefined ? undefined : Number(value(key)));
  const kind = value('coverage');
  return conditionValuesSchema.safeParse({
    temperature:
      number('temp') === undefined ? undefined : { value: number('temp'), unit: value('unit') },
    humidityPercent: number('humidity'),
    wind:
      number('speed') === undefined
        ? undefined
        : { speed: number('speed'), unit: value('speedUnit'), direction: value('direction') },
    surface: report ? value('surface') : undefined,
    coverage: {
      kind,
      ...((kind === 'interval' || kind === 'point') && { fromSeconds: number('from') }),
      ...(kind === 'interval' && { toSeconds: number('to') }),
    },
  });
}
export function ConditionEditor({
  page,
  report,
  displayUnit,
  close,
  saved,
}: {
  page: OwnerConditions;
  report: boolean;
  displayUnit: 'C' | 'F';
  close: () => void;
  saved: () => void;
}) {
  const { request, disconnected } = useWorkspace();
  const editor = useRef<HTMLFormElement>(null);
  useEffect(() => {
    editor.current?.querySelector('input')?.focus();
  }, []);
  const [original] = useState(page);
  const [base, setBase] = useState(page);
  const find = (r: OwnerConditions['observations'][number]) => (r.source === 'report') === report;
  const current = base.observations.find(find),
    row = original.observations.find(find),
    v = row?.values,
    c = v?.coverage;
  const [kind, setKind] = useState(c?.kind ?? 'unknown');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [updated, setUpdated] = useState(false);
  const [remove, setRemove] = useState(false);
  async function submit(values: ConditionValues | null, source: 'report' | 'grid' | 'station') {
    setBusy(true);
    setError('');
    try {
      await request('activity-records', 'save-conditions', {
        target: base.target,
        contextDigest: base.contextDigest,
        idempotencyKey: requestId(),
        source,
        values,
      });
      saved();
    } catch (e) {
      setError(
        e instanceof Error ? e.message : 'Could not save conditions. Check your connection.',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      ref={editor}
      className="ec-editor"
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        const parsed = readValues(form, report);
        if (!parsed.success) {
          setError('Enter an observation and check the values, units and times.');
          return;
        }
        void submit(
          parsed.data,
          report ? 'report' : form.get('source') === 'grid' ? 'grid' : 'station',
        );
      }}
    >
      <strong>{report ? 'Your report' : 'Historical air estimate'}</strong>
      {!report && (
        <p>
          Enter an estimate you already have for this effort. Leave forecasts and planned conditions
          out. No location is sent.
        </p>
      )}
      <fieldset disabled={busy} className="ec-fields">
        {!report && (
          <Field label="Estimate source">
            <NativeSelect name="source" defaultValue={row?.source ?? 'station'}>
              <option value="station">Weather station</option>
              <option value="grid">Grid estimate</option>
            </NativeSelect>
          </Field>
        )}
        <Field label="Temperature">
          <Input type="number" step="any" name="temp" defaultValue={v?.temperature?.value} />
        </Field>
        <Field label="Temperature unit">
          <NativeSelect name="unit" defaultValue={v?.temperature?.unit ?? displayUnit}>
            <option value="C">°C</option>
            <option value="F">°F</option>
          </NativeSelect>
        </Field>
        <Field label="Humidity (%)">
          <Input
            type="number"
            step="any"
            min={0}
            max={100}
            name="humidity"
            defaultValue={v?.humidityPercent}
          />
        </Field>
        {report && (
          <Field label="Surface">
            <NativeSelect name="surface" defaultValue={v?.surface}>
              <option value="">Unknown</option>
              {surfaceSchema.options.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </NativeSelect>
          </Field>
        )}
        <Field label="Wind speed">
          <Input type="number" step="any" min={0} name="speed" defaultValue={v?.wind?.speed} />
        </Field>
        <Field label="Wind unit">
          <NativeSelect name="speedUnit" defaultValue={v?.wind?.unit}>
            <option>km/h</option>
            <option>mph</option>
            <option>m/s</option>
          </NativeSelect>
        </Field>
        <Field label="Wind from">
          <NativeSelect name="direction" defaultValue={v?.wind?.direction}>
            <option value="">Unknown</option>
            {['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'].map((d) => (
              <option key={d}>{d}</option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Coverage">
          <NativeSelect
            name="coverage"
            value={kind}
            onChange={(e) => setKind(e.target.value as typeof kind)}
          >
            <option value="unknown">Unknown</option>
            <option value="effort">Whole effort</option>
            <option value="point">One time</option>
            <option value="interval">Part of effort</option>
          </NativeSelect>
        </Field>
        {(kind === 'point' || kind === 'interval') && (
          <Field label="Seconds from start">
            <Input
              name="from"
              type="number"
              min={0}
              step="any"
              required
              defaultValue={c && 'fromSeconds' in c ? c.fromSeconds : 0}
            />
          </Field>
        )}
        {kind === 'interval' && (
          <Field label="End (seconds)">
            <Input
              name="to"
              type="number"
              min={0}
              step="any"
              required
              defaultValue={c?.kind === 'interval' ? c.toSeconds : ''}
            />
          </Field>
        )}
      </fieldset>
      {disconnected && <p role="status">Reconnect to save this draft.</p>}
      {error && (
        <div role="alert">
          {error}{' '}
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                setBase(await request('activity-records', 'effort-conditions', base.target));
                setUpdated(true);
                setError('');
                setRemove(false);
              } catch {
                setError('Could not reload conditions. Your draft is still here.');
              } finally {
                setBusy(false);
              }
            }}
          >
            Reload saved data
          </Button>
        </div>
      )}
      {updated && (
        <p role="status">
          Saved now · {current ? observationText(current.values) : 'No entry'}. Check your draft
          before replacing it.
        </p>
      )}
      <div className="ec-actions">
        <Button type="button" variant="outline" disabled={busy} onClick={close}>
          Cancel
        </Button>
        {current && (
          <Button
            type="button"
            variant="ghost"
            disabled={busy || disconnected}
            onClick={() => (remove ? void submit(null, current.source) : setRemove(true))}
          >
            {remove ? 'Confirm removal' : 'Remove'}
          </Button>
        )}
        <Button type="submit" disabled={busy || disconnected}>
          {updated ? 'Replace saved entry' : report ? 'Save report' : 'Save estimate'}
        </Button>
      </div>
    </form>
  );
}
