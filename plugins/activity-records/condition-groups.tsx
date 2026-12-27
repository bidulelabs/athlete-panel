'use client';
import { useState } from 'react';
import { Button, Field, Input, NativeSelect } from '@athlete-panel/ui';
import {
  conditionGroupingSchema,
  type ActivityComparisonQuery,
  type ActivityComparisonEvidence,
} from '@athlete-panel/contracts';
export function GroupSummary({ evidence }: { evidence: ActivityComparisonEvidence }) {
  const g = evidence.conditions,
    q = evidence.query.conditions;
  if (!g || !q) return null;
  return (
    <>
      <strong>
        {g.included} of {g.eligible} included · {g.excluded} excluded
      </strong>
      <p>
        {g.from} – {g.to} · {q.source} · {q.coverage === 'start' ? 'At the start' : 'Whole effort'}{' '}
        · Warm from {q.threshold.value} °{q.threshold.unit}
      </p>
      {g.groups.map((row) => (
        <div key={row.band}>
          {row.band === 'warm' ? 'Warm' : 'Mild'} · {row.count} efforts
          {row.mean !== null ? ' · mean ' + Number(row.mean.toFixed(2)) + ' ' + evidence.unit : ''}
        </div>
      ))}
      {g.efforts.map((row) => (
        <p key={row.id}>
          <a href={row.ownerPath} target="_blank" rel="noreferrer">
            {row.date}
          </a>{' '}
          · {row.exclusion ?? row.band} ·{' '}
          {row.temperature !== null &&
            Number(row.temperature.toFixed(2)) + ' °' + q.threshold.unit + ' · '}
          {row.coverage} · {row.samples} samples. {row.warnings.join(' ')}
        </p>
      ))}
      <p>{g.limitations.join(' ')}</p>
    </>
  );
}
export function ConditionGroupsView({
  evidence,
  apply,
  show,
  defaultUnit,
}: {
  show?: boolean;
  defaultUnit: 'C' | 'F';
  evidence: ActivityComparisonEvidence;
  apply: (q: ActivityComparisonQuery) => void;
}) {
  const [error, setError] = useState(false);
  const query = evidence.query,
    q = query.conditions;
  return (
    <details className="ec-group" open={!!q || show || undefined}>
      <summary>Compare by conditions</summary>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          const parsed = conditionGroupingSchema.safeParse({
            source: form.get('source'),
            coverage: form.get('coverage'),
            threshold: { unit: form.get('unit'), value: Number(form.get('threshold')) },
          });
          if (!parsed.success) {
            setError(true);
            return;
          }
          setError(false);
          apply({ ...query, conditions: parsed.data });
        }}
      >
        <div className="ec-fields">
          <Field label="Temperature source">
            <NativeSelect name="source" defaultValue={q?.source}>
              <option value="report">Your report</option>
              <option value="ambient">Estimated air</option>
              <option value="device">Device</option>
            </NativeSelect>
          </Field>
          <Field label="Coverage">
            <NativeSelect name="coverage" defaultValue={q?.coverage}>
              <option value="start">At the start</option>
              <option value="effort">Whole effort</option>
            </NativeSelect>
          </Field>
          <Field label="Warm from">
            <Input
              required
              type="number"
              step="any"
              name="threshold"
              defaultValue={q?.threshold.value}
            />
          </Field>
          <Field label="Threshold unit">
            <NativeSelect name="unit" defaultValue={q?.threshold.unit ?? defaultUnit}>
              <option value="C">°C</option>
              <option value="F">°F</option>
            </NativeSelect>
          </Field>
        </div>
        <p>Below this threshold counts as mild for this comparison.</p>
        {error && <p role="alert">Check the temperature and unit.</p>}
        <Button type="submit">Group efforts</Button>
      </form>
      <GroupSummary evidence={evidence} />
    </details>
  );
}
