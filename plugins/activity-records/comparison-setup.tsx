'use client';
import { useState, useEffect } from 'react';
import { ChevronRight } from 'lucide-react';
import { Button, Field, Input, NativeSelect, dateLabel, useWorkspace } from '@athlete-panel/ui';
import {
  activityComparisonQuerySchema,
  comparisonSensorSchema,
  sensorNames,
  type ActivityComparisonQuery as Query,
  type ActivityComparisonOption as Option,
} from '@athlete-panel/contracts';
import { label } from './comparison-chart';

export const day = (date: string) => dateLabel(date, { day: 'numeric', month: 'short' });
export const title = (r: Option) => (r.title || r.sport) + ' · ' + day(r.date);
const source = (r: Option) => ({ id: r.id, revision: r.revision, from: 0 });
export function initial(a: Option, b: Option) {
  const meters = Math.min(a.distanceMeters ?? 0, b.distanceMeters ?? 0);
  const seconds = Math.min(
    a.elapsedSeconds ?? a.durationSeconds ?? 0,
    b.elapsedSeconds ?? b.durationSeconds ?? 0,
  );
  const time = meters < 100;
  return activityComparisonQuerySchema.safeParse({
    version: 1,
    sport: a.sport,
    baselineId: b.id,
    sources: [source(a), source(b)],
    method: time ? 'equal time' : 'equal distance',
    length: time ? seconds : meters,
    metric: time ? 'power' : 'elapsed',
    direction: time ? 'higher' : 'lower',
    sensors: comparisonSensorSchema.options,
  }).data;
}
export function chooseTime(q: Query) {
  return q.method === 'equal time';
}
export function Setup({
  miles,
  q,
  options,
  onApply,
  onClose,
}: {
  q: Query;
  miles: boolean;
  options: Option[];
  onApply: (v: Query) => void;
  onClose: () => void;
}) {
  const { request } = useWorkspace();
  const [choices, setChoices] = useState(options);
  const [selected, setSelected] = useState(q);
  const [page, setPage] = useState(1);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');
  const time = chooseTime(selected);
  const anchor = options.find((o) => o.id !== q.baselineId)!;
  useEffect(() => {
    let active = true;
    void request('activity-records', 'activity-comparison-options', { id: anchor.id, page }).then(
      (result) => {
        if (!active) return;
        setMore(result.more);
        setChoices((current) => [
          ...current,
          ...result.options.filter((o) => o.recorded && !current.some((i) => i.id === o.id)),
        ]);
      },
      () => {
        if (active) setError('Could not load other recordings. Try again.');
      },
    );
    return () => {
      active = false;
    };
  }, [request, anchor.id, page]);
  return (
    <form
      className="ac-setup"
      onSubmit={(event) => {
        event.preventDefault();
        const next = activityComparisonQuerySchema.safeParse({ ...selected, window: undefined });
        if (!next.success) setError('Select a recording and at least 100 m or 30 seconds.');
        else onApply(next.data);
      }}
    >
      <Field label="Baseline recording">
        <NativeSelect
          value={selected.baselineId}
          onChange={(e) => {
            const option = choices.find((o) => o.id === e.target.value)!;
            setSelected(
              initial(anchor, option) ?? {
                ...selected,
                baselineId: option.id,
                sources: [source(anchor), source(option)],
              },
            );
          }}
        >
          {choices
            .filter((o) => o.id !== anchor.id)
            .map((o) => (
              <option key={o.id} value={o.id}>
                {title(o)} · {o.date.slice(0, 4)}
              </option>
            ))}
        </NativeSelect>
      </Field>
      {more && (
        <Button type="button" variant="outline" onClick={() => setPage(page + 1)}>
          Load more
        </Button>
      )}
      <Field label="Match by">
        <NativeSelect
          value={selected.method}
          onChange={(e) => {
            const method = e.target.value as Query['method'];
            const duration = method === 'equal time';
            setSelected({
              ...selected,
              method,
              ...(duration !== time && {
                metric: duration ? 'distance' : 'elapsed',
                direction: duration ? 'higher' : 'lower',
                length: duration ? 60 : 1000,
                sources: selected.sources.map((s) => ({ ...s, from: 0 })),
              }),
            });
          }}
        >
          {activityComparisonQuerySchema.shape.method.options.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <details>
        <summary>
          <ChevronRight size={16} />
          Advanced options{' '}
          <span>
            {label(selected.length, time, miles)} ·{' '}
            {selected.metric === 'heartRate' ? 'heart rate' : selected.metric}
          </span>
        </summary>
        <div>
          <Field label="Primary measurement">
            <NativeSelect
              value={selected.metric}
              onChange={(e) => {
                const metric = e.target.value as Query['metric'];
                const direction = ['power', 'distance'].includes(metric)
                  ? 'higher'
                  : ['cadence', 'heartRate'].includes(metric)
                    ? 'context'
                    : 'lower';
                setSelected({ ...selected, metric, direction });
              }}
            >
              {time ? (
                <option value="distance">Distance</option>
              ) : (
                <option value="elapsed">Elapsed time</option>
              )}
              <option value="moving">Moving time</option>
              <option value="stops">Stop time</option>
              {!time && <option value="pace">Moving pace</option>}
              {selected.sensors.map((k) => (
                <option key={k} value={k}>
                  {sensorNames[k]}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <p>
            {time
              ? 'Compare the same duration on each recording.'
              : 'Use measured offsets from each start. A confirmed section requires a unique forward route match.'}
          </p>
          {selected.sources.map((s, i) => (
            <Field
              key={s.id}
              label={
                title(choices.find((o) => o.id === s.id)!) + ' · start (' + (time ? 's' : 'm') + ')'
              }
            >
              <Input
                type="number"
                step="any"
                min={0}
                required
                value={s.from}
                onChange={(e) =>
                  setSelected({
                    ...selected,
                    sources: selected.sources.map((o, j) =>
                      i === j ? { ...o, from: Number(e.target.value) } : o,
                    ),
                  })
                }
              />
            </Field>
          ))}
          <Field label={'Length (' + (time ? 's' : 'm') + ')'}>
            <Input
              type="number"
              step="any"
              min={time ? 30 : 100}
              required
              value={selected.length || ''}
              onChange={(e) => setSelected({ ...selected, length: Number(e.target.value) })}
            />
          </Field>
        </div>
      </details>
      {error && <p role="alert">{error}</p>}
      <div className="dialog-actions">
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit">Compare sections</Button>
      </div>
    </form>
  );
}
